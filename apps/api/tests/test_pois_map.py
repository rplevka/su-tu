"""POI map endpoint tests - aggregated points and clusters (§10, §13.1)."""

import pytest
from httpx import AsyncClient

from app.modules.pois import service as pois_service

pytestmark = pytest.mark.asyncio


async def clear_cache():
    try:
        from app.core.redis import redis_client

        await redis_client.flushdb()
    except Exception:
        pass
    from app.modules.pois.router import _memory_cache_clear

    _memory_cache_clear()


async def test_map_czechia_returns_clusters(client: AsyncClient, monkeypatch):
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 2)
    r = await client.get(
        "/api/v1/pois/map", params={"bbox": "12.0,48.5,19.0,51.2", "zoom": 7}
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "clusters"
    assert j["total"] == 5
    assert len(j["features"]) <= 576
    assert sum(f["properties"]["count"] for f in j["features"]) == 5
    for f in j["features"]:
        assert f["properties"]["cluster"] is True
        assert sum(f["properties"]["category_counts"].values()) == f["properties"]["count"]


async def test_map_small_bbox_returns_points(client: AsyncClient):
    await clear_cache()
    r = await client.get(
        "/api/v1/pois/map", params={"bbox": "14.38,49.98,14.42,50.01", "zoom": 15}
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "points"
    assert j["truncated"] is False
    assert any(f["properties"]["name"] == "Soutok Vltavy a Berounky" for f in j["features"])
    assert "points_value" in j["features"][0]["properties"]


async def test_map_world_view_does_not_422(client: AsyncClient, monkeypatch):
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 2)
    r = await client.get(
        "/api/v1/pois/map", params={"bbox": "-180,-85,180,85", "zoom": 2}
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "clusters"
    assert j["total"] == 5


async def test_map_points_mode_truncates(client: AsyncClient, monkeypatch):
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 1)
    r = await client.get(
        "/api/v1/pois/map", params={"bbox": "12.0,48.5,19.0,51.2", "zoom": 15}
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "points"
    assert j["total"] == 5
    assert len(j["features"]) == 1
    assert j["truncated"] is True


async def test_map_validation(client: AsyncClient):
    for params in (
        {"bbox": "bad", "zoom": 7},
        {"bbox": "12,48,19,51", "zoom": -1},
        {"bbox": "12,48,19,51", "zoom": 23},
        {"bbox": "19,48,12,51", "zoom": 7},
    ):
        r = await client.get("/api/v1/pois/map", params=params)
        assert r.status_code == 422, (params, r.text)
        assert r.json()["code"] == "VALIDATION_ERROR"


async def test_map_cluster_merges_and_clamps_max_edge(
    client: AsyncClient, db_session, monkeypatch
):
    from sqlalchemy import text

    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 1)
    await db_session.execute(
        text(
            """
        INSERT INTO pois (category_id, name, geom, source, confidence, status)
        VALUES
          (1,'edge-a',ST_SetSRID(ST_MakePoint(14.00000,50.00000),4326)::geography,'test','high','published'),
          (1,'edge-b',ST_SetSRID(ST_MakePoint(14.00001,50.00001),4326)::geography,'test','high','published'),
          (1,'edge-max',ST_SetSRID(ST_MakePoint(14.00020,50.00020),4326)::geography,'test','high','published')
    """
        )
    )
    await db_session.commit()
    try:
        r = await client.get(
            "/api/v1/pois/map",
            params={"bbox": "13.999,49.999,14.0002,50.0002", "zoom": 7},
        )
        j = r.json()
        assert r.status_code == 200, r.text
        assert j["mode"] == "clusters"
        assert sum(f["properties"]["count"] for f in j["features"]) >= 3
        assert any(f["properties"]["count"] >= 2 for f in j["features"])
        # The max-edge POI must be clamped into the last cell, not 24:24.
        assert any(f["properties"]["cell_id"] == "23:23" for f in j["features"])
        for f in j["features"]:
            gx, gy = (int(part) for part in f["properties"]["cell_id"].split(":"))
            assert 0 <= gx <= 23 and 0 <= gy <= 23
    finally:
        await db_session.execute(text("DELETE FROM pois WHERE name LIKE 'edge-%'"))
        await db_session.commit()
