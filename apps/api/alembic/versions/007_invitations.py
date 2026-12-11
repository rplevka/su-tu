"""Create the invitations table.

Revision ID: 007_invitations
Revises: 006_merge_avatar_gamification
Create Date: 2026-12-11

§14 DDL: single-use invitation tokens for invite-only registration. Only the
SHA-256 hex digest of a token is stored. Status is derived from used_at,
revoked_at and expires_at, so no status column exists.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "007_invitations"
down_revision: str | None = "006_merge_avatar_gamification"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "invitations",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("token_hash", sa.Text(), nullable=False),
        sa.Column("role", sa.Text(), nullable=False, server_default=sa.text("'user'")),
        sa.Column("email", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column(
            "created_by_user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "used_by_user_id",
            sa.Integer(),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("role IN ('user','admin')", name="invitations_role_check"),
        sa.CheckConstraint(
            "note IS NULL OR char_length(note) <= 500",
            name="invitations_note_length_check",
        ),
        sa.CheckConstraint(
            "email IS NULL OR email = lower(email)",
            name="invitations_email_lower_check",
        ),
    )
    op.create_index("ix_invitations_token_hash", "invitations", ["token_hash"], unique=True)
    op.execute("CREATE INDEX ix_invitations_created_at ON invitations (created_at DESC)")
    op.create_index(
        "ix_invitations_email",
        "invitations",
        ["email"],
        postgresql_where=sa.text("email IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_invitations_email", table_name="invitations")
    op.drop_index("ix_invitations_created_at", table_name="invitations")
    op.drop_index("ix_invitations_token_hash", table_name="invitations")
    op.drop_table("invitations")
