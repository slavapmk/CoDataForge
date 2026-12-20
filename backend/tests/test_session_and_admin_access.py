from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
import asyncio
import unittest

from fastapi import HTTPException, Response
from fastapi.responses import JSONResponse
from starlette.requests import Request
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from app.auth import current_session, digest, optional_session, require_csrf
from app.main import admin_delete_orphan_project, admin_restore_orphan_project, can_permanently_delete_project, check_request_origin, conversation_preview, permanently_delete_project, require_project_access
from app.models import Project, ProjectMember, User, UserSession
from app.schemas import ConversationCreate, ConversationWrite, validate_conversation_data
from pydantic import ValidationError


class FakeSession:
    def __init__(self, user, session):
        self.user = user
        self.session = session
        self.commits = 0
        self.deleted = []
        self.project = None
        self.member = None
        self.successor = None
        self.scalar_results = []

    def get(self, model, _key):
        if model is UserSession:
            return self.session
        if model is User:
            return self.user
        if model is Project:
            return self.project
        if model is ProjectMember:
            return self.member
        return None

    def scalar(self, _statement):
        if self.scalar_results:
            return self.scalar_results.pop(0)
        return self.successor

    def execute(self, _statement):
        pass

    def commit(self):
        self.commits += 1

    def refresh(self, _row):
        pass

    def delete(self, row):
        self.deleted.append(row)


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

    def test_permanent_project_delete_is_owner_only(self):
        owned_project = SimpleNamespace(owner_id="owner-1")
        orphaned_project = SimpleNamespace(owner_id=None)

        self.assertTrue(can_permanently_delete_project(owned_project, "owner"))
        self.assertFalse(can_permanently_delete_project(owned_project, "co_owner"))
        self.assertFalse(can_permanently_delete_project(owned_project, "admin"))
        self.assertFalse(can_permanently_delete_project(orphaned_project, "co_owner"))
        self.assertFalse(can_permanently_delete_project(orphaned_project, "editor"))

    def test_permanent_project_delete_api_allows_owner(self):
        owner = SimpleNamespace(id="owner-1")
        project = SimpleNamespace(id="project-1", owner_id=owner.id, deleted_at=datetime.now(timezone.utc))
        db = FakeSession(owner, None)
        db.project = project

        permanently_delete_project(project.id, confirm=True, auth=(owner, None), db=db)

        self.assertEqual(db.deleted, [project])
        self.assertEqual(db.commits, 1)

    def test_permanent_project_delete_api_rejects_coowner_for_owned_and_orphaned_projects(self):
        coowner = SimpleNamespace(id="coowner-1")
        for owner_id in ("owner-1", None):
            with self.subTest(owner_id=owner_id):
                project = SimpleNamespace(id="project-1", owner_id=owner_id, deleted_at=datetime.now(timezone.utc))
                db = FakeSession(coowner, None)
                db.project = project
                db.member = SimpleNamespace(role="coowner")

                with self.assertRaises(HTTPException) as caught:
                    permanently_delete_project(project.id, confirm=True, auth=(coowner, None), db=db)

                self.assertEqual(caught.exception.status_code, 403)
                self.assertEqual(caught.exception.detail["code"], "PROJECT_FORBIDDEN")
                self.assertEqual(db.deleted, [])
                self.assertEqual(db.commits, 0)

    def test_admin_cannot_permanently_delete_orphaned_project(self):
        admin = SimpleNamespace(id="admin-1", role="admin", active=True)
        project = SimpleNamespace(id="project-1", owner_id=None, deleted_at=datetime.now(timezone.utc))
        db = FakeSession(admin, None)
        db.project = project

        with self.assertRaises(HTTPException) as caught:
            admin_delete_orphan_project(project.id, confirm=True, auth=(admin, None), db=db)

        self.assertEqual(caught.exception.status_code, 403)
        self.assertEqual(caught.exception.detail["code"], "PROJECT_FORBIDDEN")
        self.assertEqual(db.deleted, [])
        self.assertEqual(db.commits, 0)

    def test_admin_can_restore_orphaned_project_to_active_owner(self):
        admin = SimpleNamespace(id="admin-1", role="admin", active=True)
        successor = SimpleNamespace(id="owner-2", login="new-owner", active=True)
        project = SimpleNamespace(
            id="project-1", name="Recovered", description="", dataset_type="sft",
            target_model_id="model-1", owner_id=None, deleted_at=datetime.now(timezone.utc),
            created_at=datetime.now(timezone.utc), updated_at=datetime.now(timezone.utc), version=3,
        )
        db = FakeSession(admin, None)
        db.project = project
        db.successor = successor
        db.scalar_results = [project, successor]

        result = admin_restore_orphan_project(project.id, SimpleNamespace(login="new-owner"), auth=(admin, None), db=db)

        self.assertEqual(result.owner_id, successor.id)
        self.assertIsNone(project.deleted_at)
        self.assertEqual(project.version, 4)
        self.assertEqual(db.commits, 1)

    def test_project_permission_change_does_not_expand_single_conversation_access(self):
        admin = SimpleNamespace(id="admin-1", role="admin")
        project = SimpleNamespace(id="project-1", owner_id="owner-1", deleted_at=None)
        db = FakeSession(admin, None)
        db.project = project

        _, role = require_project_access(db, project.id, admin)
        self.assertEqual(role, "reader")
        with self.assertRaises(HTTPException) as caught:
            require_project_access(db, project.id, admin, write=True)
        self.assertEqual(caught.exception.status_code, 403)


