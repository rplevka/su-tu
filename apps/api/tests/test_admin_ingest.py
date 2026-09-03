"""POST /admin/ingest/run tests - §6.4, §13.1, §14, §16 (§17 pytest+httpx)."""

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
        json={"email": email, "password": password, "display_name": "IngestTester"},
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


async def _staging_count(db_session) -> int:
    result = await db_session.execute(text("SELECT count(*) FROM staging_pois"))
    return int(result.scalar() or 0)


async def test_ingest_requires_auth(client: AsyncClient):
    r = await client.post("/api/v1/admin/ingest/run", json={})
    assert r.status_code == 401, r.text
    assert r.json()["code"] == "UNAUTHORIZED"

    r = await client.post("/api/v1/admin/ingest/run")
    assert r.status_code == 401, r.text


async def test_ingest_forbidden_for_user(client: AsyncClient):
    token, _ = await _make_user_token(client)
    headers = {"Authorization": f"Bearer {token}"}
    r = await client.post("/api/v1/admin/ingest/run", headers=headers, json={})
    assert r.status_code == 403, r.text
    j = r.json()
    assert j["code"] == "FORBIDDEN"
    assert "type" in j
    assert "title" in j
    assert "detail" in j


async def test_ingest_dry_run_writes_nothing(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    before = await _staging_count(db_session)
    r = await client.post("/api/v1/admin/ingest/run", headers=headers, json={"dry_run": True})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "dry-run"
    assert j["inserted"] == 0
    assert j["skipped_exists"] == 0
    assert j["skipped_nearby"] == 0
    assert j["updated"] == 0
    assert j["stats"] == {"raw": 8, "filtered": 1, "deduped": 1, "kept": 6}
    assert j["confidence"]["high"] == 2
    assert j["confidence"]["medium"] == 2
    assert j["confidence"]["low"] == 2
    after = await _staging_count(db_session)
    assert after == before


async def test_ingest_dry_run_hyphen_alias(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    before = await _staging_count(db_session)
    r = await client.post("/api/v1/admin/ingest/run", headers=headers, json={"dry-run": True})
    assert r.status_code == 200, r.text
    assert r.json()["mode"] == "dry-run"
    after = await _staging_count(db_session)
    assert after == before


async def test_ingest_apply_and_idempotent(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    await _cleanup_fixture_rows(db_session)
    try:
        r = await client.post("/api/v1/admin/ingest/run", headers=headers, json={})
        assert r.status_code == 200, r.text
        first = r.json()
        assert first["mode"] == "apply"
        assert first["inserted"] == 6
        assert first["stats"]["kept"] == 6

        rows = (
            await db_session.execute(
                text(
                    "SELECT source_id, source_version, status, confidence "
                    "FROM staging_pois WHERE source_id = ANY(:ids)"
                ),
                {"ids": FIXTURE_IDS},
            )
        ).fetchall()
        assert len(rows) == 6
        for _sid, version, status, conf in rows:
            assert status == "pending"
            assert version
            assert conf in ("high", "medium", "low")

        r = await client.post("/api/v1/admin/ingest/run", headers=headers, json={})
        assert r.status_code == 200, r.text
        second = r.json()
        assert second["mode"] == "apply"
        assert second["inserted"] == 0
        assert second["skipped_exists"] == 6
    finally:
        await _cleanup_fixture_rows(db_session)


async def test_ingest_invalid_limit_source(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    for bad in ({"limit": 0}, {"limit": -5}, {"limit": 101}):
        r = await client.post("/api/v1/admin/ingest/run", headers=headers, json=bad)
        assert r.status_code == 422, r.text
        assert r.json()["code"] == "VALIDATION_ERROR"

    r = await client.post("/api/v1/admin/ingest/run", headers=headers, json={"source": "bogus"})
    assert r.status_code == 422, r.text
    assert r.json()["code"] == "VALIDATION_ERROR"

    r = await client.post(
        "/api/v1/admin/ingest/run",
        headers=headers,
        json={"fixture": "etl/fixtures/does-not-exist.json"},
    )
    assert r.status_code == 422, r.text
    assert r.json()["code"] == "VALIDATION_ERROR"
