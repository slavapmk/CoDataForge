from types import SimpleNamespace
import unittest
from fastapi import HTTPException, Response
from pydantic import ValidationError
from app.auth import digest, require_csrf
from app.main import me, update_preferences
from app.schemas import PreferencesUpdate

class DB:
    def __init__(self): self.commits = 0
    def commit(self): self.commits += 1
    def refresh(self, user): pass

class PreferenceSessionBindingTests(unittest.TestCase):
    def setUp(self):
        self.user = SimpleNamespace(id='user-one', login='owner', role='user', must_change_credentials=False, locale='ru', theme='dark')
        self.session = SimpleNamespace(id='session-secret', public_id='session-one', csrf_hash=digest('csrf-one'))
        self.db = DB()
    def test_matching_session_preserves_locale(self):
        auth = require_csrf((self.user, self.session), 'csrf-one')
        update_preferences(PreferencesUpdate(theme='light'), 'session-one', auth, self.db)
        self.assertEqual((self.user.theme, self.user.locale, self.db.commits), ('light', 'ru', 1))
    def test_mismatch_rejected_before_mutation(self):
        auth = require_csrf((self.user, self.session), 'csrf-one')
        with self.assertRaises(HTTPException) as error:
            update_preferences(PreferencesUpdate(locale='en'), 'other-session', auth, self.db)
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual((self.user.locale, self.db.commits), ('ru', 0))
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

    def test_repeated_auth_me_reads_preserve_the_valid_csrf_token(self):
        for _ in range(2):
            response = Response()
            result = me(response, 'csrf-one', (self.user, self.session), self.db)
            self.assertEqual(result['csrf_token'], 'csrf-one')
            self.assertEqual(self.session.csrf_hash, digest('csrf-one'))
            self.assertIn('csrf_token=csrf-one', response.headers['set-cookie'])
        self.assertEqual(self.db.commits, 0)

    def test_auth_me_replaces_a_missing_or_invalid_csrf_token(self):
        response = Response()
        result = me(response, None, (self.user, self.session), self.db)
        self.assertNotEqual(result['csrf_token'], 'csrf-one')
        self.assertEqual(self.session.csrf_hash, digest(result['csrf_token']))
        self.assertEqual(self.db.commits, 1)
