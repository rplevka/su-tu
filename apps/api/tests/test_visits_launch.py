"""Launch-volume visit write tests - §1, §5.2, §11.1, §13.1, §13.2, §14.

Proves POST /visits holds at launch volume (400 soutok + 1200 pramen
plus the 5 seeds = 1605). Reuses the checked-in deterministic generator
in etl.launch_volume with no network calls, loads via the idempotent
published path keyed on (source, source_id), preserves the 5 seeds,
and covers validation plus idempotency plus stats at volume plus a
timed write p95 under 300ms on local Postgres.
"""

import datetime
import math
import time
import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from etl.launch_volume import (
    PRAMEN_COUNT,
    SOUTOK_COUNT,
    cleanup_launch_volume,
    load_launch_volume,
)

pytestmark = pytest.mark.asyncio


async def clear_cache() -> None:
    try:
        from app.core.redis import redis_client

        await redis_client.flushdb()
    except Exception:
        pass
    try:
        from app.modules.pois.router import _memory_cache_clear

        _memory_cache_clear()
    except Exception:
        pass


async def _counts(db_session: AsyncSession) -> tuple[int, int, int]:
    total = int((await db_session.execute(text("SELECT count(*) FROM pois"))).scalar() or 0)
    rows = (
        await db_session.execute(
            text(
                "SELECT c.slug, count(*) FROM pois p "
                "JOIN categories c ON c.id=p.category_id GROUP BY 1"
            )
        )
    ).fetchall()
    m: dict[str, int] = {str(r[0]): int(r[1]) for r in rows}
    return total, m.get("soutok", 0), m.get("pramen", 0)


async def _cleanup_launch_visits(db_session: AsyncSession) -> None:
    await db_session.execute(
        text(
            "DELETE FROM visits WHERE poi_id IN "
            "(SELECT id FROM pois WHERE source_id LIKE 'launch:%')"
        )
    )
    await db_session.commit()


async def _cleanup_user_visits(db_session: AsyncSession, email: str) -> None:
    row = (
        await db_session.execute(text("SELECT id FROM users WHERE email=:e"), {"e": email})
    ).fetchone()
    if row is not None:
        await db_session.execute(
            text("DELETE FROM visits WHERE user_id=:u"), {"u": int(row[0])}
        )
        await db_session.commit()


def _unique_email(prefix: str = "launchvisits") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"


def _now_iso() -> str:
    return datetime.datetime.now(datetime.UTC).isoformat()


async def _register_and_login(client: AsyncClient, email: str | None = None) -> tuple[str, str]:
    if email is None:
        email = _unique_email()
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": "LaunchVisitTester"},
    )
    assert r.status_code == 201, r.text
    r = await client.post("/api/v1/auth/login", json={"email": email, "password": "password123"})
    assert r.status_code == 200, r.text
    data: dict[str, Any] = r.json()
    access_obj: Any = data.get("access_token") or data.get("access")
    assert isinstance(access_obj, str) and access_obj
    return access_obj, email


async def _poi_coords(db_session: AsyncSession, poi_id: int) -> tuple[float, float]:
    row = (
        await db_session.execute(
            text(
                "SELECT ST_X(geom::geometry) AS lon, ST_Y(geom::geometry) AS lat "
                "FROM pois WHERE id=:i"
            ),
            {"i": poi_id},
        )
    ).fetchone()
    assert row is not None
    return float(row[0]), float(row[1])


async def _launch_pois(db_session: AsyncSession, limit: int) -> list[tuple[int, float, float, str]]:
    rows = (
        await db_session.execute(
            text(
                "SELECT p.id, ST_X(p.geom::geometry) AS lon, ST_Y(p.geom::geometry) AS lat, "
                "c.slug AS cat FROM pois p JOIN categories c ON c.id=p.category_id "
                "WHERE p.source_id LIKE 'launch:%' ORDER BY p.id LIMIT :lim"
            ),
            {"lim": limit},
        )
    ).fetchall()
    out: list[tuple[int, float, float, str]] = [
        (int(r[0]), float(r[1]), float(r[2]), str(r[3])) for r in rows
    ]
    return out


