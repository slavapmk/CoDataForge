from types import SimpleNamespace
import unittest
from fastapi import HTTPException
from pydantic import ValidationError
from app.auth import digest, require_csrf
from app.main import update_preferences
from app.schemas import PreferencesUpdate

class DB:
    def __init__(self): self.commits = 0
    def commit(self): self.commits += 1
    def refresh(self, user): pass

class PreferenceSessionBindingTests(unittest.TestCase):
    def setUp(self):
        self.user = SimpleNamespace(locale='ru', theme='dark')
        self.session = SimpleNamespace(public_id='session-one', csrf_hash=digest('csrf-one'))
        self.db = DB()
    def test_matching_session_preserves_locale(self):
        auth = require_csrf((self.user, self.session), 'csrf-one')
        update_preferences(PreferencesUpdate(theme='light'), 'session-one', auth, self.db)
        self.assertEqual((self.user.theme, self.user.locale, self.db.commits), ('light', 'ru', 1))
    def test_mismatch_rejected_before_mutation(self):
        auth = require_csrf((self.user, self.session), 'csrf-one')
        with self.assertRaises(HTTPException) as error:
            update_preferences(PreferencesUpdate(theme='light'), 'other-session', auth, self.db)
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual((self.user.theme, self.db.commits), ('dark', 0))
    def test_csrf_rotation_keeps_session_precondition(self):
        self.session.csrf_hash = digest('csrf-two')
        with self.assertRaises(HTTPException): require_csrf((self.user, self.session), 'csrf-one')
        auth = require_csrf((self.user, self.session), 'csrf-two')
        update_preferences(PreferencesUpdate(theme='light'), 'session-one', auth, self.db)
        self.assertEqual(self.user.theme, 'light')
    def test_legacy_call_and_validator(self):
        update_preferences(PreferencesUpdate(locale='en'), None, (self.user, self.session), self.db)
        self.assertEqual(self.user.locale, 'en')
        with self.assertRaises(ValidationError): PreferencesUpdate(theme='invalid')
