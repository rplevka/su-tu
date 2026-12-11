"""Invitation schema and registration settings - migration 007 (§14 DDL, §12 auth)."""

import uuid
from datetime import timedelta

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.modules.invitations.models import Invitation


async def test_invitations_table_exists(db_session):
    value = (await db_session.execute(text("select to_regclass('public.invitations')"))).scalar()
    assert value == "invitations"


def test_registration_settings_defaults():
    from app.core.config import Settings

    settings = Settings()
    assert settings.registration_mode == "open"
    assert settings.public_web_url == "http://localhost:15173"


async def test_invitation_token_hash_is_unique(db_session):
    token_hash = uuid.uuid4().hex
    db_session.add(Invitation(token_hash=token_hash))
    await db_session.commit()

    db_session.add(Invitation(token_hash=token_hash))
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()


async def test_invitation_role_check_rejects_unknown_role(db_session):
    db_session.add(Invitation(token_hash=uuid.uuid4().hex, role="superuser"))
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()


async def test_invitation_defaults(db_session):
    invitation = Invitation(token_hash=uuid.uuid4().hex)
    db_session.add(invitation)
    await db_session.commit()
    await db_session.refresh(invitation)

    assert invitation.role == "user"
    assert invitation.created_at is not None
    # 7 day default expiry; allow clock skew between Python and Postgres now()
    delta = invitation.expires_at - invitation.created_at
    assert timedelta(days=6, hours=23) <= delta <= timedelta(days=7, minutes=1)
    assert invitation.used_at is None
    assert invitation.revoked_at is None

    await db_session.delete(invitation)
    await db_session.commit()
