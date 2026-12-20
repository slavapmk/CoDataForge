import unittest
from unittest.mock import MagicMock, patch

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from app import main
from app.auth import digest
from app.schemas import JobCreate


class JobIdempotencyRaceTests(unittest.TestCase):
    def invoke_with_commit_race(self, winner):
        user = MagicMock(id="user")
        session = MagicMock(id="session", csrf_hash=digest("csrf"))
        project = MagicMock(id="project", name="Synthetic")
        db = MagicMock()
        db.scalar.side_effect = [None, None, winner]
        db.commit.side_effect = IntegrityError("insert", {}, RuntimeError("unique conflict"))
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
        response, db, result = self.invoke_with_commit_race(winner)
        self.assertIs(response, result)
        db.rollback.assert_called_once_with()
        self.assertEqual(db.scalar.call_count, 3)

    def test_concurrent_reuse_for_another_job_stays_a_conflict(self):
        winner = MagicMock(project_id="different-project", kind="export")
        user = MagicMock(id="user")
        session = MagicMock(id="session", csrf_hash=digest("csrf"))
        project = MagicMock(id="project", name="Synthetic")
        db = MagicMock()
        db.scalar.side_effect = [None, None, winner]
        db.commit.side_effect = IntegrityError("insert", {}, RuntimeError("unique conflict"))
        with patch.object(main, "require_project_access", return_value=(project, "owner")), \
                patch.object(main, "resolve_share", return_value=None):
            with self.assertRaises(HTTPException) as caught:
                main.create_job(
                    "project", JobCreate(kind="export", idempotency_key="same-request-key"),
                    share_token=None, csrf_header="csrf", auth=(user, session), db=db,
                )
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(caught.exception.detail["code"], "IDEMPOTENCY_KEY_REUSED")


if __name__ == "__main__":
    unittest.main()
