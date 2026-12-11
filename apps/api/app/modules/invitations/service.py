"""Invitation service - hashed single-use tokens (§12 auth, §14 DDL).

Raw tokens never reach storage or logs. `hash_token` is the only bridge between
the raw value shown once to an admin and the SHA-256 hex digest in the table.
"""

import hashlib
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import get_args

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.core.config import settings
from app.modules.auth.models import User
from app.modules.invitations.models import DEFAULT_EXPIRES_IN_DAYS, Invitation
from app.modules.invitations.schemas import (
    MAX_EXPIRES_IN_DAYS,
    InvitationStatus,
    InvitationStatusFilter,
)

_INVITATION_STATUSES: tuple[str, ...] = get_args(InvitationStatus)

_INVALID = "invalid"


class InvitationNotFoundError(Exception):
    """Invitation id does not exist."""


class InvitationConflictError(Exception):
    """Invitation is used or already revoked."""


class InvitationInvalidError(Exception):
    """Token does not match any invitation."""


class InvitationStateError(Exception):
    """Token is used, revoked or expired."""

    def __init__(self, reason: str):
        self.reason = reason
        super().__init__(f"invitation is {reason}")


class InvitationEmailMismatchError(Exception):
    """Bound invitation email does not match the registration email."""


@dataclass(frozen=True)
class InvitationValidation:
    """Internal validation result. Public routes expose only valid, reason,
    email and expires_at; role stays server-side."""

    valid: bool
    reason: str | None = None
    invitation: Invitation | None = None
    email: str | None = None
    role: str | None = None
    expires_at: datetime | None = None


def hash_token(raw: str) -> str:
    """SHA-256 hex digest of the raw token (§ token handling)."""
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def invite_url(raw: str) -> str:
    """Public invite link - token in the fragment, never in the query."""
    return f"{settings.public_web_url.rstrip('/')}/register#invite={raw}"


def normalize_email(value: str | None) -> str | None:
    """Strip then lowercase; blank becomes None."""
    if value is None:
        return None
    normalized = value.strip().lower()
    return normalized or None


def derive_status(invitation: Invitation, now: datetime | None = None) -> InvitationStatus:
    """Derived status precedence: revoked, used, expired, pending."""
    current = now or datetime.now(UTC)
    if invitation.revoked_at is not None:
        return "revoked"
    if invitation.used_at is not None:
        return "used"
    if invitation.expires_at <= current:
        return "expired"
    return "pending"


def invitation_to_dict(invitation: Invitation) -> dict[str, object]:
    """Admin list/revoke shape: never includes token or token hash."""
    return {
        "id": invitation.id,
        "role": invitation.role,
        "email": invitation.email,
        "note": invitation.note,
        "status": derive_status(invitation),
        "created_by": (
            invitation.created_by.display_name if invitation.created_by is not None else None
        ),
        "used_by": invitation.used_by.display_name if invitation.used_by is not None else None,
        "created_at": invitation.created_at,
        "expires_at": invitation.expires_at,
        "used_at": invitation.used_at,
        "revoked_at": invitation.revoked_at,
    }


async def create_invitation(
    session: AsyncSession,
    *,
    admin: User,
    role: str = "user",
    email: str | None = None,
    expires_in_days: int = DEFAULT_EXPIRES_IN_DAYS,
    note: str | None = None,
) -> tuple[Invitation, str]:
    """Create an invitation and return it with the raw token shown once."""
    if role not in ("user", "admin"):
        raise ValueError("role must be one of user, admin")
    if expires_in_days < 1 or expires_in_days > MAX_EXPIRES_IN_DAYS:
        raise ValueError(f"expires_in_days must be in [1, {MAX_EXPIRES_IN_DAYS}]")

    now = datetime.now(UTC)
    raw = secrets.token_urlsafe(32)
    normalized_note = note.strip() if note is not None else None
    invitation = Invitation(
        token_hash=hash_token(raw),
        role=role,
        email=normalize_email(email),
        note=normalized_note or None,
        created_by_user_id=admin.id,
        created_at=now,
        expires_at=now + timedelta(days=expires_in_days),
    )
    session.add(invitation)
    await session.commit()
    await session.refresh(invitation)
    return invitation, raw


