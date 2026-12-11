"""Invitation model - single-use, hashed tokens (§14 DDL, §12).

Raw tokens never reach this layer. Callers hash the token with SHA-256 and store
the hex digest in `token_hash`.
"""

from datetime import UTC, datetime, timedelta

import sqlalchemy as sa
from sqlalchemy import CheckConstraint, Index, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.core.db import Base
from app.modules.auth.models import User

DEFAULT_EXPIRES_IN_DAYS = 7


def default_expires_at() -> datetime:
    return datetime.now(UTC) + timedelta(days=DEFAULT_EXPIRES_IN_DAYS)


class Invitation(Base):
    __tablename__ = "invitations"
    __table_args__ = (
        CheckConstraint("role IN ('user','admin')", name="invitations_role_check"),
        CheckConstraint(
            "note IS NULL OR char_length(note) <= 500",
            name="invitations_note_length_check",
        ),
        CheckConstraint(
            "email IS NULL OR email = lower(email)",
            name="invitations_email_lower_check",
        ),
        Index("ix_invitations_token_hash", "token_hash", unique=True),
        Index("ix_invitations_created_at", sa.text("created_at DESC")),
        Index(
            "ix_invitations_email",
            "email",
            postgresql_where=sa.text("email IS NOT NULL"),
        ),
    )

    id: Mapped[int] = mapped_column(sa.Integer, primary_key=True, autoincrement=True)
    token_hash: Mapped[str] = mapped_column(Text, nullable=False)
    role: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sa.text("'user'"), default="user"
    )
    email: Mapped[str | None] = mapped_column(Text, nullable=True)
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by_user_id: Mapped[int | None] = mapped_column(
        sa.Integer, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    used_by_user_id: Mapped[int | None] = mapped_column(
        sa.Integer, sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(
        sa.DateTime(timezone=True), nullable=False, default=default_expires_at
    )
    used_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(sa.DateTime(timezone=True), nullable=True)

    created_by: Mapped["User | None"] = relationship(
        foreign_keys=[created_by_user_id], lazy="joined"
    )
    used_by: Mapped["User | None"] = relationship(foreign_keys=[used_by_user_id], lazy="joined")

    @validates("email")
    def _normalize_email(self, _key: str, value: str | None) -> str | None:
        """Strip then lowercase; blank or whitespace-only becomes None."""
        if value is None:
            return None
        normalized = value.strip().lower()
        return normalized or None
