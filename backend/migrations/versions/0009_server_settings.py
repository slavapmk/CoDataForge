from alembic import op
import sqlalchemy as sa

revision = "0009_server_settings"
down_revision = "0008_public_session_ids"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "server_settings",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("value", sa.Text(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    op.drop_table("server_settings")
