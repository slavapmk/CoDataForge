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
        db.scalar.side_effect = [None, None, winner]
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
        response, db, result = self.invoke_with_race(winner)
        self.assertIs(response, result)
        db.rollback.assert_called_once_with()
        self.assertEqual(db.scalar.call_count, 3)

    def test_flush_time_idempotency_conflict_returns_winner(self):
        winner = MagicMock(project_id="project", kind="export")
        response, db, result = self.invoke_with_race(winner, phase="flush")
        self.assertIs(response, result)
        db.rollback.assert_called_once_with()

    def test_concurrent_reuse_for_another_job_stays_a_conflict(self):
        winner = MagicMock(project_id="different-project", kind="export")
        user = MagicMock(id="user")
        session = MagicMock(id="session", csrf_hash=digest("csrf"))
        project = MagicMock(id="project", name="Synthetic")
        db = MagicMock()
        db.scalar.side_effect = [None, None, winner]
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
