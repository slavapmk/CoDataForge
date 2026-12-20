import unittest
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from app import main
from app.auth import digest
from app.schemas import JobCreate


class JobIdempotencyRaceTests(unittest.TestCase):
    def invoke_with_race(self, winner, phase="commit"):
        user = MagicMock(id="user")
        session = MagicMock(id="session", csrf_hash=digest("csrf"))
        project = MagicMock(id="project", name="Synthetic")
        db = MagicMock()
        db.scalar.side_effect = [None, winner]
        conflict = IntegrityError(
            "insert", {},
            RuntimeError("UNIQUE constraint failed: background_jobs.session_id, background_jobs.idempotency_key"),
        )
        getattr(db, phase).side_effect = conflict
        result = object()
        with patch.object(main, "require_project_access", return_value=(project, "owner")), \
                patch.object(main, "resolve_share", return_value=None), \
                patch.object(main, "job_out", return_value=result):
            response = main.create_job(
                "project", JobCreate(kind="export", idempotency_key="same-request-key"),
                share_token=None, csrf_header="csrf", auth=(user, session), db=db,
            )
        return response, db, result

    def test_concurrent_same_intent_returns_persisted_job_after_unique_conflict(self):
        winner = MagicMock(project_id="project", kind="export")
        winner.options = {"format": "jsonl", "dataset_type": "sft", "statuses": ["ready"]}
        response, db, result = self.invoke_with_race(winner)
        self.assertIs(response, result)
        db.rollback.assert_called_once_with()
        self.assertEqual(db.scalar.call_count, 2)

    def test_flush_time_idempotency_conflict_returns_winner(self):
        winner = MagicMock(project_id="project", kind="export")
        winner.options = {"format": "jsonl", "dataset_type": "sft", "statuses": ["ready"]}
        response, db, result = self.invoke_with_race(winner, phase="flush")
        self.assertIs(response, result)
        db.rollback.assert_called_once_with()

    def test_flush_conflict_with_changed_intent_is_not_reused(self):
        winner = MagicMock(project_id="project", kind="export")
        winner.options = {"format": "jsonl", "dataset_type": "sft", "statuses": ["draft"]}
        user = MagicMock(id="user")
        session = MagicMock(id="session", csrf_hash=digest("csrf"))
        project = MagicMock(id="project", name="Synthetic")
        db = MagicMock()
        db.scalar.side_effect = [None, winner]
        db.flush.side_effect = IntegrityError(
            "insert", {},
            RuntimeError("UNIQUE constraint failed: background_jobs.session_id, background_jobs.idempotency_key"),
        )
        with patch.object(main, "require_project_access", return_value=(project, "owner")), \
                patch.object(main, "resolve_share", return_value=None):
            with self.assertRaises(HTTPException) as caught:
                main.create_job(
                    "project", JobCreate(kind="export", idempotency_key="same-request-key"),
                    share_token=None, csrf_header="csrf", auth=(user, session), db=db,
                )
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(caught.exception.detail["code"], "IDEMPOTENCY_KEY_REUSED")
        db.rollback.assert_called_once_with()

    def test_identical_retry_does_not_fail_between_initial_and_reuse_lookups(self):
        winner = MagicMock(
            project_id="project", kind="export",
            options={"format": "jsonl", "dataset_type": "sft", "statuses": ["ready"]},
        )
        user = MagicMock(id="user")
        session = MagicMock(id="session", csrf_hash=digest("csrf"))
        project = MagicMock(id="project", name="Synthetic")
        db = MagicMock()
        # The former first query observed no row and the former second query
        # observed the concurrent winner under READ COMMITTED.
        db.scalar.side_effect = [None, winner]
        db.flush.side_effect = IntegrityError(
            "insert", {},
            RuntimeError("UNIQUE constraint failed: background_jobs.session_id, background_jobs.idempotency_key"),
        )
        result = object()
        with patch.object(main, "require_project_access", return_value=(project, "owner")), \
                patch.object(main, "resolve_share", return_value=None), \
                patch.object(main, "job_out", return_value=result):
            response = main.create_job(
                "project", JobCreate(kind="export", idempotency_key="same-request-key"),
                share_token=None, csrf_header="csrf", auth=(user, session), db=db,
            )
        self.assertIs(response, result)
        self.assertEqual(db.scalar.call_count, 2)

    def test_concurrent_reuse_for_another_job_stays_a_conflict(self):
        winner = MagicMock(project_id="different-project", kind="export")
        user = MagicMock(id="user")
        session = MagicMock(id="session", csrf_hash=digest("csrf"))
        project = MagicMock(id="project", name="Synthetic")
        db = MagicMock()
        db.scalar.side_effect = [None, winner]
        db.commit.side_effect = IntegrityError(
            "insert", {},
            RuntimeError("UNIQUE constraint failed: background_jobs.session_id, background_jobs.idempotency_key"),
        )
        with patch.object(main, "require_project_access", return_value=(project, "owner")), \
                patch.object(main, "resolve_share", return_value=None):
            with self.assertRaises(HTTPException) as caught:
                main.create_job(
                    "project", JobCreate(kind="export", idempotency_key="same-request-key"),
                    share_token=None, csrf_header="csrf", auth=(user, session), db=db,
                )
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(caught.exception.detail["code"], "IDEMPOTENCY_KEY_REUSED")

    def invoke_existing(self, existing, request):
        user = MagicMock(id="user")
        session = MagicMock(id="session", csrf_hash=digest("csrf"))
        project = MagicMock(id="project", name="Renamed project")
        db = MagicMock()
        db.scalar.return_value = existing
        result = object()
        with patch.object(main, "require_project_access", return_value=(project, "owner")), \
                patch.object(main, "resolve_share", return_value=None), \
                patch.object(main, "job_out", return_value=result):
            response = main.create_job(
                "project", request, share_token=None, csrf_header="csrf",
                auth=(user, session), db=db,
            )
        return response, result

    def test_same_project_and_kind_with_changed_status_filter_is_conflict(self):
        existing = MagicMock(
            project_id="project", kind="export",
            options={"format": "jsonl", "dataset_type": "sft", "statuses": ["ready"],
                     "project_name": "Original name", "snapshot_created_at": "old-snapshot"},
        )
        with self.assertRaises(HTTPException) as caught:
            self.invoke_existing(existing, JobCreate(
                kind="export", idempotency_key="same-request-key",
                options={"statuses": ["draft"]},
            ))
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(caught.exception.detail["code"], "IDEMPOTENCY_KEY_REUSED")

    def test_changed_import_upload_id_is_conflict(self):
        existing = MagicMock(
            project_id="project", kind="import",
            options={"upload_id": "old-upload", "upload_path": "old-path", "upload_name": "old.jsonl"},
        )
        with self.assertRaises(HTTPException) as caught:
            self.invoke_existing(existing, JobCreate(
                kind="import", idempotency_key="same-request-key", upload_id="new-upload",
            ))
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(caught.exception.detail["code"], "IDEMPOTENCY_KEY_REUSED")

    def test_equivalent_defaults_filters_and_server_snapshot_reuse_receipt(self):
        existing = MagicMock(
            project_id="project", kind="export",
            options={"format": "jsonl", "dataset_type": "sft", "statuses": ["ready", "draft"],
                     "conversation_ids": ["b", "a"], "split_files": False,
                     "include_reasoning": True, "strip_prior_thinking": False,
                     "include_system": True, "max_length": 4096,
                     "project_name": "Original name", "snapshot_created_at": "old-snapshot"},
        )
        response, result = self.invoke_existing(existing, JobCreate(
            kind="export", idempotency_key="same-request-key",
            options={"statuses": ["draft", "ready"], "conversation_ids": ["a", "b"]},
        ))
        self.assertIs(response, result)

    def test_unrelated_integrity_error_is_rolled_back_and_propagated(self):
        error = IntegrityError(
            "insert", {}, RuntimeError("UNIQUE constraint failed: job_snapshot_items.job_id, job_snapshot_items.ordinal"),
        )
        user = MagicMock(id="user")
        session = MagicMock(id="session", csrf_hash=digest("csrf"))
        project = MagicMock(id="project", name="Synthetic")
        db = MagicMock()
        db.scalar.side_effect = [None, None]
        db.flush.side_effect = error
        with patch.object(main, "require_project_access", return_value=(project, "owner")), \
                patch.object(main, "resolve_share", return_value=None):
            with self.assertRaises(IntegrityError) as caught:
                main.create_job(
                    "project", JobCreate(kind="export", idempotency_key="same-request-key"),
                    share_token=None, csrf_header="csrf", auth=(user, session), db=db,
                )
        self.assertIs(caught.exception, error)
        db.rollback.assert_called_once_with()

    def test_postgres_constraint_metadata_is_matched_exactly(self):
        class Diagnostic:
            table_name = "background_jobs"
            constraint_name = "background_jobs_session_id_idempotency_key_key"

        class PgConflict(Exception):
            diag = Diagnostic()

        self.assertTrue(main.is_job_idempotency_conflict(IntegrityError("insert", {}, PgConflict())))
        PgConflict.diag.constraint_name = "some_other_unique_key"
        self.assertFalse(main.is_job_idempotency_conflict(IntegrityError("insert", {}, PgConflict())))


if __name__ == "__main__":
    unittest.main()
