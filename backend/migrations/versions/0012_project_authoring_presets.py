from alembic import op
import sqlalchemy as sa

revision = "0012_project_authoring_presets"
down_revision = "0011_job_report_errors"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("projects", sa.Column("authoring_presets", sa.JSON(), nullable=False, server_default=sa.text("'{}'")))


def downgrade():
    op.drop_column("projects", "authoring_presets")
