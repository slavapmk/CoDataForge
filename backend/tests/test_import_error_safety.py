import asyncio
import json
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app import main, worker
from app.import_errors import public_import_error
from app.models import BackgroundJob, JobImportRecord, JobReportError, Project, ProjectMember, User, UserSession


class ImportErrorSafetyTests(unittest.TestCase):
    def test_worker_keeps_partial_results_and_safe_messages(self):
        job = SimpleNamespace(state="running", report={}, progress=0)
        session = SimpleNamespace(expires_at=datetime.now(timezone.utc) + timedelta(hours=1))
        user = SimpleNamespace(active=True)
        project = SimpleNamespace(deleted_at=None, owner_id="user")
        db = MagicMock()
        db.__enter__.return_value = db
        db.query.return_value.filter.return_value.count.return_value = 0
        db.scalar.return_value = job
        db.get.side_effect = lambda model, key: {BackgroundJob: job, UserSession: session, User: user, Project: project, ProjectMember: None, JobImportRecord: None, JobReportError: None}[model]
        original_validate = worker.validate_conversation_data
        def validate(item):
            if item.get("synthetic"):
                raise RuntimeError("fixed synthetic internal message")
            return original_validate(item)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "input.jsonl"
            path.write_text('{"messages": []}\n{\n{"messages": [1]}\n{"messages": [], "synthetic": true}\n', encoding="utf-8")
            with patch.object(worker, "SessionLocal", return_value=db), patch.object(worker, "validate_conversation_data", side_effect=validate):
                worker.process_import("job", "project", "user", "session", {"upload_path": str(path)})
        self.assertEqual(job.state, "succeeded")
        self.assertEqual(job.report["imported"], 1)
        self.assertEqual(job.report["error_count"], 3)
        self.assertEqual([e["code"] for e in job.report["errors"]], ["INVALID_JSON", "INVALID_STRUCTURE", "IMPORT_ERROR"])
        self.assertEqual([e["row"] for e in job.report["errors"]], [2, 3, 4])
        persisted = [call.args[0] for call in db.add.call_args_list if isinstance(call.args[0], JobReportError)]
        self.assertEqual([(e.row_number, e.code, e.message) for e in persisted], [(e["row"], e["code"], e["message"]) for e in job.report["errors"]])
        self.assertNotIn("fixed synthetic internal message", str(job.report))

    def test_public_codes_and_messages_on_all_surfaces(self):
        cases = [
            ("INVALID_JSON", "The row is not valid JSON."),
            ("INVALID_STRUCTURE", "Expected an object with a messages array containing objects."),
            ("INVALID_RECORD", "The row could not be imported."),
            ("UNKNOWN", "The row could not be imported."),
        ]
        now = datetime.now(timezone.utc)
        records = [{"row": n, "code": code, "message": "untrusted"} for n, (code, _) in enumerate(cases, 1)]
        expected = [{"row": n, "code": "INVALID_RECORD", "message": message} for n, (_, message) in enumerate(cases, 1)]
        job = SimpleNamespace(id="job", project_id="project", kind="import", state="succeeded", progress=100, report={"imported": 0, "error_count": len(records), "errors": records}, error_code=None, created_at=now, updated_at=now, finished_at=now)
        self.assertEqual([item.model_dump() for item in main.job_out(job).report.errors], expected)
        db = MagicMock()
        db.get.return_value = job
        db.query.return_value.filter.return_value.count.return_value = len(records)
        db.scalars.return_value.all.return_value = [SimpleNamespace(row_number=r["row"], code=r["code"], message=r["message"]) for r in records]
        db.__enter__.return_value = db
        with patch.object(main, "require_job_access"), patch.object(main, "SessionLocal", return_value=db):
            page = main.get_job_report("job", cursor=0, limit=50, share_token=None, auth=None, db=db)
            response = main.download_job_report("job", share_token=None, auth=None, db=db)
            async def read():
                chunks = [chunk async for chunk in response.body_iterator]
                return b"".join(chunk if isinstance(chunk, bytes) else chunk.encode() for chunk in chunks)
            download = json.loads(asyncio.run(read()))
        self.assertEqual(page.errors, expected)
        self.assertEqual(download["errors"], expected)

    def test_job_error_code_contract(self):
        now = datetime.now(timezone.utc)
        job = SimpleNamespace(id="job", project_id="project", kind="import", state="failed", progress=0, report={}, error_code=None, created_at=now, updated_at=now, finished_at=now)
        for value, expected in [(None, None), ("ACCESS_REVOKED", "ACCESS_REVOKED"), ("JOB_FAILED", "JOB_FAILED"), ("legacy", "JOB_FAILED")]:
            job.error_code = value
            self.assertEqual(main.job_out(job).error_code, expected)
        job.kind = "export"
        self.assertEqual(main.job_out(job).error_code, "JOB_FAILED")

    def test_all_report_surfaces_reconstruct_legacy_messages(self):
        legacy = {"row": 8, "code": "INVALID_RECORD", "message": "fixed synthetic internal message"}
        expected = public_import_error(8, "INVALID_RECORD")
        now = datetime.now(timezone.utc)
        job = SimpleNamespace(id="job", project_id="project", kind="import", state="succeeded", progress=100, report={"imported": 2, "error_count": 1, "errors": [legacy]}, error_code="fixed synthetic internal message", created_at=now, updated_at=now, finished_at=now)
        out = main.job_out(job)
        self.assertEqual(out.report.errors[0].model_dump(), expected)
        self.assertEqual(out.error_code, "JOB_FAILED")
        item = SimpleNamespace(row_number=8, code=legacy["code"], message=legacy["message"])
        db = MagicMock()
        db.get.return_value = job
        db.query.return_value.filter.return_value.count.return_value = 1
        db.scalars.return_value.all.return_value = [item]
        db.__enter__.return_value = db
        with patch.object(main, "require_job_access"), patch.object(main, "SessionLocal", return_value=db):
            page = main.get_job_report("job", cursor=0, limit=50, share_token=None, auth=None, db=db)
            response = main.download_job_report("job", share_token=None, auth=None, db=db)
            async def read():
                chunks = [chunk async for chunk in response.body_iterator]
                return b"".join(chunk if isinstance(chunk, bytes) else chunk.encode() for chunk in chunks)
            download = json.loads(asyncio.run(read()))
        self.assertEqual(page.errors[0], expected)
        self.assertEqual(download, {"imported": 2, "error_count": 1, "errors": [expected]})
        self.assertEqual(public_import_error(3, "INVALID_JSON")["message"], "The row is not valid JSON.")


if __name__ == "__main__":
    unittest.main()
