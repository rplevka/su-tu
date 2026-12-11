"""Invitation schema, admin API and bootstrap CLI - §14 DDL, §12 auth, §13.1."""

import asyncio
import secrets
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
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


# ---------------------------------------------------------------------------
# Task 1 follow-up: blank and whitespace emails normalize to None
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("blank", ["", "   ", "\t\n"])
def test_invitation_blank_email_normalizes_to_none(blank):
    invitation = Invitation(token_hash=uuid.uuid4().hex, email=blank)
    assert invitation.email is None


def test_invitation_email_strips_then_lowercases():
    invitation = Invitation(token_hash=uuid.uuid4().hex, email="  Anna@Example.COM ")
    assert invitation.email == "anna@example.com"


# ---------------------------------------------------------------------------
# Admin API helpers
# ---------------------------------------------------------------------------
def _unique_email(prefix: str = "invite") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"


async def _register(client: AsyncClient, email: str, password: str = "password123"):
    return await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "display_name": "InviteTester"},
    )


async def _login(client: AsyncClient, email: str, password: str = "password123") -> str:
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    data = r.json()
    return str(data.get("access_token") or data.get("access"))


async def _make_admin(client: AsyncClient, db_session) -> str:
    email = _unique_email("admin")
    r = await _register(client, email)
    assert r.status_code == 201, r.text
    await db_session.execute(
        text("UPDATE users SET role='admin' WHERE email=:e"), {"e": email.lower()}
    )
    await db_session.commit()
    return await _login(client, email)


async def _make_user_token(client: AsyncClient) -> str:
    email = _unique_email("user")
    r = await _register(client, email)
    assert r.status_code == 201, r.text
    return await _login(client, email)


async def _cleanup_invitations(db_session, ids: list[int]) -> None:
    for invitation_id in ids:
        await db_session.execute(text("DELETE FROM invitations WHERE id=:i"), {"i": invitation_id})
    await db_session.commit()


async def _insert_user(db_session, email: str) -> int:
    result = await db_session.execute(
        text(
            """
            INSERT INTO users (email, display_name, password_hash)
            VALUES (:e, 'Invite Fixture', 'x')
            RETURNING id
            """
        ),
        {"e": email},
    )
    user_id = int(result.scalar() or 0)
    await db_session.commit()
    return user_id


async def _delete_user(db_session, user_id: int) -> None:
    await db_session.execute(text("DELETE FROM users WHERE id=:i"), {"i": user_id})
    await db_session.commit()


async def _delete_user_by_email(db_session, email: str) -> None:
    await db_session.execute(text("DELETE FROM users WHERE email=:e"), {"e": email.lower()})
    await db_session.commit()


async def _register_with_invite(
    client: AsyncClient,
    email: str,
    raw: str,
    password: str = "password123",
):
    return await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": password,
            "display_name": "Invited",
            "invite_token": raw,
        },
    )


async def _insert_invitation(
    db_session,
    *,
    raw: str | None = None,
    email: str | None = None,
    role: str = "user",
    expires_at: datetime | None = None,
    used_at: datetime | None = None,
    revoked_at: datetime | None = None,
) -> int:
    from app.modules.invitations.service import hash_token

    token_hash = hash_token(raw) if raw is not None else uuid.uuid4().hex
    result = await db_session.execute(
        text(
            """
            INSERT INTO invitations
              (token_hash, role, email, expires_at, used_at, revoked_at)
            VALUES
              (:hash, :role, :email, :expires_at, :used_at, :revoked_at)
            RETURNING id
            """
        ),
        {
            "hash": token_hash,
            "role": role,
            "email": email,
            "expires_at": expires_at or datetime.now(UTC) + timedelta(days=7),
            "used_at": used_at,
            "revoked_at": revoked_at,
        },
    )
    invitation_id = int(result.scalar() or 0)
    await db_session.commit()
    return invitation_id


def _raw_from_url(url: str) -> str:
    assert url.startswith("http://localhost:15173/register#invite="), url
    return url.split("#invite=", 1)[1]


