from alembic import op
import sqlalchemy as sa

revision = "0005_share_job_context_presence"
down_revision = "0004_job_import_receipts"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("background_jobs", sa.Column("share_id", sa.String(36), nullable=True))
    op.create_table(
        "project_presence",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.String(36)),
        sa.Column("session_id", sa.String(64)),
        sa.Column("tab_id", sa.String(128), nullable=False),
        sa.Column("guest_id", sa.String(64)),
        sa.Column("display_name", sa.String(64), nullable=False),
        sa.Column("mode", sa.String(16), nullable=False, server_default="view"),
        sa.Column("conversation_id", sa.String(36)),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_project_presence_project_id", "project_presence", ["project_id"])
    op.create_index("ix_project_presence_last_seen_at", "project_presence", ["last_seen_at"])


def downgrade():
    op.drop_index("ix_project_presence_last_seen_at", table_name="project_presence")
    op.drop_index("ix_project_presence_project_id", table_name="project_presence")
    op.drop_table("project_presence")
    op.drop_column("background_jobs", "share_id")
