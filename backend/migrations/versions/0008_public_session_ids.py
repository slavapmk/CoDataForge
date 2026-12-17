from alembic import op
import sqlalchemy as sa
from uuid import uuid4

revision = "0008_public_session_ids"
down_revision = "0007_guest_share_exports"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("user_sessions", sa.Column("public_id", sa.String(36), nullable=True))
    conn = op.get_bind()
    ids = conn.execute(sa.text("SELECT id FROM user_sessions")).scalars().all()
    for session_id in ids:
        conn.execute(sa.text("UPDATE user_sessions SET public_id = :public_id WHERE id = :session_id"), {"public_id": str(uuid4()), "session_id": session_id})
    op.alter_column("user_sessions", "public_id", existing_type=sa.String(36), nullable=False)
    op.create_unique_constraint("uq_user_sessions_public_id", "user_sessions", ["public_id"])


def downgrade():
    op.drop_constraint("uq_user_sessions_public_id", "user_sessions", type_="unique")
    op.drop_column("user_sessions", "public_id")
