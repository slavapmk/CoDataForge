import unittest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from app.auth import current_session, optional_session, require_csrf, db_session
from app.db import Base
from app.main import app
from app.models import Project, ProjectMember, User


class ProjectMemberManagementTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine, expire_on_commit=False)
        self.owner = User(id='owner-id', login='owner', password_hash='unused', role='user')
        self.manager = User(id='manager-id', login='manager', password_hash='unused', role='user')
        self.other = User(id='other-id', login='other', password_hash='unused', role='user')
        self.reader = User(id='reader-id', login='reader', password_hash='unused', role='user')
        self.new_reader = User(id='new-id', login='new-reader', password_hash='unused', role='user')
        self.db.add_all([self.owner, self.manager, self.other, self.reader, self.new_reader])
        self.db.add(Project(id='project', name='Members', owner_id=self.owner.id))
        self.db.add_all([
            ProjectMember(project_id='project', user_id=self.manager.id, role='coowner'),
            ProjectMember(project_id='project', user_id=self.other.id, role='coowner'),
            ProjectMember(project_id='project', user_id=self.reader.id, role='reader'),
        ])
        self.db.commit()
        self.actor = self.manager
        app.dependency_overrides[db_session] = lambda: self.db
        for dep in (current_session, optional_session, require_csrf):
            app.dependency_overrides[dep] = lambda: (self.actor, None)
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()
        self.db.close()
        self.engine.dispose()

    def test_co_owner_adds_and_changes_member_roles_including_co_owners(self):
        added = self.client.post('/api/v1/projects/project/members', json={'login': 'new-reader', 'role': 'reader'})
        self.assertEqual(added.status_code, 201)
        self.assertEqual(added.json()['user_id'], 'new-id')
        self.assertEqual(added.json()['role'], 'reader')

        changed = self.client.post('/api/v1/projects/project/members', json={'login': 'other', 'role': 'editor'})
        self.assertEqual(changed.status_code, 201)
        self.assertEqual(changed.json()['role'], 'editor')
        changed_again = self.client.post('/api/v1/projects/project/members', json={'login': 'other', 'role': 'co_owner'})
        self.assertEqual(changed_again.status_code, 201)
        self.assertEqual(changed_again.json()['role'], 'co_owner')

        removed = self.client.delete('/api/v1/projects/project/members/reader-id')
        self.assertEqual(removed.status_code, 204)
        listed = self.client.get('/api/v1/projects/project/members')
        self.assertEqual(listed.status_code, 200)
        self.assertEqual([(item['login'], item['role']) for item in listed.json()], [
            ('owner', 'owner'), ('manager', 'co_owner'), ('other', 'co_owner'), ('new-reader', 'reader'),
        ])

    def test_owner_transfers_only_to_existing_member_by_immutable_user_id(self):
        self.actor = self.owner
        response = self.client.post('/api/v1/projects/project/owner', json={'user_id': self.reader.id})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['owner_id'], self.reader.id)
        self.assertEqual(response.json()['my_role'], 'co_owner')
        self.assertIsNone(self.db.get(ProjectMember, ('project', self.reader.id)))
        self.assertEqual(self.db.get(ProjectMember, ('project', self.owner.id)).role, 'coowner')
        members = self.client.get('/api/v1/projects/project/members')
        self.assertEqual(members.status_code, 200)
        self.assertEqual([(item['user_id'], item['role']) for item in members.json()], [
            (self.reader.id, 'owner'), (self.manager.id, 'co_owner'), (self.other.id, 'co_owner'), (self.owner.id, 'co_owner'),
        ])


if __name__ == '__main__':
    unittest.main()
