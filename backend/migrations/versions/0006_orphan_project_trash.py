from alembic import op
import sqlalchemy as sa

revision = "0006_orphan_project_trash"
down_revision = "0005_share_job_context_presence"
branch_labels = None
depends_on = None


def upgrade():
    op.drop_constraint("projects_owner_id_fkey", "projects", type_="foreignkey")
    op.alter_column("projects", "owner_id", existing_type=sa.String(36), nullable=True)
    op.create_foreign_key("fk_projects_owner_id_users", "projects", "users", ["owner_id"], ["id"], ondelete="SET NULL")


def downgrade():
    op.drop_constraint("fk_projects_owner_id_users", "projects", type_="foreignkey")
    op.alter_column("projects", "owner_id", existing_type=sa.String(36), nullable=False)
    op.create_foreign_key("projects_owner_id_fkey", "projects", "users", ["owner_id"], ["id"], ondelete="RESTRICT")
