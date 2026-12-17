from alembic import op
import sqlalchemy as sa

revision = "0003_account_preferences"
down_revision = "0002_conversations_jobs_shares"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("users", sa.Column("locale", sa.String(8), nullable=False, server_default="en"))
    op.add_column("users", sa.Column("theme", sa.String(8), nullable=False, server_default="system"))


def downgrade():
    op.drop_column("users", "theme")
    op.drop_column("users", "locale")
