from unittest.mock import patch

from fastapi.testclient import TestClient

from app.auth import db_session
from app.main import app
from app.models import ServerSetting, User


class RegistrationDatabase:
    def __init__(self):
        self.user = None

    def get(self, model, _key):
        assert model is ServerSetting
        return None

    def add(self, user):
        assert isinstance(user, User)
        self.user = user

    def flush(self):
        pass

    def commit(self):
        pass

    def refresh(self, _user):
        if self.user.id is None:
            self.user.id = "test-user"
        if self.user.locale is None:
            self.user.locale = "en"
        if self.user.theme is None:
            self.user.theme = "system"
        if self.user.role is None:
            self.user.role = "user"
        if self.user.must_change_credentials is None:
            self.user.must_change_credentials = False


def test_registration_persists_requested_locale_and_legacy_omission_defaults_to_english():
    databases = []

    def provide_database():
        db = RegistrationDatabase()
        databases.append(db)
        yield db

    app.dependency_overrides[db_session] = provide_database
    try:
        client = TestClient(app)
        with patch("app.main.password_hash.hash", return_value="hashed"), patch(
            "app.main.create_session", return_value=(None, "session", "csrf")
        ):
            russian = client.post(
                "/api/v1/auth/register",
                json={"login": "russian", "password": "password1", "locale": "ru"},
                headers={"origin": "http://testserver"},
            )
            english_legacy = client.post(
                "/api/v1/auth/register",
                json={"login": "legacy", "password": "password1"},
                headers={"origin": "http://testserver"},
            )
        assert russian.status_code == 201
        assert russian.json()["user"]["locale"] == "ru"
        assert databases[0].user.locale == "ru"
        assert english_legacy.status_code == 201
        assert english_legacy.json()["user"]["locale"] == "en"
    finally:
        app.dependency_overrides.pop(db_session, None)


def test_registration_rejects_unsupported_locale():
    client = TestClient(app)
    response = client.post(
        "/api/v1/auth/register",
        json={"login": "unsupported", "password": "password1", "locale": "fr"},
        headers={"origin": "http://testserver"},
    )
    assert response.status_code == 422
