from alembic import op
import sqlalchemy as sa

revision = "0004_job_import_receipts"
down_revision = "0003_account_preferences"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "job_import_records",
        sa.Column("job_id", sa.String(36), sa.ForeignKey("background_jobs.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("row_number", sa.Integer(), primary_key=True),
        sa.Column("conversation_id", sa.String(36), sa.ForeignKey("conversations.id", ondelete="CASCADE"), nullable=False),
    )


def downgrade():
    op.drop_table("job_import_records")