async def _launch_soutok_and_pramen(
    db_session: AsyncSession,
) -> tuple[tuple[int, float, float], tuple[int, float, float]]:
    s_row = (
        await db_session.execute(
            text(
                "SELECT p.id, ST_X(p.geom::geometry), ST_Y(p.geom::geometry) "
                "FROM pois p JOIN categories c ON c.id=p.category_id "
                "WHERE c.slug='soutok' AND p.source_id LIKE 'launch:%' ORDER BY p.id LIMIT 1"
            )
        )
    ).fetchone()
    p_row = (
        await db_session.execute(
            text(
                "SELECT p.id, ST_X(p.geom::geometry), ST_Y(p.geom::geometry) "
                "FROM pois p JOIN categories c ON c.id=p.category_id "
                "WHERE c.slug='pramen' AND p.source_id LIKE 'launch:%' ORDER BY p.id LIMIT 1"
            )
        )
    ).fetchone()
    assert s_row is not None and p_row is not None
    soutok: tuple[int, float, float] = (int(s_row[0]), float(s_row[1]), float(s_row[2]))
    pramen: tuple[int, float, float] = (int(p_row[0]), float(p_row[1]), float(p_row[2]))
    return soutok, pramen


def _visit_payload(poi_id: int, lon: float, lat: float) -> dict[str, Any]:
    return {
        "poi_id": poi_id,
        "lat": lat,
        "lon": lon,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }


SEED_SLUGS: list[str] = [
    "soutok-vltava-berounka",
    "soutok-labe-vltava",
    "pramen-labe",
    "pramen-vltava",
    "pramen-moravy",
]


# ---------------------------------------------------------------------------
# Load - idempotent on source_id, preserves 5 seeds, totals 1605
# ---------------------------------------------------------------------------
async def test_launch_visit_load_idempotent_1605(db_session: AsyncSession) -> None:
    await _cleanup_launch_visits(db_session)
    await cleanup_launch_volume(db_session)
    await clear_cache()
    try:
        assert SOUTOK_COUNT == 400
        assert PRAMEN_COUNT == 1200
        first = await load_launch_volume(db_session)
        assert first["total"] == 1600
        assert first["inserted"] == 1600

        total, soutok, pramen = await _counts(db_session)
        assert total == 1605
        assert soutok == 402
        assert pramen == 1203

        rows = (
            await db_session.execute(
                text("SELECT slug FROM pois WHERE slug = ANY(:slugs)"),
                {"slugs": SEED_SLUGS},
            )
        ).fetchall()
        assert len(rows) == 5

        second = await load_launch_volume(db_session)
        assert second["inserted"] == 0
        assert second["skipped_exists"] == 1600
        total2, soutok2, pramen2 = await _counts(db_session)
        assert (total2, soutok2, pramen2) == (total, soutok, pramen)
    finally:
        await _cleanup_launch_visits(db_session)
        await cleanup_launch_volume(db_session)
        await clear_cache()
        total3, _, _ = await _counts(db_session)
        assert total3 == 5


