import unittest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from app.auth import current_session, optional_session, require_csrf, db_session
from app.db import Base
from app.main import app
from app.models import Project, ProjectMember, User


class ProjectAuthoringPresetsTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine, expire_on_commit=False)
        self.owner = User(id='owner', login='owner', password_hash='unused')
        self.reader = User(id='reader', login='reader', password_hash='unused')
        self.project = Project(id='project', name='Project', owner_id='owner')
        self.db.add_all([self.owner, self.reader, self.project])
        self.db.add(ProjectMember(project_id='project', user_id='reader', role='reader'))
        self.db.commit()
        self.actor = self.owner
        app.dependency_overrides[db_session] = lambda: self.db
        for dependency in (current_session, optional_session, require_csrf):
            app.dependency_overrides[dependency] = lambda: (self.actor, None)
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close(); app.dependency_overrides.clear(); self.db.close(); self.engine.dispose()

    def test_presets_are_versioned_project_settings(self):
        presets = {'system_prompts': [{'id': 'p1', 'name': 'Default', 'content': 'Be concise.'}], 'tool_sets': [], 'default_system_prompt_id': 'p1', 'default_tool_set_id': None}
        saved = self.client.patch('/api/v1/projects/project', json={'authoring_presets': presets}, headers={'If-Match': '1'})
        self.assertEqual(saved.status_code, 200)
        self.assertEqual(saved.json()['authoring_presets'], presets)
        self.assertEqual(saved.json()['version'], 2)
        self.assertEqual(self.client.get('/api/v1/projects/project').json()['authoring_presets'], presets)
        self.assertEqual(self.client.patch('/api/v1/projects/project', json={'authoring_presets': {}}, headers={'If-Match': '1'}).status_code, 409)

    def test_only_project_owners_and_coowners_can_change_presets(self):
        self.actor = self.reader
        response = self.client.patch('/api/v1/projects/project', json={'authoring_presets': {'system_prompts': []}}, headers={'If-Match': '1'})
        self.assertEqual(response.status_code, 403)
        self.assertEqual(self.client.get('/api/v1/projects/project').json()['authoring_presets'], {'system_prompts': [], 'tool_sets': [], 'default_system_prompt_id': None, 'default_tool_set_id': None})

    def test_rejects_dangling_default_and_duplicate_names_in_a_set(self):
        dangling = {'system_prompts': [], 'tool_sets': [], 'default_system_prompt_id': 'missing'}
        duplicate = {'system_prompts': [], 'tool_sets': [{'id': 's', 'name': 'Set', 'tools': [{'name': 'lookup', 'parameters': {}}, {'name': 'lookup', 'parameters': {}}]}]}
        self.assertEqual(self.client.patch('/api/v1/projects/project', json={'authoring_presets': dangling}, headers={'If-Match': '1'}).status_code, 422)
        self.assertEqual(self.client.patch('/api/v1/projects/project', json={'authoring_presets': duplicate}, headers={'If-Match': '1'}).status_code, 422)


if __name__ == '__main__':
    unittest.main()
