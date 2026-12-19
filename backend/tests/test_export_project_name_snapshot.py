import unittest
from unittest.mock import patch

from app import worker


class ExportProjectNameSnapshotTests(unittest.TestCase):
    def test_rename_after_enqueue_keeps_name_captured_in_job_options(self):
        # The project now has a different name, as it would after a rename.
        # The worker must use the value stored when the job was enqueued.
        with patch.object(worker, "SessionLocal") as session_local:
            info = worker.export_project_info(
                "project-1", {"project_name": "Name at enqueue"}
            )

        self.assertEqual(info, {"id": "project-1", "name": "Name at enqueue"})
        session_local.assert_not_called()

    def test_legacy_job_without_snapshot_uses_current_project_name(self):
        project = type("ProjectStub", (), {"name": "Current name"})()
        db = session_local = unittest.mock.MagicMock()
        db.__enter__.return_value.get.return_value = project
        with patch.object(worker, "SessionLocal", return_value=session_local):
            info = worker.export_project_info("project-1", {})

        self.assertEqual(info, {"id": "project-1", "name": "Current name"})


if __name__ == "__main__":
    unittest.main()
