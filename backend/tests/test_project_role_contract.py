import unittest
from datetime import datetime, timezone
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from app.auth import current_session, optional_session, require_csrf, db_session
from app.db import Base
from app.main import app
from app.models import Project, ProjectMember, User

class ProjectRoleContractTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.db = Session(self.engine, expire_on_commit=False)
        users = [User(id=x, login=x, password_hash='unused', role='admin' if x == 'admin' else 'user') for x in ('admin', 'owner', 'reader', 'other')]
        self.admin, self.owner, self.reader, self.other = users
        self.db.add_all(users)
        self.db.add_all([Project(id='owned', name='Owned', owner_id='admin'), Project(id='member', name='Member', owner_id='owner'), Project(id='unrelated', name='Unrelated', owner_id='owner'), Project(id='orphan', name='Orphan', owner_id=None, deleted_at=datetime.now(timezone.utc))])
        self.db.add_all([ProjectMember(project_id='member', user_id='admin', role='coowner'), ProjectMember(project_id='orphan', user_id='reader', role='reader'), ProjectMember(project_id='orphan', user_id='other', role='editor')])
        self.db.commit()
        self.actor = self.admin
        app.dependency_overrides[db_session] = lambda: self.db
        for dep in (current_session, optional_session, require_csrf):
            app.dependency_overrides[dep] = lambda: (self.actor, None)
        self.client = TestClient(app)

    def tearDown(self):
        self.client.close()
        app.dependency_overrides.clear()
        self.db.close()
        self.engine.dispose()

    def test_list_and_detail_agree_for_admin_roles(self):
        response = self.client.get('/api/v1/projects')
        self.assertEqual(response.status_code, 200)
        roles = {item['id']: item['my_role'] for item in response.json()['items']}
        self.assertEqual(roles, {'owned': 'owner', 'member': 'co_owner', 'unrelated': 'reader'})
        for identifier, role in roles.items():
            detail = self.client.get(f'/api/v1/projects/{identifier}')
            self.assertEqual(detail.status_code, 200)
            self.assertEqual(detail.json()['my_role'], role)
        self.assertEqual(self.client.patch('/api/v1/projects/unrelated', json={'name': 'Denied'}, headers={'If-Match': '1'}).status_code, 403)
        self.assertEqual(self.client.delete('/api/v1/projects/unrelated', headers={'If-Match': '1'}).status_code, 403)

    def test_restore_normalizes_membership(self):
        response = self.client.post('/api/v1/admin/trash/projects/orphan/restore', json={'login': 'reader'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['owner_id'], 'reader')
        self.assertEqual(response.json()['my_role'], 'reader')
        self.assertIsNone(self.db.get(ProjectMember, ('orphan', 'reader')))
        self.assertEqual(self.db.get(ProjectMember, ('orphan', 'other')).role, 'editor')
        self.actor = self.reader
        members = self.client.get('/api/v1/projects/orphan/members')
        self.assertEqual(members.status_code, 200)
        self.assertEqual([(m['user_id'], m['role']) for m in members.json()], [('reader', 'owner'), ('other', 'editor')])
        self.assertEqual(self.client.get('/api/v1/projects/orphan').json()['my_role'], 'owner')

    def test_mutations_follow_actual_role(self):
        self.assertEqual(self.client.patch('/api/v1/projects/owned', json={'name': 'Renamed'}, headers={'If-Match': '1'}).status_code, 200)
        self.assertEqual(self.client.patch('/api/v1/projects/member', json={'name': 'Renamed'}, headers={'If-Match': '1'}).status_code, 200)
        self.assertEqual(self.client.delete('/api/v1/projects/member', headers={'If-Match': '2'}).status_code, 403)
        self.assertEqual(self.client.delete('/api/v1/projects/owned', headers={'If-Match': '2'}).status_code, 204)
        self.assertEqual(self.client.delete('/api/v1/projects/owned/permanent?confirm=true').status_code, 204)

    def test_failed_restore_keeps_membership_and_admin_cannot_delete(self):
        self.assertEqual(self.client.post('/api/v1/admin/trash/projects/orphan/restore', json={'login': 'missing'}).status_code, 404)
        self.assertIsNone(self.db.get(Project, 'orphan').owner_id)
        self.assertIsNotNone(self.db.get(ProjectMember, ('orphan', 'reader')))
        self.assertEqual(self.client.delete('/api/v1/admin/trash/projects/orphan?confirm=true').status_code, 403)

if __name__ == '__main__':
    unittest.main()
