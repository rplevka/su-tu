"""Rate limit headers + 429 polish tests - §13.1, §8.5 (§17 pytest+httpx).

Covers POST /visits rate limiting without real Redis or network:
under limit returns 200, over limit returns 429 problem+json with
code RATE_LIMITED plus Retry-After and X-Request-ID headers.
Order check: idempotency stays before rate limit.
Fail-open check: Redis errors allow the request through.
"""

import datetime
import uuid
from unittest.mock import AsyncMock, patch

import pytest
from httpx import AsyncClient
from sqlalchemy import text

pytestmark = pytest.mark.asyncio


def _unique_email(prefix: str = "rl") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"


async def _register_and_login(client: AsyncClient, email: str | None = None):
    if email is None:
        email = _unique_email()
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": "RateTester"},
    )
    assert r.status_code == 201, r.text
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": "password123"})
    assert r.status_code == 200, r.text
    data = r.json()
    access = data.get("access_token") or data.get("access")
    assert access
    return access, email


async def _get_poi_ids(db_session):
    result = await db_session.execute(text("SELECT id, slug FROM pois ORDER BY id"))
    rows = result.all()
    return {slug: pid for pid, slug in rows}


def _now_iso():
    return datetime.datetime.now(datetime.UTC).isoformat()


def _visit_payload(poi_id: int) -> dict:
    return {
        "poi_id": poi_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }


async def test_rate_limit_under_limit_allows_visit(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    payload = _visit_payload(soutok_id)

    with patch(
        "app.modules.visits.router._check_rate_limit",
        new=AsyncMock(return_value=(False, 0)),
    ):
        r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["poi_id"] == soutok_id
    assert j["was_already_collected"] is False


async def test_rate_limit_over_limit_returns_429_problem_json(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    payload = _visit_payload(soutok_id)

    with patch(
        "app.modules.visits.router._check_rate_limit",
        new=AsyncMock(return_value=(True, 45)),
    ):
        r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 429, r.text
    j = r.json()
    assert j["code"] == "RATE_LIMITED"
    assert j["type"] == "https://su-tu.cz/errors/rate_limited"
    assert "title" in j and "detail" in j
    ctype = r.headers.get("content-type", "")
    assert "application/problem+json" in ctype
    assert r.headers.get("retry-after") == "45"
    assert r.headers.get("x-request-id")


async def test_rate_limit_idempotency_before_rate_limit(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(db_session)
    soutok_id = ids["soutok-labe-vltava"]
    payload = {
        "poi_id": soutok_id,
        "lat": 50.3489,
        "lon": 14.4745,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    with patch(
        "app.modules.visits.router._check_rate_limit",
        new=AsyncMock(return_value=(False, 0)),
    ):
        r1 = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r1.status_code == 200, r1.text
    first_id = r1.json()["id"]

    # Same user+poi retry with fresh uuid must stay idempotent 200, not 429.
    payload["client_uuid"] = str(uuid.uuid4())
    with patch(
        "app.modules.visits.router._check_rate_limit",
        new=AsyncMock(return_value=(True, 60)),
    ):
        r2 = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r2.status_code == 200, r2.text
    assert r2.json()["was_already_collected"] is True
    assert r2.json()["id"] == first_id


async def test_rate_limit_redis_failure_fail_open(client: AsyncClient, db_session):
    from app.modules.visits import router as visits_router

    # Real helper with broken Redis must fail open to (False, 0).
    with patch.object(
        visits_router.redis_client, "pipeline", side_effect=RuntimeError("redis down")
    ):
        limited, retry_after = await visits_router._check_rate_limit("1", "127.0.0.1")
        assert limited is False
        assert retry_after == 0

    # End to end: broken Redis still allows a valid visit (200, not 429).
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    payload = _visit_payload(soutok_id)
    with patch.object(
        visits_router.redis_client, "pipeline", side_effect=RuntimeError("redis down")
    ):
        r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 200, r.text
