from alembic import op
import sqlalchemy as sa

revision = "0010_presence_share_context"
down_revision = "0009_server_settings"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("project_presence", sa.Column("share_id", sa.String(36), nullable=True))
    op.create_index("ix_project_presence_share_id", "project_presence", ["share_id"])


def downgrade():
    op.drop_index("ix_project_presence_share_id", table_name="project_presence")
    op.drop_column("project_presence", "share_id")