def _status_filter(status: InvitationStatusFilter, now: datetime) -> list[ColumnElement[bool]]:
    if status == "revoked":
        return [Invitation.revoked_at.is_not(None)]
    if status == "used":
        return [Invitation.revoked_at.is_(None), Invitation.used_at.is_not(None)]
    if status == "expired":
        return [
            Invitation.revoked_at.is_(None),
            Invitation.used_at.is_(None),
            Invitation.expires_at <= now,
        ]
    if status == "pending":
        return [
            Invitation.revoked_at.is_(None),
            Invitation.used_at.is_(None),
            Invitation.expires_at > now,
        ]
    return []


async def list_invitations(
    session: AsyncSession,
    *,
    status: InvitationStatusFilter = "all",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[Invitation], int]:
    """List invitations with derived status filtering and total count."""
    if status not in ("all", *_INVITATION_STATUSES):
        raise ValueError("status must be one of all, pending, used, revoked, expired")
    if limit < 1 or limit > 100:
        raise ValueError("limit must be in [1, 100]")
    if offset < 0:
        raise ValueError("offset must be >= 0")

    now = datetime.now(UTC)
    filters = _status_filter(status, now)
    rows = await session.execute(
        select(Invitation)
        .where(*filters)
        .order_by(Invitation.created_at.desc(), Invitation.id.desc())
        .limit(limit)
        .offset(offset)
    )
    total = (
        await session.execute(select(func.count()).select_from(Invitation).where(*filters))
    ).scalar_one()
    return list(rows.scalars().unique().all()), int(total)


async def revoke_invitation(session: AsyncSession, invitation_id: int, admin: User) -> Invitation:
    """Set revoked_at. Used or already revoked invitations conflict.

    The row is locked so a concurrent registration consume cannot race the
    pending check.
    """
    invitation = (
        await session.execute(
            select(Invitation).where(Invitation.id == invitation_id).with_for_update(of=Invitation)
        )
    ).scalar_one_or_none()
    if invitation is None:
        raise InvitationNotFoundError(f"Invitation {invitation_id} not found")
    current = derive_status(invitation)
    if current in ("used", "revoked"):
        raise InvitationConflictError(f"Invitation {invitation_id} already {current}")
    invitation.revoked_at = datetime.now(UTC)
    await session.commit()
    await session.refresh(invitation)
    return invitation


async def validate_token(session: AsyncSession, raw: str) -> InvitationValidation:
    """Look up a raw token and report validity plus the bound email."""
    token = raw.strip()
    if not token:
        return InvitationValidation(valid=False, reason=_INVALID)
    invitation = (
        await session.execute(select(Invitation).where(Invitation.token_hash == hash_token(token)))
    ).scalar_one_or_none()
    if invitation is None:
        return InvitationValidation(valid=False, reason=_INVALID)
    status = derive_status(invitation)
    if status != "pending":
        return InvitationValidation(
            valid=False,
            reason=status,
            invitation=invitation,
            email=invitation.email,
            role=invitation.role,
            expires_at=invitation.expires_at,
        )
    return InvitationValidation(
        valid=True,
        invitation=invitation,
        email=invitation.email,
        role=invitation.role,
        expires_at=invitation.expires_at,
    )


async def consume_invitation(session: AsyncSession, raw: str, email: str) -> Invitation:
    """Lock and mark a token used without committing (§12 atomic registration).

    The caller creates the user and commits once, so a failed user insert rolls
    the used marker back and leaves the invitation unused.
    """
    token = raw.strip()
    if not token:
        raise InvitationInvalidError("invalid invitation token")
    invitation = (
        await session.execute(
            select(Invitation)
            .where(Invitation.token_hash == hash_token(token))
            .with_for_update(of=Invitation)
        )
    ).scalar_one_or_none()
    if invitation is None:
        raise InvitationInvalidError("invalid invitation token")
    status = derive_status(invitation)
    if status != "pending":
        raise InvitationStateError(status)
    bound = invitation.email
    if bound is not None and bound != normalize_email(email):
        raise InvitationEmailMismatchError("invitation email does not match")
    invitation.used_at = datetime.now(UTC)
    await session.flush()
    return invitation
