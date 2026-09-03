"""GET /admin/ingest/status tests - §6.4, §13.1, §14, §16 (§17 pytest+httpx)."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text

pytestmark = pytest.mark.asyncio

FIXTURE_IDS = [
    "dibavod:soutok:jihlava-oslava",
    "dibavod:soutok:svratka-svitava",
    "merged:pramen:u-buku",
    "osm:node:999002",
    "osm:node:999003",
    "osm:node:pramen-u-lipy",
]


def _unique_email(prefix="admin") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"


async def _register(client: AsyncClient, email: str, password: str = "password123"):
    return await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "display_name": "StatusTester"},
    )


async def _login(client: AsyncClient, email: str, password: str = "password123"):
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    data = r.json()
    return data.get("access_token") or data.get("access")


async def _make_admin(client: AsyncClient, db_session, email: str | None = None):
    if email is None:
        email = _unique_email()
    r = await _register(client, email)
    assert r.status_code == 201, r.text
    await db_session.execute(
        text("UPDATE users SET role='admin' WHERE email=:e"), {"e": email.lower()}
    )
    await db_session.commit()
    token = await _login(client, email)
    return token, email


async def _make_user_token(client: AsyncClient, email: str | None = None):
    if email is None:
        email = _unique_email(prefix="user")
    r = await _register(client, email)
    assert r.status_code == 201, r.text
    token = await _login(client, email)
    return token, email


async def _cleanup_fixture_rows(db_session):
    await db_session.execute(
        text("DELETE FROM staging_pois WHERE source_id = ANY(:ids)"),
        {"ids": FIXTURE_IDS},
    )
    await db_session.commit()


async def test_ingest_status_requires_auth(client: AsyncClient):
    r = await client.get("/api/v1/admin/ingest/status")
    assert r.status_code == 401, r.text
    assert r.json()["code"] == "UNAUTHORIZED"


async def test_ingest_status_forbidden_for_user(client: AsyncClient):
    token, _ = await _make_user_token(client)
    headers = {"Authorization": f"Bearer {token}"}
    r = await client.get("/api/v1/admin/ingest/status", headers=headers)
    assert r.status_code == 403, r.text
    j = r.json()
    assert j["code"] == "FORBIDDEN"
    assert "type" in j
    assert "title" in j
    assert "detail" in j


async def test_ingest_status_empty_returns_zeros(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    await db_session.execute(text("DELETE FROM staging_pois"))
    await db_session.commit()
    try:
        r = await client.get("/api/v1/admin/ingest/status", headers=headers)
        assert r.status_code == 200, r.text
        j = r.json()
        assert j["pending"] == 0
        assert j["approved"] == 0
        assert j["rejected"] == 0
        assert j["total"] == 0
        assert j["by_confidence"] == {"high": 0, "medium": 0, "low": 0}
        assert j["by_source"] == {}
        assert j["last_run"] is None
    finally:
        await db_session.execute(text("DELETE FROM staging_pois"))
        await db_session.commit()


async def test_ingest_status_after_apply_returns_six(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    await db_session.execute(text("DELETE FROM staging_pois"))
    await db_session.commit()
    try:
        r = await client.post("/api/v1/admin/ingest/run", headers=headers, json={})
        assert r.status_code == 200, r.text
        assert r.json()["inserted"] == 6

        before = (await db_session.execute(text("SELECT count(*) FROM staging_pois"))).scalar()

        r = await client.get("/api/v1/admin/ingest/status", headers=headers)
        assert r.status_code == 200, r.text
        j = r.json()
        assert j["pending"] == 6
        assert j["approved"] == 0
        assert j["rejected"] == 0
        assert j["total"] == 6
        assert j["by_confidence"]["high"] == 2
        assert j["by_confidence"]["medium"] == 2
        assert j["by_confidence"]["low"] == 2
        assert j["by_source"].get("merged") == 2
        assert j["by_source"].get("dibavod") == 1
        assert j["by_source"].get("osm") == 3
        assert j["last_run"] is not None
        assert j["last_run"]["mode"] == "apply"
        assert j["last_run"]["inserted"] == 6
        assert j["last_run"]["at"]

        after = (await db_session.execute(text("SELECT count(*) FROM staging_pois"))).scalar()
        assert after == before

        r = await client.get("/api/v1/admin/ingest/status?status=pending", headers=headers)
        assert r.status_code == 200, r.text
        fj = r.json()
        assert fj["pending"] == 6
        assert fj["total"] == 6
        assert fj["by_confidence"] == j["by_confidence"]

        r = await client.get("/api/v1/admin/ingest/status?status=approved", headers=headers)
        assert r.status_code == 200, r.text
        aj = r.json()
        assert aj["total"] == 0
        assert aj["pending"] == 0
        assert aj["by_confidence"] == {"high": 0, "medium": 0, "low": 0}
        assert aj["by_source"] == {}
    finally:
        await _cleanup_fixture_rows(db_session)
        await db_session.execute(text("DELETE FROM staging_pois"))
        await db_session.commit()


async def test_ingest_status_invalid_status(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    r = await client.get("/api/v1/admin/ingest/status?status=bogus", headers=headers)
    assert r.status_code == 422, r.text
    assert r.json()["code"] == "VALIDATION_ERROR"
