"""Launch-volume POI tests - §1, §6, §10, §13.1, §13.3, §14 (§17 pytest+httpx).

Proves the bbox read path holds at launch volume (~400 soutok + ~1200
pramen plus the 5 seeds). Uses the deterministic checked-in generator in
etl.launch_volume with no network calls, loads via the idempotent
published path keyed on source_id, and cleans up launch rows after each
DB test so the 5-sample baseline is preserved for other suites.
"""

import math
import time

import pytest
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from etl.launch_volume import (
    LAUNCH_SEED,
    LAUNCH_VERSION,
    PRAMEN_COUNT,
    SEED_COORDS,
    SOUTOK_COUNT,
    LaunchCandidate,
    apply_launch_to_pois,
    cleanup_launch_volume,
    generate_launch_candidates,
    haversine_m,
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
    m = {str(r[0]): int(r[1]) for r in rows}
    return total, m.get("soutok", 0), m.get("pramen", 0)


SEED_SLUGS = [
    "soutok-vltava-berounka",
    "soutok-labe-vltava",
    "pramen-labe",
    "pramen-vltava",
    "pramen-moravy",
]


# ---------------------------------------------------------------------------
# Generator - deterministic, realistic, inside Czechia, no network
# ---------------------------------------------------------------------------
async def test_launch_generator_deterministic_and_realistic() -> None:
    first = generate_launch_candidates()
    second = generate_launch_candidates()
    assert len(first) == SOUTOK_COUNT + PRAMEN_COUNT
    assert SOUTOK_COUNT == 400
    assert PRAMEN_COUNT == 1200

    # Deterministic: same seed gives identical output.
    assert [c.source_id for c in first] == [c.source_id for c in second]
    assert [(c.lon, c.lat) for c in first] == [(c.lon, c.lat) for c in second]
    # Explicit seed override is also deterministic.
    third = generate_launch_candidates(seed=LAUNCH_SEED)
    assert [c.source_id for c in third] == [c.source_id for c in first]

    soutoks = [c for c in first if c.category_slug == "soutok"]
    pramens = [c for c in first if c.category_slug == "pramen"]
    assert len(soutoks) == 400
    assert len(pramens) == 1200

    # Unique keys for idempotent load.
    assert len({c.source_id for c in first}) == 1600
    assert len({c.slug for c in first}) == 1600
    for c in first:
        assert c.source_version == LAUNCH_VERSION
        assert c.source_id.startswith("launch:")
        assert c.slug.startswith("launch-")
        assert 12.2 <= c.lon <= 18.7
        assert 48.6 <= c.lat <= 51.0
        assert c.name.strip()
        assert c.confidence in ("high", "medium", "low")
        if c.category_slug == "soutok":
            assert c.source in ("dibavod", "osm", "merged")
            assert c.metadata["river_a"]
            assert c.metadata["river_b"]
            assert c.metadata["river_a"] != c.metadata["river_b"]
            assert 1 <= int(c.metadata["strahler_order"]) <= 7
        else:
            assert c.source in ("osm", "merged", "csgs")
            assert 200 <= int(c.metadata["elevation_m"]) <= 1600
            assert c.metadata["permanence"] in ("perennial", "seasonal", "intermittent")
            assert c.metadata["spring_type"]

    # No internal 100 m collisions per category (dedup radius).
    for group in (soutoks, pramens):
        coords = [(c.lon, c.lat) for c in group]
        for i in range(len(coords)):
            lon1, lat1 = coords[i]
            for j in range(i + 1, len(coords)):
                lon2, lat2 = coords[j]
                # Cheap bbox pre-filter before haversine.
                if abs(lon1 - lon2) > 0.002 and abs(lat1 - lat2) > 0.002:
                    continue
                d = haversine_m(lon1, lat1, lon2, lat2)
                assert d > 100.0, f"internal collision {d:.1f}m at {i},{j}"

    # Clearance from the 5 seeds so the load preserves them.
    for c in first:
        for slon, slat in SEED_COORDS:
            d = haversine_m(c.lon, c.lat, slon, slat)
            assert d > 100.0, f"too close to seed {d:.1f}m {c.source_id}"


# ---------------------------------------------------------------------------
# Load - idempotent on source_id, preserves seeds
# ---------------------------------------------------------------------------
async def test_launch_load_idempotent_preserves_seeds(db_session: AsyncSession) -> None:
    await cleanup_launch_volume(db_session)
    await clear_cache()
    try:
        first = await load_launch_volume(db_session)
        assert first["total"] == 1600
        assert first["inserted"] == 1600

        total, soutok, pramen = await _counts(db_session)
        assert total == 1605
        assert soutok == 402
        assert pramen == 1203

        # Seeds preserved by slug and source_id.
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
        await cleanup_launch_volume(db_session)
        await clear_cache()
        total3, _, _ = await _counts(db_session)
        assert total3 == 5


async def test_launch_dedup_100m_keeps_highest(db_session: AsyncSession) -> None:
    await cleanup_launch_volume(db_session)
    try:
        high = LaunchCandidate(
            category_slug="soutok",
            slug="launch-test-high",
            name="Soutok Test High",
            lon=14.0,
            lat=50.0,
            source="merged",
            source_id="launch:test:high",
            source_version=LAUNCH_VERSION,
            confidence="high",
            metadata={"river_a": "Vltava", "river_b": "Labe", "strahler_order": 5},
        )
        # About 30 m east of high.
        low = LaunchCandidate(
            category_slug="soutok",
            slug="launch-test-low",
            name="Soutok Test Low",
            lon=14.0004,
            lat=50.0,
            source="osm",
            source_id="launch:test:low",
            source_version=LAUNCH_VERSION,
            confidence="low",
            metadata={"river_a": "Vltava", "river_b": "Labe", "strahler_order": 2},
        )
        assert haversine_m(high.lon, high.lat, low.lon, low.lat) < 100.0
        r1 = await apply_launch_to_pois([high], db_session)
        assert r1["inserted"] == 1
        r2 = await apply_launch_to_pois([low], db_session)
        assert r2["inserted"] == 0
        assert r2["skipped_nearby"] == 1

        # Reverse order: low first, then high nearby updates in place.
        await db_session.execute(
            text("DELETE FROM pois WHERE source_id IN ('launch:test:high','launch:test:low')")
        )
        await db_session.commit()
        low2 = LaunchCandidate(
            category_slug="soutok",
            slug="launch-test-low2",
            name="Soutok Test Low2",
            lon=15.0,
            lat=50.0,
            source="osm",
            source_id="launch:test:low2",
            source_version=LAUNCH_VERSION,
            confidence="low",
            metadata={"river_a": "Vltava", "river_b": "Labe", "strahler_order": 2},
        )
        high2 = LaunchCandidate(
            category_slug="soutok",
            slug="launch-test-high2",
            name="Soutok Test High2",
            lon=15.0003,
            lat=50.0,
            source="merged",
            source_id="launch:test:high2",
            source_version=LAUNCH_VERSION,
            confidence="high",
            metadata={"river_a": "Vltava", "river_b": "Labe", "strahler_order": 6},
        )
        assert haversine_m(low2.lon, low2.lat, high2.lon, high2.lat) < 100.0
        assert (await apply_launch_to_pois([low2], db_session))["inserted"] == 1
        r4 = await apply_launch_to_pois([high2], db_session)
        assert r4["updated"] == 1
        row = (
            await db_session.execute(
                text(
                    "SELECT confidence FROM pois "
                    "WHERE source_id='launch:test:high2' LIMIT 1"
                )
            )
        ).fetchone()
        assert row is not None and row[0] == "high"
    finally:
        await db_session.execute(text("DELETE FROM pois WHERE source_id LIKE 'launch:test:%'"))
        await db_session.commit()
        await cleanup_launch_volume(db_session)


# ---------------------------------------------------------------------------
# BBox read path at volume - GeoJSON, category/status filter, limit caps
# ---------------------------------------------------------------------------
async def test_launch_bbox_filtering_category_status_limit(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await cleanup_launch_volume(db_session)
    await clear_cache()
    try:
        await load_launch_volume(db_session)
        await clear_cache()

        # Total counts via API (limit=1 still reports full total).
        r = await client.get("/api/v1/pois?limit=1")
        assert r.status_code == 200, r.text
        assert r.json()["total"] == 1605
        r = await client.get("/api/v1/pois?category=soutok&limit=1")
        assert r.json()["total"] == 402
        r = await client.get("/api/v1/pois?category=pramen&limit=1")
        assert r.json()["total"] == 1203

        bbox = "14.0,49.0,16.0,50.5"
        r = await client.get(f"/api/v1/pois?bbox={bbox}&limit=100")
        assert r.status_code == 200, r.text
        j = r.json()
        assert j["type"] == "FeatureCollection"
        assert j["total"] > 50
        assert len(j["features"]) == min(100, j["total"])
        for feat in j["features"]:
            assert feat["type"] == "Feature"
            assert feat["geometry"]["type"] == "Point"
            lon, lat = feat["geometry"]["coordinates"]
            assert 14.0 <= lon <= 16.0
            assert 49.0 <= lat <= 50.5
            assert feat["properties"]["status"] == "published"

        # Category filter inside bbox.
        r = await client.get(f"/api/v1/pois?bbox={bbox}&category=soutok&limit=100")
        assert r.status_code == 200
        js = r.json()
        assert js["total"] > 0
        assert js["total"] < j["total"]
        assert all(f["properties"]["category_slug"] == "soutok" for f in js["features"])

        r = await client.get(f"/api/v1/pois?bbox={bbox}&category=pramen&limit=100")
        assert r.status_code == 200
        jp = r.json()
        assert jp["total"] > 0
        assert all(f["properties"]["category_slug"] == "pramen" for f in jp["features"])
        assert js["total"] + jp["total"] == j["total"]

        # Status filter: launch rows are all published.
        r = await client.get(f"/api/v1/pois?bbox={bbox}&status=hidden")
        assert r.status_code == 200
        assert r.json()["total"] == 0
        r = await client.get(f"/api/v1/pois?bbox={bbox}&status=published&limit=1")
        assert r.json()["total"] == j["total"]

        # Limit caps (§13.3 limit<=100).
        r = await client.get(f"/api/v1/pois?bbox={bbox}&limit=100")
        assert len(r.json()["features"]) == 100
        r = await client.get("/api/v1/pois?limit=101")
        assert r.status_code == 422
        assert r.json()["code"] == "VALIDATION_ERROR"
        r = await client.get("/api/v1/pois?limit=0")
        assert r.status_code == 422
        r = await client.get("/api/v1/pois?bbox=12.0,49.0,15.0,50.0")
        assert r.status_code == 422

        # Pagination is deterministic by id.
        r1 = await client.get(f"/api/v1/pois?bbox={bbox}&limit=50&offset=0")
        r2 = await client.get(f"/api/v1/pois?bbox={bbox}&limit=50&offset=50")
        assert r1.status_code == 200 and r2.status_code == 200
        ids1 = {f["properties"]["id"] for f in r1.json()["features"]}
        ids2 = {f["properties"]["id"] for f in r2.json()["features"]}
        assert ids1.isdisjoint(ids2)
    finally:
        await cleanup_launch_volume(db_session)
        await clear_cache()


# ---------------------------------------------------------------------------
# Cache HIT at volume
# ---------------------------------------------------------------------------
async def test_launch_cache_hit_at_volume(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await cleanup_launch_volume(db_session)
    await clear_cache()
    try:
        await load_launch_volume(db_session)
        await clear_cache()
        url = "/api/v1/pois?bbox=14.0,49.0,16.0,50.5&limit=10"
        r1 = await client.get(url)
        assert r1.status_code == 200, r1.text
        assert r1.headers.get("X-Cache") == "MISS"
        r2 = await client.get(url)
        assert r2.status_code == 200
        assert r2.headers.get("X-Cache") == "HIT"
        assert r1.json() == r2.json()
        r3 = await client.get("/api/v1/pois?bbox=14.0,49.0,16.0,50.5&limit=5")
        assert r3.headers.get("X-Cache") == "MISS"
    finally:
        await cleanup_launch_volume(db_session)
        await clear_cache()


# ---------------------------------------------------------------------------
# Timed bbox over full dataset stays under p95 target (§1 <200ms)
# ---------------------------------------------------------------------------
async def test_launch_bbox_p95_under_target(
    client: AsyncClient, db_session: AsyncSession
) -> None:
    await cleanup_launch_volume(db_session)
    await clear_cache()
    try:
        await load_launch_volume(db_session)
        bbox = "14.0,49.0,16.0,50.5"
        # Warm up once (cold PostGIS + pool).
        r = await client.get(f"/api/v1/pois?bbox={bbox}&limit=100")
        assert r.status_code == 200
        assert r.json()["total"] > 50

        samples: list[float] = []
        for _ in range(20):
            await clear_cache()
            start = time.perf_counter()
            resp = await client.get(f"/api/v1/pois?bbox={bbox}&limit=100")
            elapsed = time.perf_counter() - start
            assert resp.status_code == 200, resp.text
            # Uncached each iteration proves the DB path, not memory.
            assert resp.headers.get("X-Cache") == "MISS"
            samples.append(elapsed)
        ordered = sorted(samples)
        idx = max(0, math.ceil(0.95 * len(ordered)) - 1)
        p95 = ordered[idx]
        assert p95 < 0.2, f"p95 bbox {p95 * 1000:.1f}ms exceeds 200ms target: {ordered}"
    finally:
        await cleanup_launch_volume(db_session)
        await clear_cache()
