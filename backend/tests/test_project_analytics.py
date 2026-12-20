import unittest
from datetime import datetime, timezone
from types import SimpleNamespace

from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.db import Base
from app.main import project_analytics
from app.models import Conversation, Project, User


class ProjectAnalyticsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = create_engine("sqlite://")
        Base.metadata.create_all(cls.engine)

    @classmethod
    def tearDownClass(cls):
        cls.engine.dispose()

    def setUp(self):
        self.db = Session(self.engine)
        self.user = User(id="analytics-user", login="analytics-user", password_hash="unused", role="user")
        self.db.add(self.user)
        self.project = Project(id="analytics-project", name="Analytics", owner_id=self.user.id)
        other = Project(id="other-project", name="Other", owner_id=self.user.id)
        self.db.add_all([self.project, other])
        self.db.flush()

    def tearDown(self):
        self.db.rollback()
        self.db.close()

    def record(self, identifier, project, status, data, deleted=False):
        row = Conversation(id=identifier, project_id=project, status=status, data=data,
                           deleted_at=datetime.now(timezone.utc) if deleted else None)
        self.db.add(row)

    def test_exact_counts_are_scoped_and_exclude_trashed_records(self):
        self.record("a", self.project.id, "ready", {"type": "sft", "messages": [{"secret": "body"}]})
        self.record("b", self.project.id, "draft", {"type": "preference"})
        self.record("c", self.project.id, "ready", {})
        self.record("d", self.project.id, "ready", {"type": "rl"}, deleted=True)
        self.record("e", "other-project", "review", {"type": "kto"})
        self.db.flush()

        result = project_analytics(self.project.id, None, (self.user, None), self.db)

        self.assertEqual(result.model_dump(), {
            "total": 3,
            "by_status": {"draft": 1, "ready": 2},
            "by_type": {"preference": 1, "sft": 2},
        })
        self.assertNotIn("secret", str(result.model_dump()))

    def test_empty_project_returns_zero_and_empty_distributions(self):
        result = project_analytics(self.project.id, None, (self.user, None), self.db)
        self.assertEqual(result.model_dump(), {"total": 0, "by_status": {}, "by_type": {}})


if __name__ == "__main__":
    unittest.main()
