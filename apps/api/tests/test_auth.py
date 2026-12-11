"""Auth phase 1 tests - register/login/refresh/logout + jti revocation (§12, §13.1, §17)."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text

from app.core.config import settings

pytestmark = pytest.mark.asyncio


def unique_email() -> str:
    return f"test_{uuid.uuid4().hex[:8]}@example.com"


async def register(
    client: AsyncClient,
    email: str,
    password: str = "password123",
    display_name: str = "Tester",
):
    return await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "display_name": display_name},
    )


async def login(client: AsyncClient, email: str, password: str = "password123"):
    return await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )


# Helper to extract tokens flexible (access_token vs access)
def extract_tokens(data: dict) -> tuple[str, str]:
    access = data.get("access_token") or data.get("access")
    refresh = data.get("refresh_token") or data.get("refresh")
    return access, refresh


async def test_register_success(client):
    email = unique_email()
    r = await register(client, email)
    assert r.status_code == 201, r.text
    j = r.json()
    assert j["email"] == email.lower()
    assert j["display_name"] == "Tester"
    assert "id" in j


async def test_register_duplicate_email(client):
    email = unique_email()
    r1 = await register(client, email)
    assert r1.status_code == 201, r1.text
    r2 = await register(client, email)
    assert r2.status_code == 409, r2.text
    j = r2.json()
    # RFC 7807 shape
    assert j["code"] == "EMAIL_TAKEN"
    assert "type" in j
    assert j["type"] == "https://su-tu.cz/errors/email_taken"
    assert "title" in j
    assert "detail" in j
    assert j["title"] == "Conflict"


async def test_register_duplicate_case_insensitive(client):
    email = unique_email()
    r1 = await register(client, email)
    assert r1.status_code == 201
    r2 = await register(client, email.upper())
    assert r2.status_code == 409
    assert r2.json()["code"] == "EMAIL_TAKEN"


async def test_register_invalid_email(client):
    r = await register(client, "not-an-email")
    assert r.status_code == 422, r.text
    j = r.json()
    assert j["code"] == "VALIDATION_ERROR"
    assert j["type"] == "https://su-tu.cz/errors/validation_error"


async def test_register_short_password(client):
    email = unique_email()
    r = await register(client, email, password="short")
    assert r.status_code == 422, r.text
    j = r.json()
    assert j["code"] == "VALIDATION_ERROR"


async def test_login_success(client):
    email = unique_email()
    await register(client, email)
    r = await login(client, email)
    assert r.status_code == 200, r.text
    data = r.json()
    access, refresh = extract_tokens(data)
    assert access and refresh
    assert data.get("token_type") == "bearer"
    # also check aliases per spec
    assert "access" in data and "refresh" in data


async def test_login_invalid_password(client):
    email = unique_email()
    await register(client, email, password="password123")
    r = await login(client, email, password="wrongpassword")
    assert r.status_code == 401, r.text
    j = r.json()
    assert j["code"] == "INVALID_CREDENTIALS"
    assert j["type"] == "https://su-tu.cz/errors/invalid_credentials"


async def test_login_unknown_email(client):
    r = await login(client, unique_email())
    assert r.status_code == 401
    assert r.json()["code"] == "INVALID_CREDENTIALS"


async def test_refresh_success_and_rotation(client):
    email = unique_email()
    await register(client, email)
    r = await login(client, email)
    data = r.json()
    _, refresh = extract_tokens(data)

    r2 = await client.post("/api/v1/auth/refresh", json={"refresh": refresh})
    assert r2.status_code == 200, r2.text
    data2 = r2.json()
    new_access, new_refresh = extract_tokens(data2)
    assert new_access and new_refresh
    assert new_refresh != refresh
    # old refresh must now be revoked - rotation
    r3 = await client.post("/api/v1/auth/refresh", json={"refresh": refresh})
    assert r3.status_code == 401, r3.text
    assert r3.json()["code"] == "INVALID_TOKEN"
    # new refresh should still work
    r4 = await client.post("/api/v1/auth/refresh", json={"refresh": new_refresh})
    assert r4.status_code == 200, r4.text


async def test_refresh_with_alias_field(client):
    email = unique_email()
    await register(client, email)
    r = await login(client, email)
    _, refresh = extract_tokens(r.json())
    # use refresh_token key
    r2 = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh})
    assert r2.status_code == 200


async def test_logout_revokes(client):
    email = unique_email()
    await register(client, email)
    r = await login(client, email)
    _, refresh = extract_tokens(r.json())

    # logout with refresh token in body
    r2 = await client.post("/api/v1/auth/logout", json={"refresh": refresh})
    assert r2.status_code == 200, r2.text

    # refresh after logout must fail (revoked jti per §12)
    r3 = await client.post("/api/v1/auth/refresh", json={"refresh": refresh})
    assert r3.status_code == 401, r3.text
    assert r3.json()["code"] == "INVALID_TOKEN"


async def test_logout_via_authorization_header(client):
    email = unique_email()
    await register(client, email)
    r = await login(client, email)
    _, refresh = extract_tokens(r.json())

    r2 = await client.post(
        "/api/v1/auth/logout", headers={"Authorization": f"Bearer {refresh}"}
    )
    assert r2.status_code == 200

    r3 = await client.post("/api/v1/auth/refresh", json={"refresh": refresh})
    assert r3.status_code == 401


async def test_full_flow_register_login_refresh_logout_refresh_fails(client):
    """Manual verification flow: register -> login -> refresh -> logout -> refresh fails."""
    email = unique_email()
    # register
    r = await register(client, email, display_name="Flow Tester")
    assert r.status_code == 201
    # login
    r = await login(client, email)
    assert r.status_code == 200
    data = r.json()
    access, refresh = extract_tokens(data)
    assert access and refresh
    # refresh
    r = await client.post("/api/v1/auth/refresh", json={"refresh": refresh})
    assert r.status_code == 200
    data2 = r.json()
    new_access, new_refresh = extract_tokens(data2)
    assert new_access and new_refresh
    # logout with new refresh (the latest)
    r = await client.post("/api/v1/auth/logout", json={"refresh": new_refresh})
    assert r.status_code == 200
    # refresh after logout must fail
    r = await client.post("/api/v1/auth/refresh", json={"refresh": new_refresh})
    assert r.status_code == 401
    assert r.json()["code"] == "INVALID_TOKEN"
    # also old refresh already revoked by rotation, should still 401
    r = await client.post("/api/v1/auth/refresh", json={"refresh": refresh})
    assert r.status_code == 401


async def test_me_requires_auth(client):
    r = await client.get("/api/v1/me")
    assert r.status_code == 401, r.text
    j = r.json()
    assert j["code"] == "UNAUTHORIZED"


async def test_me_success_and_patch(client):
    email = unique_email()
    await register(client, email, display_name="Original")
    r = await login(client, email)
    access, _ = extract_tokens(r.json())
    # GET /me
    r = await client.get("/api/v1/me", headers={"Authorization": f"Bearer {access}"})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["email"] == email.lower()
    assert j["display_name"] == "Original"
    # PATCH /me
    r = await client.patch(
        "/api/v1/me",
        headers={"Authorization": f"Bearer {access}"},
        json={"display_name": "Updated"},
    )
    assert r.status_code == 200, r.text
    assert r.json()["display_name"] == "Updated"
    # verify persisted
    r = await client.get("/api/v1/me", headers={"Authorization": f"Bearer {access}"})
    assert r.json()["display_name"] == "Updated"


async def test_me_invalid_token(client):
    r = await client.get("/api/v1/me", headers={"Authorization": "Bearer invalidtoken"})
    assert r.status_code == 401
    assert r.json()["code"] == "UNAUTHORIZED"


async def test_refresh_invalid_token(client):
    r = await client.post("/api/v1/auth/refresh", json={"refresh": "invalidtoken"})
    assert r.status_code == 401
    assert r.json()["code"] == "INVALID_TOKEN"


async def test_password_hashed_with_argon2(client, db_session):
    """Verify password is stored as Argon2 hash, not plaintext."""
    email = unique_email()
    pwd = "supersecret123"
    await register(client, email, password=pwd)
    # query DB directly
    result = await db_session.execute(
        text("SELECT password_hash FROM users WHERE email=:e"),
        {"e": email.lower()},
    )
    row = result.fetchone()
    assert row is not None
    phash = row[0]
    assert phash != pwd
    assert phash.startswith("$argon2")


async def test_existing_health_still_passes(client):
    r = await client.get("/api/v1/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


async def test_categories_still_seeded(db_session):
    # Ensure migration seed unchanged: 2 categories, 5 pois
    result = await db_session.execute(text("SELECT count(*) FROM categories"))
    assert result.scalar() == 2
    result = await db_session.execute(text("SELECT count(*) FROM pois"))
    assert result.scalar() == 5


# ---------------------------------------------------------------------------
# Registration mode and public auth config (§12 invite-only registration)
# ---------------------------------------------------------------------------
async def test_auth_config_reports_open_mode(client, monkeypatch):
    monkeypatch.setattr(settings, "registration_mode", "open")
    r = await client.get("/api/v1/auth/config")
    assert r.status_code == 200, r.text
    assert r.json() == {"registration_mode": "open"}


async def test_auth_config_reports_invite_mode(client, monkeypatch):
    monkeypatch.setattr(settings, "registration_mode", "invite")
    r = await client.get("/api/v1/auth/config")
    assert r.status_code == 200, r.text
    assert r.json() == {"registration_mode": "invite"}


async def test_auth_config_needs_no_token(client):
    r = await client.get("/api/v1/auth/config")
    assert r.status_code == 200, r.text
    assert set(r.json()) == {"registration_mode"}


async def test_register_invite_mode_without_token_fails(client, monkeypatch, db_session):
    monkeypatch.setattr(settings, "registration_mode", "invite")
    email = unique_email()
    r = await register(client, email)
    assert r.status_code == 403, r.text
    body = r.json()
    assert body["code"] == "INVITE_REQUIRED"
    assert body["type"] == "https://su-tu.cz/errors/invite_required"
    exists = (
        await db_session.execute(
            text("SELECT 1 FROM users WHERE email=:e"), {"e": email.lower()}
        )
    ).scalar()
    assert exists is None


async def test_register_open_mode_without_token_succeeds(client, monkeypatch):
    monkeypatch.setattr(settings, "registration_mode", "open")
    email = unique_email()
    r = await register(client, email)
    assert r.status_code == 201, r.text
    assert r.json()["role"] == "user"