class RequestOriginTests(unittest.TestCase):
    def make_proxy_request(self, origin):
        return Request(
            {
                "type": "http",
                "http_version": "1.1",
                "method": "POST",
                "scheme": "http",
                "path": "/api/v1/auth/login",
                "raw_path": b"/api/v1/auth/login",
                "query_string": b"",
                "headers": [
                    (b"host", b"127.0.0.1:38080"),
                    (b"origin", origin.encode()),
                ],
                # ProxyHeadersMiddleware has replaced the original NGINX peer.
                "client": ("127.0.0.1", 0),
                "server": ("api", 8000),
            }
        )

    def test_accepts_same_origin_after_proxy_header_middleware(self):
        check_request_origin(self.make_proxy_request("http://127.0.0.1:38080"))

    def test_rejects_different_origin_after_proxy_header_middleware(self):
        with self.assertRaises(HTTPException) as caught:
            check_request_origin(self.make_proxy_request("https://attacker.example"))
        self.assertEqual(caught.exception.status_code, 403)

    def test_requires_origin_or_referer(self):
        request = self.make_proxy_request("http://127.0.0.1:38080")
        request.scope["headers"] = [(b"host", b"127.0.0.1:38080")]
        with self.assertRaises(HTTPException) as caught:
            check_request_origin(request)
        self.assertEqual(caught.exception.status_code, 403)
        self.assertEqual(caught.exception.detail["code"], "ORIGIN_REQUIRED")

    def run_through_proxy_headers(self, peer, origin):
        result = {}

        async def app(scope, receive, send):
            try:
                check_request_origin(Request(scope))
                response = JSONResponse({"ok": True})
            except HTTPException as exc:
                response = JSONResponse({"code": exc.detail["code"]}, status_code=exc.status_code)
            await response(scope, receive, send)

        middleware = ProxyHeadersMiddleware(app, trusted_hosts=["172.30.0.5"])
        scope = {
            "type": "http",
            "http_version": "1.1",
            "method": "POST",
            "scheme": "http",
            "path": "/api/v1/auth/login",
            "raw_path": b"/api/v1/auth/login",
            "query_string": b"",
            "headers": [
                (b"host", b"dataset.example"),
                (b"origin", origin.encode()),
                (b"x-forwarded-proto", b"https"),
                (b"x-forwarded-for", b"203.0.113.10"),
            ],
            "client": (peer, 12345),
            "server": ("api", 8000),
        }

        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message):
            if message["type"] == "http.response.start":
                result["status"] = message["status"]
            elif message["type"] == "http.response.body":
                result["body"] = message.get("body", b"")

        asyncio.run(middleware(scope, receive, send))
        return result

    def test_https_origin_is_allowed_when_forwarded_scheme_is_from_trusted_proxy(self):
        result = self.run_through_proxy_headers("172.30.0.5", "https://dataset.example")
        self.assertEqual(result["status"], 200)

    def test_untrusted_peer_cannot_set_forwarded_https_scheme(self):
        result = self.run_through_proxy_headers("172.30.0.99", "https://dataset.example")
        self.assertEqual(result["status"], 403)
        self.assertIn(b"ORIGIN_INVALID", result["body"])


class BootstrapCsrfTests(unittest.TestCase):
    def setUp(self):
        self.user = SimpleNamespace(id="admin-1", role="admin", must_change_credentials=True)
        self.session = SimpleNamespace(csrf_hash=digest("valid-token"))

    def test_bootstrap_dependency_rejects_missing_csrf(self):
        with self.assertRaises(HTTPException) as caught:
            require_csrf((self.user, self.session), None)
        self.assertEqual(caught.exception.status_code, 403)
        self.assertEqual(caught.exception.detail["code"], "CSRF_INVALID")

    def test_bootstrap_dependency_rejects_invalid_csrf(self):
        with self.assertRaises(HTTPException) as caught:
            require_csrf((self.user, self.session), "invalid-token")
        self.assertEqual(caught.exception.status_code, 403)
        self.assertEqual(caught.exception.detail["code"], "CSRF_INVALID")


class ConversationDataValidationTests(unittest.TestCase):
    def test_create_rejects_null_message_items(self):
        with self.assertRaises(ValidationError):
            ConversationCreate(data={"type": "sft", "messages": [None]})

    def test_write_rejects_null_message_items(self):
        with self.assertRaises(ValidationError):
            ConversationWrite(lease_token="token", expected_version=1, status="draft", data={"messages": [None]})

    def test_import_validator_rejects_null_message_with_row_error_detail(self):
        with self.assertRaisesRegex(ValueError, "Messages must be objects"):
            validate_conversation_data({"messages": [None]})

    def test_summary_preview_skips_malformed_legacy_messages(self):
        self.assertEqual(conversation_preview({"messages": [None, {"role": "user", "content": "kept"}]}), "kept")
        self.assertEqual(conversation_preview({"messages": None}), "")

if __name__ == "__main__":
    unittest.main()
