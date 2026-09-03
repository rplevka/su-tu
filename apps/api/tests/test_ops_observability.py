"""Observability v1 tests - §16 (§17 pytest+httpx).

Covers GET /api/v1/metrics Prometheus text with staging counts matching
DB, plus alerts helper fail-open with mocked transport and missing env.
No real network calls.
"""

import json
import uuid

import httpx
import pytest
from httpx import AsyncClient
from sqlalchemy import text

pytestmark = pytest.mark.asyncio


async def _insert_staging(
    db_session,
    name: str,
    status: str = "pending",
    confidence: str = "high",
    lon: float = 14.5,
    lat: float = 50.0,
):
    wkt = f"SRID=4326;POINT({lon} {lat})"
    result = await db_session.execute(
        text(
            """
            INSERT INTO staging_pois
              (category_slug, name, geom, source, source_id, confidence, metadata, status)
            VALUES
              (:slug, :name, ST_GeogFromText(:wkt), 'osm', :sid, :conf,
               CAST(:meta AS jsonb), :status)
            RETURNING id
            """
        ),
        {
            "slug": "soutok",
            "name": name,
            "wkt": wkt,
            "sid": f"metrics-test:{uuid.uuid4().hex[:8]}",
            "conf": confidence,
            "meta": json.dumps({"river_a": "Vltava", "river_b": "Berounka"}),
            "status": status,
        },
    )
    sid = int(result.scalar() or 0)
    await db_session.commit()
    return sid


def _parse_metric(body: str, name: str) -> dict[tuple[str, ...], float]:
    out: dict[tuple[str, ...], float] = {}
    for line in body.splitlines():
        if line.startswith("#") or not line.strip():
            continue
        if not line.startswith(name + "{") and not line.startswith(name + " "):
            continue
        if "{" in line:
            head, _, value = line.partition("}")
            labels_part = head.split("{", 1)[1]
            value = value.strip()
            labels = tuple(sorted(labels_part.split(",")))
            out[labels] = float(value)
        else:
            _, _, value = line.partition(" ")
            out[()] = float(value.strip())
    return out


async def test_metrics_public_and_prometheus_format(client: AsyncClient, db_session):
    suffix = uuid.uuid4().hex[:6]
    await db_session.execute(text("DELETE FROM staging_pois"))
    await db_session.commit()
    s1 = await _insert_staging(db_session, f"Metrics A {suffix}", "pending", "high", 14.51, 50.01)
    s2 = await _insert_staging(db_session, f"Metrics B {suffix}", "pending", "high", 14.52, 50.02)
    s3 = await _insert_staging(db_session, f"Metrics C {suffix}", "approved", "low", 14.53, 50.03)
    try:
        db_counts = (
            await db_session.execute(
                text("SELECT status, confidence, count(*) FROM staging_pois GROUP BY 1, 2")
            )
        ).fetchall()
        expected = {(str(r[0]), str(r[1])): int(r[2]) for r in db_counts}
        visits_expected = int(
            (await db_session.execute(text("SELECT count(*) FROM visits"))).scalar() or 0
        )

        r = await client.get("/api/v1/metrics")
        assert r.status_code == 200, r.text
        ctype = r.headers.get("content-type", "")
        assert "text/plain" in ctype
        body = r.text
        assert "su_tu_uptime_seconds" in body
        assert "su_tu_up 1" in body
        assert "http_requests_total" in body
        assert "staging_pois_total" in body
        assert "visits_total" in body

        parsed = _parse_metric(body, "staging_pois_total")
        flat = {}
        for labels, value in parsed.items():
            status = ""
            conf = ""
            for part in labels:
                k, _, v = part.partition("=")
                v = v.strip().strip('"')
                if k.strip() == "status":
                    status = v
                if k.strip() == "confidence":
                    conf = v
            flat[(status, conf)] = int(value)
        for key, count in expected.items():
            assert flat.get(key, 0) == count
        assert f"visits_total {visits_expected}" in body
    finally:
        for sid in (s1, s2, s3):
            await db_session.execute(text("DELETE FROM staging_pois WHERE id=:i"), {"i": sid})
        await db_session.commit()


async def test_health_ok_with_db_up(client: AsyncClient):
    r = await client.get("/api/v1/health")
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "ok"
    assert r.json()["db"] == "up"


async def test_alerts_fail_open_missing_env():
    from app.core import alerts
    from app.core.config import settings

    old_token = settings.telegram_bot_token
    old_chat = settings.telegram_chat_id
    settings.telegram_bot_token = ""
    settings.telegram_chat_id = ""
    try:
        assert await alerts.send_telegram("hello") is False
        assert await alerts.send_telegram("") is False
    finally:
        settings.telegram_bot_token = old_token
        settings.telegram_chat_id = old_chat


async def test_alerts_send_with_mocked_transport():
    from app.core import alerts
    from app.core.config import settings

    old_token = settings.telegram_bot_token
    old_chat = settings.telegram_chat_id
    settings.telegram_bot_token = "dummy-token"
    settings.telegram_chat_id = "123"
    try:
        seen: dict = {}

        def ok_handler(request: httpx.Request) -> httpx.Response:
            seen["url"] = str(request.url)
            assert "dummy-token" in str(request.url)
            return httpx.Response(200, json={"ok": True})

        ok_client = httpx.AsyncClient(transport=httpx.MockTransport(ok_handler))
        async with ok_client:
            assert await alerts.send_telegram("hello", client=ok_client) is True
        assert "api.telegram.org" in seen.get("url", "")

        def fail_handler(request: httpx.Request) -> httpx.Response:
            return httpx.Response(500, json={"ok": False})

        fail_client = httpx.AsyncClient(transport=httpx.MockTransport(fail_handler))
        async with fail_client:
            assert await alerts.send_telegram("hello", client=fail_client) is False

        def boom_handler(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("down")

        boom_client = httpx.AsyncClient(transport=httpx.MockTransport(boom_handler))
        async with boom_client:
            assert await alerts.send_telegram("hello", client=boom_client) is False
    finally:
        settings.telegram_bot_token = old_token
        settings.telegram_chat_id = old_chat
