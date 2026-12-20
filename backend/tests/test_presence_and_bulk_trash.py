import unittest
from datetime import datetime, timedelta, timezone

from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.auth import digest
from app.db import Base
from app.main import bulk_conversations, list_presence
from app.models import Conversation, Project, ProjectPresence, ProjectShare, User
from app.schemas import BulkConversationsRequest


class PresenceAndBulkTrashTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine, expire_on_commit=False)
        self.owner = User(id="owner", login="owner", password_hash="unused", role="user")
        self.project = Project(id="project", name="Project", owner_id=self.owner.id)
        self.share_a = ProjectShare(id="share-a", project_id=self.project.id, secret_hash=digest("token-a"), label="A", role="view", created_by=self.owner.id, expires_at=datetime.now(timezone.utc) + timedelta(days=1))
        self.share_b = ProjectShare(id="share-b", project_id=self.project.id, secret_hash=digest("token-b"), label="B", role="view", created_by=self.owner.id, expires_at=datetime.now(timezone.utc) + timedelta(days=1))
        self.db.add_all([self.owner, self.project, self.share_a, self.share_b])
        self.db.flush()

    def tearDown(self):
        self.db.rollback()
        self.db.close()
        self.engine.dispose()

    def test_presence_is_scoped_to_current_share_context(self):
        self.db.add_all([
            ProjectPresence(id="presence-a", project_id=self.project.id, share_id=self.share_a.id, tab_id="a", guest_id="guest-a", display_name="Guest A", mode="view"),
            ProjectPresence(id="presence-b", project_id=self.project.id, share_id=self.share_b.id, tab_id="b", guest_id="guest-b", display_name="Guest B", mode="view"),
            ProjectPresence(id="presence-direct", project_id=self.project.id, share_id=None, tab_id="direct", guest_id="guest-direct", display_name="Direct", mode="view"),
        ])
        self.db.flush()
        result = list_presence(self.project.id, "token-a", None, self.db)
        self.assertEqual([row.guest_id for row in result], ["guest-a"])

    def test_bulk_restore_is_allowed_for_owner_of_trashed_project(self):
        self.project.deleted_at = datetime.now(timezone.utc)
        row = Conversation(id="orphaned-conversation", project_id=self.project.id, status="ready", version=1, data={}, deleted_at=datetime.now(timezone.utc))
        self.db.add(row)
        self.db.flush()
        result = bulk_conversations(self.project.id, BulkConversationsRequest(operation="restore", items=[{"id": row.id, "expected_version": 1}]), None, (self.owner, None), self.db)
        self.assertEqual((result.updated, result.skipped), (1, 0))
        self.assertIsNone(self.db.get(Conversation, row.id).deleted_at)

    def test_bulk_restore_reports_success_and_partial_version_conflict(self):
        now = datetime.now(timezone.utc)
        self.db.add_all([
            Conversation(id="restore-ok", project_id=self.project.id, status="ready", version=2, data={"messages": []}, deleted_at=now),
            Conversation(id="restore-conflict", project_id=self.project.id, status="draft", version=4, data={"messages": []}, deleted_at=now),
        ])
        self.db.flush()
        request = BulkConversationsRequest(operation="restore", items=[
            {"id": "restore-ok", "expected_version": 2},
            {"id": "restore-conflict", "expected_version": 3},
        ])
        result = bulk_conversations(self.project.id, request, None, (self.owner, None), self.db)
        self.assertEqual((result.updated, result.skipped), (1, 1))
        self.assertEqual(result.results[0].state, "updated")
        self.assertEqual((result.results[1].state, result.results[1].reason_code, result.results[1].current_version), ("skipped", "VERSION_CONFLICT", 4))
        restored = self.db.get(Conversation, "restore-ok")
        still_trashed = self.db.get(Conversation, "restore-conflict")
        self.assertIsNone(restored.deleted_at)
        self.assertEqual(restored.version, 3)
        self.assertIsNotNone(still_trashed.deleted_at)


if __name__ == "__main__":
    unittest.main()