# ---------------------------------------------------------------------------
# Visit lifecycle at volume - success, too-far, retry, replay, stats
# ---------------------------------------------------------------------------
async def test_launch_visit_lifecycle_at_volume(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _cleanup_launch_visits(db_session)
    await cleanup_launch_volume(db_session)
    await clear_cache()
    email = _unique_email()
    try:
        await load_launch_volume(db_session)
        await clear_cache()
        total, _, _ = await _counts(db_session)
        assert total == 1605

        access, email = await _register_and_login(client, email)
        headers: dict[str, str] = {"Authorization": f"Bearer {access}"}

        soutok, pramen = await _launch_soutok_and_pramen(db_session)
        soutok_id, soutok_lon, soutok_lat = soutok
        pramen_id, pramen_lon, pramen_lat = pramen

        # Success within radius returns distance_m near zero.
        payload = _visit_payload(soutok_id, soutok_lon, soutok_lat)
        r = await client.post("/api/v1/visits", json=payload, headers=headers)
        assert r.status_code == 200, r.text
        first_visit: dict[str, Any] = r.json()
        assert first_visit["poi_id"] == soutok_id
        assert first_visit["was_already_collected"] is False
        assert "distance_m" in first_visit
        assert float(first_visit["distance_m"]) == pytest.approx(0, abs=1)
        assert "visited_at" in first_visit

        # Too-far on an unvisited POI is rejected with TOO_FAR.
        far_payload = _visit_payload(pramen_id, pramen_lon + 0.02, pramen_lat + 0.02)
        r = await client.post("/api/v1/visits", json=far_payload, headers=headers)
        assert r.status_code == 400, r.text
        assert r.json()["code"] == "TOO_FAR"

        # Retry the same client_uuid returns was_already_collected.
        retry_payload = dict(payload)
        r = await client.post("/api/v1/visits", json=retry_payload, headers=headers)
        assert r.status_code == 200, r.text
        retry_json: dict[str, Any] = r.json()
        assert retry_json["was_already_collected"] is True
        assert retry_json["id"] == first_visit["id"]

        # Far retry with the same client_uuid stays idempotent, not TOO_FAR.
        far_retry = _visit_payload(soutok_id, soutok_lon + 0.05, soutok_lat + 0.05)
        far_retry["client_uuid"] = payload["client_uuid"]
        r = await client.post("/api/v1/visits", json=far_retry, headers=headers)
        assert r.status_code == 200, r.text
        assert r.json()["was_already_collected"] is True
        assert r.json()["id"] == first_visit["id"]

        # Replay same client_uuid is safe and returns the original visit.
        cu = str(uuid.uuid4())
        pramen_payload = _visit_payload(pramen_id, pramen_lon, pramen_lat)
        pramen_payload["client_uuid"] = cu
        r = await client.post("/api/v1/visits", json=pramen_payload, headers=headers)
        assert r.status_code == 200, r.text
        pramen_visit: dict[str, Any] = r.json()
        assert pramen_visit["was_already_collected"] is False
        r = await client.post("/api/v1/visits", json=pramen_payload, headers=headers)
        assert r.status_code == 200, r.text
        replay_json: dict[str, Any] = r.json()
        assert replay_json["id"] == pramen_visit["id"]
        assert replay_json["was_already_collected"] is True

        # GET /me/stats reflects the two new visits at volume totals.
        r = await client.get("/api/v1/me/stats", headers=headers)
        assert r.status_code == 200, r.text
        stats: dict[str, Any] = r.json()
        assert stats["total"] == 2
        assert stats["total_collected"] == 2
        assert stats["collected"] == 2
        assert stats["total_pois"] == 1605
        by_cat: list[dict[str, Any]] = stats["by_category"]
        by_slug: dict[str, dict[str, Any]] = {str(c["slug"]): c for c in by_cat}
        assert by_slug["soutok"]["collected"] == 1
        assert by_slug["soutok"]["total"] == 402
        assert by_slug["pramen"]["collected"] == 1
        assert by_slug["pramen"]["total"] == 1203
    finally:
        await _cleanup_user_visits(db_session, email)
        await _cleanup_launch_visits(db_session)
        await cleanup_launch_volume(db_session)
        await clear_cache()


# ---------------------------------------------------------------------------
# Timed writes - 20 inserts against fresh POIs, p95 under 300ms
# ---------------------------------------------------------------------------
async def test_launch_visit_write_p95_under_300ms(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await _cleanup_launch_visits(db_session)
    await cleanup_launch_volume(db_session)
    await clear_cache()
    email = _unique_email(prefix="launchvisits_timed")
    try:
        await load_launch_volume(db_session)
        await clear_cache()

        access, email = await _register_and_login(client, email)
        headers: dict[str, str] = {"Authorization": f"Bearer {access}"}

        pois = await _launch_pois(db_session, 20)
        assert len(pois) == 20

        samples: list[float] = []
        for poi_id, lon, lat, _cat in pois:
            lon_check, lat_check = await _poi_coords(db_session, poi_id)
            assert lon_check == pytest.approx(lon)
            assert lat_check == pytest.approx(lat)
            payload = _visit_payload(poi_id, lon, lat)
            start = time.perf_counter()
            r = await client.post("/api/v1/visits", json=payload, headers=headers)
            elapsed = time.perf_counter() - start
            assert r.status_code == 200, r.text
            assert r.json()["was_already_collected"] is False
            samples.append(elapsed)

        assert len(samples) == 20
        ordered = sorted(samples)
        idx = max(0, math.ceil(0.95 * len(ordered)) - 1)
        p95 = ordered[idx]
        assert p95 < 0.3, f"p95 visit write {p95 * 1000:.1f}ms exceeds 300ms: {ordered}"
    finally:
        await _cleanup_user_visits(db_session, email)
        await _cleanup_launch_visits(db_session)
        await cleanup_launch_volume(db_session)
        await clear_cache()
