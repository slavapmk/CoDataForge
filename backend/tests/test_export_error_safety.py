import unittest
from datetime import datetime, timezone
from types import SimpleNamespace

from app.main import job_out
from app.worker import public_export_error_code


class ExportErrorSafetyTests(unittest.TestCase):
    def test_worker_maps_only_proven_codes_and_discards_diagnostics(self):
        self.assertEqual(public_export_error_code(ValueError("FORMAT_UNSUPPORTED")), "FORMAT_UNSUPPORTED")
        self.assertEqual(public_export_error_code(RuntimeError("ACCESS_REVOKED")), "ACCESS_REVOKED")
        self.assertEqual(public_export_error_code(RuntimeError("synthetic private diagnostic")), "JOB_FAILED")
        self.assertEqual(public_export_error_code(ValueError("synthetic private diagnostic")), "JOB_FAILED")

    def test_public_job_serializer_sanitizes_legacy_export_values(self):
        now = datetime.now(timezone.utc)
        row = SimpleNamespace(
            id="job", project_id="project", kind="export", state="failed", progress=0,
            report={"warnings": [{"code": "KNOWN_WARNING", "detail": "kept"}]},
            error_code="synthetic legacy diagnostic", created_at=now, updated_at=now, finished_at=now,
        )

        result = job_out(row)

        self.assertEqual(result.error_code, "JOB_FAILED")
        self.assertEqual(result.report.warnings[0].detail, "kept")

    def test_public_job_serializer_preserves_known_export_codes(self):
        now = datetime.now(timezone.utc)
        for code in ("ACCESS_REVOKED", "FORMAT_UNSUPPORTED", "JOB_FAILED"):
            row = SimpleNamespace(
                id="job", project_id="project", kind="export", state="failed", progress=0,
                report={}, error_code=code, created_at=now, updated_at=now, finished_at=now,
            )
            self.assertEqual(job_out(row).error_code, code)


if __name__ == "__main__":
    unittest.main()
