from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import unittest

from fastapi import HTTPException, Response
from starlette.requests import Request

from app.auth import current_session, digest, optional_session
from app.main import require_project_access
from app.models import Project, ProjectMember, User, UserSession


class FakeSession:
    def __init__(self, user, session):
        self.user = user
        self.session = session
        self.commits = 0

    def get(self, model, _key):
        if model is UserSession:
            return self.session
        if model is User:
            return self.user
        if model is Project:
            return self.project
        if model is ProjectMember:
            return None
        return None

    def commit(self):
        self.commits += 1

    def delete(self, _row):
        pass


def make_request():
    return Request(
        {
            "type": "http",
            "http_version": "1.1",
            "method": "GET",
            "scheme": "https",
            "path": "/api/v1/auth/me",
            "raw_path": b"/api/v1/auth/me",
            "query_string": b"",
            "headers": [],
            "client": ("192.0.2.10", 12345),
            "server": ("example.test", 443),
        }
    )


class SessionRefreshTests(unittest.TestCase):
    def setUp(self):
        now = datetime.now(timezone.utc)
        self.user = SimpleNamespace(id="user-1", active=True, role="user")
        self.session = SimpleNamespace(
            id="session-secret",
            user_id=self.user.id,
            csrf_hash=digest("csrf-secret"),
            expires_at=now + timedelta(minutes=1),
            last_seen_at=now,
        )
        self.db = FakeSession(self.user, self.session)

    def test_authenticated_request_refreshes_both_valid_cookies(self):
        response = Response()
        current_session(make_request(), response, self.db, "session-secret", "csrf-secret")
        cookies = response.headers.getlist("set-cookie")
        self.assertEqual(len(cookies), 2)
        for cookie in cookies:
            self.assertIn("Max-Age=2592000", cookie)
            self.assertIn("SameSite=lax", cookie)
            self.assertIn("Secure", cookie)
        self.assertIn("cdf_session=session-secret", cookies[0])
        self.assertIn("HttpOnly", cookies[0])
        self.assertIn("csrf_token=csrf-secret", cookies[1])
        self.assertNotIn("HttpOnly", cookies[1])
        self.assertGreater(self.session.expires_at, datetime.now(timezone.utc) + timedelta(days=29))
        self.assertEqual(self.db.commits, 1)

    def test_optional_request_refreshes_csrf_only_when_token_matches(self):
        response = Response()
        optional_session(make_request(), response, self.db, "session-secret", "wrong-token")
        cookies = response.headers.getlist("set-cookie")
        self.assertEqual(len(cookies), 1)
        self.assertIn("cdf_session=session-secret", cookies[0])
        self.assertNotIn("csrf_token", cookies[0])
        self.assertEqual(self.db.commits, 1)

    def test_invalid_or_expired_session_is_not_refreshed(self):
        response = Response()
        self.session.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        with self.assertRaises(HTTPException) as caught:
            current_session(make_request(), response, self.db, "session-secret", "csrf-secret")
        self.assertEqual(caught.exception.status_code, 401)
        self.assertEqual(response.headers.getlist("set-cookie"), [])


class AdminReadAccessTests(unittest.TestCase):
    def test_admin_can_read_project_with_reader_permissions_only(self):
        admin = SimpleNamespace(id="admin-1", role="admin")
        project = SimpleNamespace(id="project-1", owner_id="owner-1", deleted_at=None)
        db = FakeSession(admin, None)
        db.project = project

        resolved, role = require_project_access(db, project.id, admin)

        self.assertIs(resolved, project)
        self.assertEqual(role, "reader")
        with self.assertRaises(HTTPException) as caught:
            require_project_access(db, project.id, admin, write=True)
        self.assertEqual(caught.exception.status_code, 403)


if __name__ == "__main__":
    unittest.main()