# ---------------------------------------------------------------------------
# Token hashing (§ token handling)
# ---------------------------------------------------------------------------
def test_hash_token_is_sha256_hex():
    from app.modules.invitations.service import hash_token

    assert hash_token("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"


# ---------------------------------------------------------------------------
# POST /admin/invitations
# ---------------------------------------------------------------------------
async def test_admin_create_user_invitation(client: AsyncClient, db_session):
    token = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    email = _unique_email("anna").upper()
    invitation_id = None
    try:
        r = await client.post(
            "/api/v1/admin/invitations",
            headers=headers,
            json={"role": "user", "email": f"  {email} ", "note": "Anna"},
        )
        assert r.status_code == 201, r.text
        body = r.json()
        invitation_id = body["id"]
        assert body["role"] == "user"
        assert body["email"] == email.lower()
        assert body["created_at"]
        assert body["expires_at"]
        raw = _raw_from_url(body["url"])
        assert raw not in r.text.replace(body["url"], "")

        from app.modules.invitations.service import hash_token

        stored = await db_session.execute(
            text("SELECT token_hash, note FROM invitations WHERE id=:i"), {"i": invitation_id}
        )
        row = stored.fetchone()
        assert row is not None
        assert row[0] == hash_token(raw)
        assert raw != row[0]
        assert row[1] == "Anna"
    finally:
        if invitation_id is not None:
            await _cleanup_invitations(db_session, [invitation_id])


async def test_admin_create_admin_invitation_with_default_expiry(client: AsyncClient, db_session):
    token = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    invitation_id = None
    try:
        r = await client.post("/api/v1/admin/invitations", headers=headers, json={"role": "admin"})
        assert r.status_code == 201, r.text
        body = r.json()
        invitation_id = body["id"]
        assert body["role"] == "admin"
        assert body["email"] is None
        expires_at = datetime.fromisoformat(body["expires_at"])
        created_at = datetime.fromisoformat(body["created_at"])
        delta = expires_at - created_at
        assert timedelta(days=6, hours=23) <= delta <= timedelta(days=7, minutes=1)
    finally:
        if invitation_id is not None:
            await _cleanup_invitations(db_session, [invitation_id])


async def test_admin_create_blank_email_becomes_null(client: AsyncClient, db_session):
    token = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    invitation_id = None
    try:
        r = await client.post("/api/v1/admin/invitations", headers=headers, json={"email": "   "})
        assert r.status_code == 201, r.text
        invitation_id = r.json()["id"]
        assert r.json()["email"] is None
    finally:
        if invitation_id is not None:
            await _cleanup_invitations(db_session, [invitation_id])


@pytest.mark.parametrize(
    "payload",
    [
        {"role": "superuser"},
        {"expires_in_days": 0},
        {"expires_in_days": 91},
        {"expires_in_days": 100000},
        {"note": "x" * 501},
        {"email": "not-an-email"},
    ],
)
async def test_admin_create_invitation_validation(client: AsyncClient, db_session, payload):
    token = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    r = await client.post("/api/v1/admin/invitations", headers=headers, json=payload)
    assert r.status_code == 422, r.text
    assert r.json()["code"] == "VALIDATION_ERROR"


# ---------------------------------------------------------------------------
# GET /admin/invitations
# ---------------------------------------------------------------------------
async def test_admin_list_invitations_hides_tokens(client: AsyncClient, db_session):
    token = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    created_id = None
    pending_id = await _insert_invitation(db_session, email="pending@example.com")
    used_id = await _insert_invitation(
        db_session, used_at=datetime.now(UTC), email="used@example.com"
    )
    revoked_id = await _insert_invitation(db_session, revoked_at=datetime.now(UTC))
    expired_id = await _insert_invitation(
        db_session, expires_at=datetime.now(UTC) - timedelta(days=1)
    )
    try:
        r = await client.post(
            "/api/v1/admin/invitations",
            headers=headers,
            json={"email": "listed@example.com"},
        )
        assert r.status_code == 201, r.text
        created_id = r.json()["id"]
        raw = _raw_from_url(r.json()["url"])

        r = await client.get("/api/v1/admin/invitations?status=all&limit=100", headers=headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["total"] >= 5
        assert body["limit"] == 100
        assert body["offset"] == 0
        assert raw not in r.text
        from app.modules.invitations.service import hash_token

        assert hash_token(raw) not in r.text
        items = {item["id"]: item for item in body["items"]}
        assert items[created_id]["status"] == "pending"
        assert items[used_id]["status"] == "used"
        assert items[revoked_id]["status"] == "revoked"
        assert items[expired_id]["status"] == "expired"
        assert items[created_id]["created_by"] is not None
        assert "token" not in items[created_id]
        assert "token_hash" not in items[created_id]

        for status, expected in (
            ("pending", pending_id),
            ("used", used_id),
            ("revoked", revoked_id),
            ("expired", expired_id),
        ):
            r = await client.get(
                f"/api/v1/admin/invitations?status={status}&limit=100", headers=headers
            )
            assert r.status_code == 200, r.text
            ids = {item["id"] for item in r.json()["items"]}
            assert expected in ids
            assert all(item["status"] == status for item in r.json()["items"])

        r = await client.get("/api/v1/admin/invitations?limit=1&offset=0", headers=headers)
        assert r.status_code == 200
        assert len(r.json()["items"]) == 1

        r = await client.get("/api/v1/admin/invitations?limit=101", headers=headers)
        assert r.status_code == 422
        r = await client.get("/api/v1/admin/invitations?status=bogus", headers=headers)
        assert r.status_code == 422
    finally:
        ids = [pending_id, used_id, revoked_id, expired_id]
        if created_id is not None:
            ids.append(created_id)
        await _cleanup_invitations(db_session, ids)


# ---------------------------------------------------------------------------
# POST /admin/invitations/{id}/revoke
# ---------------------------------------------------------------------------
async def test_admin_revoke_invitation(client: AsyncClient, db_session):
    token = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    invitation_id = await _insert_invitation(db_session)
    try:
        r = await client.post(f"/api/v1/admin/invitations/{invitation_id}/revoke", headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["invitation"]["status"] == "revoked"
        assert r.json()["invitation"]["revoked_at"] is not None

        r = await client.post(f"/api/v1/admin/invitations/{invitation_id}/revoke", headers=headers)
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "CONFLICT"

        r = await client.post("/api/v1/admin/invitations/999999/revoke", headers=headers)
        assert r.status_code == 404, r.text
        assert r.json()["code"] == "NOT_FOUND"
    finally:
        await _cleanup_invitations(db_session, [invitation_id])


async def test_admin_revoke_used_invitation_conflicts(client: AsyncClient, db_session):
    token = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    invitation_id = await _insert_invitation(db_session, used_at=datetime.now(UTC))
    try:
        r = await client.post(f"/api/v1/admin/invitations/{invitation_id}/revoke", headers=headers)
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "CONFLICT"
    finally:
        await _cleanup_invitations(db_session, [invitation_id])


# ---------------------------------------------------------------------------
# Auth guards (§13.1 admin role=admin)
# ---------------------------------------------------------------------------
async def test_invitation_admin_routes_require_auth(client: AsyncClient):
    r = await client.get("/api/v1/admin/invitations")
    assert r.status_code == 401, r.text
    assert r.json()["code"] == "UNAUTHORIZED"

    r = await client.post("/api/v1/admin/invitations", json={})
    assert r.status_code == 401

    r = await client.post("/api/v1/admin/invitations/1/revoke")
    assert r.status_code == 401


async def test_invitation_admin_routes_forbid_normal_user(client: AsyncClient):
    user_token = await _make_user_token(client)
    headers = {"Authorization": f"Bearer {user_token}"}

    r = await client.get("/api/v1/admin/invitations", headers=headers)
    assert r.status_code == 403, r.text
    assert r.json()["code"] == "FORBIDDEN"

    r = await client.post("/api/v1/admin/invitations", headers=headers, json={})
    assert r.status_code == 403

    r = await client.post("/api/v1/admin/invitations/1/revoke", headers=headers)
    assert r.status_code == 403


# ---------------------------------------------------------------------------
# Token validation and atomic consumption (§12 service interface)
# ---------------------------------------------------------------------------
async def test_validate_token_states(db_session):
    from app.modules.invitations import service

    raw = secrets.token_urlsafe(32)
    used_raw = secrets.token_urlsafe(32)
    revoked_raw = secrets.token_urlsafe(32)
    expired_raw = secrets.token_urlsafe(32)
    pending_id = await _insert_invitation(db_session, raw=raw, email="bound@example.com")
    used_id = await _insert_invitation(
        db_session,
        raw=used_raw,
        used_at=datetime.now(UTC),
    )
    revoked_id = await _insert_invitation(
        db_session,
        raw=revoked_raw,
        revoked_at=datetime.now(UTC),
    )
    expired_id = await _insert_invitation(
        db_session,
        raw=expired_raw,
        expires_at=datetime.now(UTC) - timedelta(minutes=1),
    )
    try:
        result = await service.validate_token(db_session, raw)
        assert result.valid is True
        assert result.reason is None
        assert result.email == "bound@example.com"
        assert result.expires_at is not None

        result = await service.validate_token(db_session, "not-a-real-token")
        assert result.valid is False
        assert result.reason == "invalid"

        for invalid_raw, reason in (
            (used_raw, "used"),
            (revoked_raw, "revoked"),
            (expired_raw, "expired"),
        ):
            result = await service.validate_token(db_session, invalid_raw)
            assert result.valid is False
            assert result.reason == reason
    finally:
        await _cleanup_invitations(db_session, [pending_id, used_id, revoked_id, expired_id])


async def test_consume_invitation_marks_used_and_enforces_email(db_session):
    from app.modules.invitations import service

    raw = secrets.token_urlsafe(32)
    invitation_id = await _insert_invitation(db_session, raw=raw, email="bound@example.com")
    try:
        with pytest.raises(service.InvitationEmailMismatchError):
            await service.consume_invitation(db_session, raw, "other@example.com")

        invitation = await db_session.get(Invitation, invitation_id)
        assert invitation is not None
        assert invitation.used_at is None

        consumed = await service.consume_invitation(db_session, raw, "BOUND@example.com")
        assert consumed.used_at is not None

        with pytest.raises(service.InvitationStateError) as exc:
            await service.consume_invitation(db_session, raw, "bound@example.com")
        assert exc.value.reason == "used"
    finally:
        await db_session.rollback()
        await _cleanup_invitations(db_session, [invitation_id])


async def test_consume_invitation_rejects_expired_and_unknown(db_session):
    from app.modules.invitations import service

    expired_raw = secrets.token_urlsafe(32)
    invitation_id = await _insert_invitation(
        db_session,
        raw=expired_raw,
        expires_at=datetime.now(UTC) - timedelta(minutes=1),
    )
    try:
        with pytest.raises(service.InvitationStateError) as exc:
            await service.consume_invitation(db_session, expired_raw, "a@example.com")
        assert exc.value.reason == "expired"

        with pytest.raises(service.InvitationInvalidError):
            await service.consume_invitation(db_session, "not-a-real-token", "a@example.com")
    finally:
        await db_session.rollback()
        await _cleanup_invitations(db_session, [invitation_id])


async def test_create_invitation_rejects_excessive_expiry_direct(db_session):
    from app.modules.auth.models import User
    from app.modules.invitations import service

    email = _unique_email("expiry")
    user_id = await _insert_user(db_session, email)
    try:
        admin = await db_session.get(User, user_id)
        assert admin is not None
        with pytest.raises(ValueError):
            await service.create_invitation(db_session, admin=admin, expires_in_days=100000)
    finally:
        await db_session.rollback()
        await _delete_user(db_session, user_id)


# ---------------------------------------------------------------------------
# Bootstrap CLI (§ deploy order)
# ---------------------------------------------------------------------------
async def test_promote_admin_cli(db_session, capsys):
    from app.core.promote_admin import promote

    email = _unique_email("promote")
    user_id = await _insert_user(db_session, email)
    try:
        assert await promote(f"  {email.upper()} ") is True
        role = (
            await db_session.execute(text("SELECT role FROM users WHERE id=:i"), {"i": user_id})
        ).scalar()
        assert role == "admin"
        assert f"promoted {email}" in capsys.readouterr().out

        assert await promote("missing@example.com") is False
        assert "user not found" in capsys.readouterr().out
    finally:
        await _delete_user(db_session, user_id)


async def test_promote_admin_main_accepts_email_flag(db_session, capsys):
    from app.core.promote_admin import main

    email = _unique_email("cli")
    user_id = await _insert_user(db_session, email)
    try:
        # main() calls asyncio.run, so run it outside the test event loop.
        code = await asyncio.to_thread(main, ["--email", email.upper()])
        assert code == 0
        assert f"promoted {email}" in capsys.readouterr().out
        role = (
            await db_session.execute(text("SELECT role FROM users WHERE id=:i"), {"i": user_id})
        ).scalar()
        assert role == "admin"
    finally:
        await _delete_user(db_session, user_id)


@pytest.mark.parametrize("argv", [["--email", "not-an-email"], []])
def test_promote_admin_main_rejects_bad_input(argv):
    from app.core.promote_admin import main

    with pytest.raises(SystemExit) as exc:
        main(argv)
    assert exc.value.code == 2


# ---------------------------------------------------------------------------
# Public invitation validation (§12 public invite validation)
# ---------------------------------------------------------------------------
async def test_validate_invitation_endpoint_reports_valid_without_role(client, db_session):
    raw = secrets.token_urlsafe(32)
    invitation_id = await _insert_invitation(
        db_session, raw=raw, email="bound@example.com", role="admin"
    )
    try:
        r = await client.post("/api/v1/auth/invitations/validate", json={"token": raw})
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["valid"] is True
        assert body.get("reason") is None
        assert body["email"] == "bound@example.com"
        assert body["expires_at"] is not None
        assert "role" not in body
        assert "admin" not in r.text
        assert raw not in r.text
    finally:
        await _cleanup_invitations(db_session, [invitation_id])


async def test_validate_invitation_endpoint_hides_role_for_invalid_states(client, db_session):
    used_raw = secrets.token_urlsafe(32)
    expired_raw = secrets.token_urlsafe(32)
    revoked_raw = secrets.token_urlsafe(32)
    used_id = await _insert_invitation(
        db_session, raw=used_raw, role="admin", used_at=datetime.now(UTC)
    )
    expired_id = await _insert_invitation(
        db_session,
        raw=expired_raw,
        role="admin",
        expires_at=datetime.now(UTC) - timedelta(minutes=1),
    )
    revoked_id = await _insert_invitation(
        db_session, raw=revoked_raw, role="admin", revoked_at=datetime.now(UTC)
    )
    try:
        for raw, reason in (
            (used_raw, "used"),
            (expired_raw, "expired"),
            (revoked_raw, "revoked"),
            ("not-a-real-token", "invalid"),
        ):
            r = await client.post("/api/v1/auth/invitations/validate", json={"token": raw})
            assert r.status_code == 200, r.text
            body = r.json()
            assert body["valid"] is False
            assert body["reason"] == reason
            assert "role" not in body
            assert raw not in r.text
    finally:
        await _cleanup_invitations(db_session, [used_id, expired_id, revoked_id])


async def test_validate_invitation_endpoint_blank_token_is_invalid(client):
    r = await client.post("/api/v1/auth/invitations/validate", json={"token": "   "})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["valid"] is False
    assert body["reason"] == "invalid"


# ---------------------------------------------------------------------------
# Registration consumes invitations atomically (§12 register rules)
# ---------------------------------------------------------------------------
async def test_register_with_user_invitation_creates_user(client, db_session):
    raw = secrets.token_urlsafe(32)
    invitation_id = await _insert_invitation(db_session, raw=raw)
    email = _unique_email("invited")
    try:
        r = await _register_with_invite(client, email, raw)
        assert r.status_code == 201, r.text
        assert r.json()["role"] == "user"
        assert raw not in r.text

        row = (
            await db_session.execute(
                text("SELECT used_at, used_by_user_id FROM invitations WHERE id=:i"),
                {"i": invitation_id},
            )
        ).fetchone()
        assert row is not None
        assert row[0] is not None
        user_id = (
            await db_session.execute(
                text("SELECT id FROM users WHERE email=:e"), {"e": email.lower()}
            )
        ).scalar_one()
        assert row[1] == user_id
    finally:
        await _delete_user_by_email(db_session, email)
        await _cleanup_invitations(db_session, [invitation_id])


async def test_register_with_admin_invitation_creates_admin(client, db_session):
    raw = secrets.token_urlsafe(32)
    invitation_id = await _insert_invitation(db_session, raw=raw, role="admin")
    email = _unique_email("invitedadmin")
    try:
        r = await _register_with_invite(client, email, raw)
        assert r.status_code == 201, r.text
        assert r.json()["role"] == "admin"
    finally:
        await _delete_user_by_email(db_session, email)
        await _cleanup_invitations(db_session, [invitation_id])


async def test_register_invite_mode_with_valid_token_succeeds(client, db_session, monkeypatch):
    from app.core.config import settings

    monkeypatch.setattr(settings, "registration_mode", "invite")
    raw = secrets.token_urlsafe(32)
    invitation_id = await _insert_invitation(db_session, raw=raw)
    email = _unique_email("invitemode")
    try:
        r = await _register_with_invite(client, email, raw)
        assert r.status_code == 201, r.text
        assert r.json()["role"] == "user"
    finally:
        await _delete_user_by_email(db_session, email)
        await _cleanup_invitations(db_session, [invitation_id])


async def test_register_with_email_bound_invitation_rejects_other_email(client, db_session):
    raw = secrets.token_urlsafe(32)
    invitation_id = await _insert_invitation(
        db_session, raw=raw, email="bound@example.com"
    )
    email = _unique_email("wrongemail")
    try:
        r = await _register_with_invite(client, email, raw)
        assert r.status_code == 403, r.text
        body = r.json()
        assert body["code"] == "INVITATION_EMAIL_MISMATCH"
        exists = (
            await db_session.execute(
                text("SELECT 1 FROM users WHERE email=:e"), {"e": email.lower()}
            )
        ).scalar()
        assert exists is None
        status = (
            await db_session.execute(
                text("SELECT used_at FROM invitations WHERE id=:i"), {"i": invitation_id}
            )
        ).scalar()
        assert status is None
    finally:
        await _delete_user_by_email(db_session, email)
        await _cleanup_invitations(db_session, [invitation_id])


async def test_register_with_email_bound_invitation_accepts_matching_email(
    client, db_session
):
    raw = secrets.token_urlsafe(32)
    email = _unique_email("boundmatch")
    invitation_id = await _insert_invitation(db_session, raw=raw, email=email)
    try:
        r = await _register_with_invite(client, email.upper(), raw)
        assert r.status_code == 201, r.text
        assert r.json()["email"] == email.lower()
    finally:
        await _delete_user_by_email(db_session, email)
        await _cleanup_invitations(db_session, [invitation_id])


async def test_register_rejects_invalid_invitation(client, db_session):
    email = _unique_email("invalidtoken")
    try:
        r = await _register_with_invite(client, email, "not-a-real-token")
        assert r.status_code == 403, r.text
        assert r.json()["code"] == "INVALID_INVITATION"
        exists = (
            await db_session.execute(
                text("SELECT 1 FROM users WHERE email=:e"), {"e": email.lower()}
            )
        ).scalar()
        assert exists is None
    finally:
        await _delete_user_by_email(db_session, email)


@pytest.mark.parametrize(
    ("state", "code"),
    [
        ("used", "INVITATION_USED"),
        ("revoked", "INVITATION_REVOKED"),
        ("expired", "INVITATION_EXPIRED"),
    ],
)
async def test_register_rejects_unusable_invitation(client, db_session, state, code):
    raw = secrets.token_urlsafe(32)
    now = datetime.now(UTC)
    invitation_id = await _insert_invitation(
        db_session,
        raw=raw,
        used_at=now if state == "used" else None,
        revoked_at=now if state == "revoked" else None,
        expires_at=now - timedelta(minutes=1) if state == "expired" else None,
    )
    email = _unique_email(f"state{state}")
    try:
        r = await _register_with_invite(client, email, raw)
        assert r.status_code == 410, r.text
        assert r.json()["code"] == code
        exists = (
            await db_session.execute(
                text("SELECT 1 FROM users WHERE email=:e"), {"e": email.lower()}
            )
        ).scalar()
        assert exists is None
    finally:
        await _delete_user_by_email(db_session, email)
        await _cleanup_invitations(db_session, [invitation_id])


async def test_register_duplicate_email_leaves_invitation_pending(client, db_session):
    raw = secrets.token_urlsafe(32)
    email = _unique_email("dupeinvite")
    existing_user_id = await _insert_user(db_session, email)
    invitation_id = await _insert_invitation(db_session, raw=raw)
    try:
        r = await _register_with_invite(client, email, raw)
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "EMAIL_TAKEN"
        row = (
            await db_session.execute(
                text("SELECT used_at, used_by_user_id FROM invitations WHERE id=:i"),
                {"i": invitation_id},
            )
        ).fetchone()
        assert row is not None
        assert row[0] is None
        assert row[1] is None
    finally:
        await _delete_user(db_session, existing_user_id)
        await _cleanup_invitations(db_session, [invitation_id])


async def test_invitation_cannot_register_twice(client, db_session):
    raw = secrets.token_urlsafe(32)
    invitation_id = await _insert_invitation(db_session, raw=raw)
    first_email = _unique_email("firstuse")
    second_email = _unique_email("seconduse")
    try:
        r = await _register_with_invite(client, first_email, raw)
        assert r.status_code == 201, r.text

        r = await _register_with_invite(client, second_email, raw)
        assert r.status_code == 410, r.text
        assert r.json()["code"] == "INVITATION_USED"
        exists = (
            await db_session.execute(
                text("SELECT 1 FROM users WHERE email=:e"), {"e": second_email.lower()}
            )
        ).scalar()
        assert exists is None
    finally:
        await _delete_user_by_email(db_session, first_email)
        await _delete_user_by_email(db_session, second_email)
        await _cleanup_invitations(db_session, [invitation_id])

