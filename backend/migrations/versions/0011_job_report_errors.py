from alembic import op
import sqlalchemy as sa

revision = "0011_job_report_errors"
down_revision = "0010_presence_share_context"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "job_report_errors",
        sa.Column("job_id", sa.String(36), sa.ForeignKey("background_jobs.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("row_number", sa.Integer(), primary_key=True),
        sa.Column("code", sa.String(64), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
    )


def downgrade():
    op.drop_table("job_report_errors")
