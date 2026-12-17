from alembic import op
import sqlalchemy as sa

revision = "0007_guest_share_exports"
down_revision = "0006_orphan_project_trash"
branch_labels = None
depends_on = None


def upgrade():
    op.alter_column("background_jobs", "user_id", existing_type=sa.String(36), nullable=True)
    op.alter_column("background_jobs", "session_id", existing_type=sa.String(64), nullable=True)


def downgrade():
    op.alter_column("background_jobs", "session_id", existing_type=sa.String(64), nullable=False)
    op.alter_column("background_jobs", "user_id", existing_type=sa.String(36), nullable=False)
