import tempfile
import unittest
from pathlib import Path
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session

from app import main, worker
from app.db import Base
from app.models import BackgroundJob, JobUpload, Project, ProjectShare


class StopWorker(Exception):
    pass


class WorkerOwnershipTests(unittest.TestCase):
    def test_waits_for_lock_before_recovery_and_refuses_reconnect(self):
        # SQLite simulates lock results only; it does not test PostgreSQL locks.
        with tempfile.TemporaryDirectory() as directory:
            engine = create_engine(f"sqlite:///{Path(directory) / 'jobs.db'}")
            attempts = iter((0, 1))

            @event.listens_for(engine, "connect")
            def install_lock_function(dbapi_connection, _record):
                dbapi_connection.create_function("pg_try_advisory_lock", 1, lambda _key: next(attempts))

            Base.metadata.create_all(engine)
            with Session(engine) as db:
                db.add(BackgroundJob(id="job", project_id="project", kind="import", state="running", idempotency_key="key"))
                db.commit()

            def waiting(_seconds):
                with Session(engine) as db:
                    self.assertEqual(db.get(BackgroundJob, "job").state, "running")

            def processing():
                with worker.SessionLocal() as db:
                    self.assertEqual(db.get(BackgroundJob, "job").state, "queued")
                    connection = db.connection()
                    connection.invalidate()
                    db.rollback()
                    with self.assertRaisesRegex(RuntimeError, "connection lost"):
                        db.execute(text("SELECT 1"))
                raise StopWorker()

            with patch.object(worker, "engine", engine), patch.object(engine.dialect, "name", "postgresql"), \
                    patch.object(worker.time, "sleep", side_effect=waiting), \
                    patch.object(worker, "cleanup_expired"), patch.object(worker, "process_one", side_effect=processing):
                with self.assertRaises(StopWorker):
                    worker.run_forever()
            engine.dispose()

    def test_worker_entry_point_rejects_non_postgresql(self):
        engine = create_engine("sqlite://")
        with patch.object(worker, "engine", engine):
            with self.assertRaisesRegex(RuntimeError, "requires PostgreSQL"):
                worker.run_forever()
        engine.dispose()


class ArtifactNameTests(unittest.TestCase):
    def test_download_keeps_stable_name_for_unique_attempt_path(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "job-attempt.jsonl"
            path.write_text("{}\n", encoding="utf-8")
            row = MagicMock(state="succeeded", artifact_path=str(path), finished_at=None)
            db = MagicMock()
            db.get.return_value = row
            with patch.object(main, "require_job_access"):
                response = main.download_job_artifact("job", share_token=None, auth=(object(), None), db=db)
            self.assertEqual(response.headers["content-disposition"], 'attachment; filename="job.jsonl"')


class ArtifactCommitTests(unittest.TestCase):
    def test_ambiguous_success_commit_keeps_published_file(self):
        with tempfile.TemporaryDirectory() as directory:
            row = MagicMock(id="job", kind="export", options={"format": "jsonl"},
                            project_id="project", user_id="user", session_id="session")
            claim, count, final, failed = (MagicMock() for _ in range(4))
            claim.scalar.return_value = row
            count.query.return_value.filter.return_value.count.return_value = 0
            live = MagicMock(state="running", access_context="share", share_id="share", report={})
            share = MagicMock(revoked_at=None, expires_at=datetime.now(timezone.utc) + timedelta(days=1), allow_export=True)
            project = MagicMock(deleted_at=None)
            final.get.side_effect = lambda model, key: {BackgroundJob: live, ProjectShare: share, Project: project}[model]
            final.commit.side_effect = OSError("commit response lost")
            failed.get.return_value = MagicMock(state="succeeded")
            contexts = []
            for db in (claim, count, final, failed):
                context = MagicMock()
                context.__enter__.return_value = db
                contexts.append(context)

            def write(_rows, fmt, _typ, _options, _project, artifact):
                artifact.write_text("synthetic", encoding="utf-8")
                return fmt, []

            with patch.object(worker, "SessionLocal", side_effect=contexts), \
                    patch.object(worker, "output_root", return_value=Path(directory)), \
                    patch.object(worker, "export_project_info", return_value={}), \
                    patch.object(worker, "write_bundle", side_effect=write):
                self.assertTrue(worker.process_one())
            artifacts = list(Path(directory).glob("*.jsonl"))
            self.assertEqual(len(artifacts), 1)
            self.assertEqual(artifacts[0].read_text(encoding="utf-8"), "synthetic")


class UploadCleanupTests(unittest.TestCase):
    def test_ttl_cleanup_preserves_upload_for_active_import(self):
        with tempfile.TemporaryDirectory() as directory:
            engine = create_engine(f"sqlite:///{Path(directory) / 'cleanup.db'}")
            Base.metadata.create_all(engine)
            old = datetime.now(timezone.utc) - timedelta(days=2)
            active_path = Path(directory) / "active.jsonl"
            finished_path = Path(directory) / "finished.jsonl"
            staged_path = Path(directory) / "staged.jsonl"
            interrupted_path = Path(directory) / "interrupted.jsonl"
            resumed_active_path = Path(directory) / "resumed-active.jsonl"
            for path in (active_path, finished_path, staged_path, interrupted_path, resumed_active_path):
                path.write_text("synthetic", encoding="utf-8")
            with Session(engine) as db:
                db.add_all([
                    JobUpload(id="active-upload", project_id="p", user_id="u", session_id="s", path=str(active_path), filename="active.jsonl", size_bytes=8, state="accepted", created_at=old),
                    JobUpload(id="finished-upload", project_id="p", user_id="u", session_id="s", path=str(finished_path), filename="finished.jsonl", size_bytes=8, state="accepted", created_at=old),
                    JobUpload(id="staged-upload", project_id="p", user_id="u", session_id="s", path=str(staged_path), filename="staged.jsonl", size_bytes=8, state="staged", created_at=old),
                    JobUpload(id="interrupted-upload", project_id="p", user_id="u", session_id="s", path=str(interrupted_path), filename="interrupted.jsonl", size_bytes=8, state="deleting", created_at=old),
                    JobUpload(id="resumed-active-upload", project_id="p", user_id="u", session_id="s", path=str(resumed_active_path), filename="resumed-active.jsonl", size_bytes=8, state="deleting", created_at=old),
                    BackgroundJob(id="active-job", project_id="p", user_id="u", session_id="s", kind="import", state="running", idempotency_key="active", options={"upload_id": "active-upload"}),
                    BackgroundJob(id="resumed-active-job", project_id="p", user_id="u", session_id="s", kind="import", state="queued", idempotency_key="resumed-active", options={"upload_id": "resumed-active-upload"}),
                    BackgroundJob(id="finished-job", project_id="p", user_id="u", session_id="s", kind="import", state="succeeded", idempotency_key="finished", options={"upload_id": "finished-upload"}),
                ])
                db.commit()

            with patch.object(worker, "SessionLocal", lambda: Session(engine)):
                worker.cleanup_expired()

            self.assertTrue(active_path.exists())
            self.assertFalse(finished_path.exists())
            self.assertFalse(staged_path.exists())
            self.assertFalse(interrupted_path.exists())
            self.assertTrue(resumed_active_path.exists())
            with Session(engine) as db:
                self.assertIsNotNone(db.get(JobUpload, "active-upload"))
                self.assertIsNone(db.get(JobUpload, "finished-upload"))
                self.assertIsNone(db.get(JobUpload, "staged-upload"))
                self.assertIsNone(db.get(JobUpload, "interrupted-upload"))
                self.assertIsNotNone(db.get(JobUpload, "resumed-active-upload"))
            engine.dispose()

    def test_cleanup_commit_failure_leaves_file_and_staged_row_intact(self):
        with tempfile.TemporaryDirectory() as directory:
            engine = create_engine(f"sqlite:///{Path(directory) / 'cleanup-rollback.db'}")
            Base.metadata.create_all(engine)
            path = Path(directory) / "rollback.jsonl"
            path.write_text("synthetic", encoding="utf-8")
            old = datetime.now(timezone.utc) - timedelta(days=2)
            with Session(engine) as db:
                db.add(JobUpload(id="rollback-upload", project_id="p", user_id="u", session_id="s", path=str(path), filename="rollback.jsonl", size_bytes=8, state="staged", created_at=old))
                db.commit()

            with patch.object(worker, "SessionLocal", lambda: Session(engine)), \
                    patch.object(Session, "commit", side_effect=OSError("synthetic commit failure")):
                with self.assertRaisesRegex(OSError, "synthetic commit failure"):
                    worker.cleanup_expired()

            self.assertTrue(path.exists())
            with Session(engine) as db:
                self.assertEqual(db.get(JobUpload, "rollback-upload").state, "staged")
            engine.dispose()
