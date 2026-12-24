"""POI map endpoint tests - aggregated points and clusters (§10, §13.1)."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text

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


# ---------------------------------------------------------------------------
# Cluster mode filters - §10, §13.1
# ---------------------------------------------------------------------------
async def test_map_cluster_mode_category_filter(client: AsyncClient, monkeypatch):
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 0)
    r = await client.get(
        "/api/v1/pois/map",
        params={
            "bbox": "12.0,48.5,19.0,51.2",
            "zoom": 7,
            "category": "pramen",
        },
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "clusters"
    assert j["total"] == 3
    assert sum(f["properties"]["count"] for f in j["features"]) == 3
    for f in j["features"]:
        assert set(f["properties"]["category_counts"]) == {"pramen"}


async def test_map_cluster_mode_status_filter(
    client: AsyncClient, db_session, monkeypatch
):
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 0)
    marker = f"hidden-map-{uuid.uuid4().hex[:8]}"
    await db_session.execute(
        text(
            """
        INSERT INTO pois (category_id, name, geom, source, confidence, status)
        VALUES (1, :name, ST_SetSRID(ST_MakePoint(14.5, 50.0), 4326)::geography,
                'test', 'high', 'hidden')
    """
        ),
        {"name": marker},
    )
    await db_session.commit()
    try:
        r = await client.get(
            "/api/v1/pois/map",
            params={"bbox": "12.0,48.5,19.0,51.2", "zoom": 7, "status": "hidden"},
        )
        assert r.status_code == 200, r.text
        j = r.json()
        assert j["mode"] == "clusters"
        assert j["total"] == 1
        assert sum(f["properties"]["count"] for f in j["features"]) == 1
    finally:
        await db_session.execute(text("DELETE FROM pois WHERE name = :name"), {"name": marker})
        await db_session.commit()


async def test_map_cluster_mode_collected_filter(
    client: AsyncClient, db_session, monkeypatch
):
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 0)
    access, email = await _register_and_login(client)
    await _insert_visit_for_first_poi(db_session, email)
    r = await client.get(
        "/api/v1/pois/map",
        params={
            "bbox": "12.0,48.5,19.0,51.2",
            "zoom": 7,
            "collected": "collected",
        },
        headers={"Authorization": f"Bearer {access}"},
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "clusters"
    assert j["total"] == 1
    assert sum(f["properties"]["count"] for f in j["features"]) == 1


# ---------------------------------------------------------------------------
# Collected filter - §13.1 all|collected|not_collected
# ---------------------------------------------------------------------------
async def _register_and_login(client: AsyncClient):
    email = f"map_{uuid.uuid4().hex[:8]}@example.com"
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": "MapTester"},
    )
    assert r.status_code == 201, r.text
    r = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": "password123"}
    )
    data = r.json()
    return data.get("access_token") or data.get("access"), email


async def _insert_visit_for_first_poi(db_session, email: str) -> int:
    user_id = (
        await db_session.execute(
            text("SELECT id FROM users WHERE email = :email"), {"email": email}
        )
    ).scalar_one()
    poi_id = (
        await db_session.execute(text("SELECT id FROM pois ORDER BY id LIMIT 1"))
    ).scalar_one()
    await db_session.execute(
        text(
            "INSERT INTO visits (user_id, poi_id, distance_m, is_verified) "
            "VALUES (:user_id, :poi_id, 1.0, true)"
        ),
        {"user_id": user_id, "poi_id": poi_id},
    )
    await db_session.commit()
    return poi_id


async def test_collected_filter_on_map(client: AsyncClient, db_session):
    await clear_cache()
    access, email = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    poi_id = await _insert_visit_for_first_poi(db_session, email)
    params = {"bbox": "12.0,48.5,19.0,51.2", "zoom": 15}

    r = await client.get(
        "/api/v1/pois/map", params={**params, "collected": "collected"}, headers=headers
    )
    assert [f["properties"]["id"] for f in r.json()["features"]] == [poi_id]

    r = await client.get(
        "/api/v1/pois/map",
        params={**params, "collected": "not_collected"},
        headers=headers,
    )
    assert poi_id not in [f["properties"]["id"] for f in r.json()["features"]]


async def test_collected_anonymous_semantics(client: AsyncClient):
    await clear_cache()
    params = {"bbox": "14.38,49.98,14.42,50.01", "zoom": 15}
    r = await client.get("/api/v1/pois/map", params={**params, "collected": "collected"})
    assert r.json()["total"] == 0
    r = await client.get(
        "/api/v1/pois/map", params={**params, "collected": "not_collected"}
    )
    assert r.json()["total"] == 1


async def test_collected_invalid_token_returns_401(client: AsyncClient):
    r = await client.get(
        "/api/v1/pois/map",
        params={"bbox": "12,48,19,51", "zoom": 7, "collected": "collected"},
        headers={"Authorization": "Bearer not-a-real-token"},
    )
    assert r.status_code == 401
    assert r.json()["code"] == "UNAUTHORIZED"


async def test_collected_expired_token_returns_401(client: AsyncClient, monkeypatch):
    from jwt import InvalidTokenError

    import app.modules.auth.dependencies as deps

    def raise_expired(_token: str):
        raise InvalidTokenError("expired")

    monkeypatch.setattr(deps, "decode_token", raise_expired)
    r = await client.get(
        "/api/v1/pois/map",
        params={"bbox": "12,48,19,51", "zoom": 7, "collected": "collected"},
        headers={"Authorization": "Bearer expired"},
    )
    assert r.status_code == 401
    assert r.json()["code"] == "UNAUTHORIZED"


async def test_map_cache_anonymous_miss_then_hit(client: AsyncClient):
    await clear_cache()
    params = {"bbox": "12.0,48.5,19.0,51.2", "zoom": 7}
    r1 = await client.get("/api/v1/pois/map", params=params)
    assert r1.headers.get("X-Cache") == "MISS"
    r2 = await client.get("/api/v1/pois/map", params=params)
    assert r2.headers.get("X-Cache") == "HIT"
    assert r1.json() == r2.json()


async def test_map_collected_bypasses_cache(client: AsyncClient, db_session):
    await clear_cache()
    access, email = await _register_and_login(client)
    await _insert_visit_for_first_poi(db_session, email)
    r = await client.get(
        "/api/v1/pois/map",
        params={"bbox": "12.0,48.5,19.0,51.2", "zoom": 15, "collected": "collected"},
        headers={"Authorization": f"Bearer {access}"},
    )
    assert r.status_code == 200
    assert r.headers.get("X-Cache") == "BYPASS"


async def test_collected_does_not_leak_between_users(client: AsyncClient, db_session):
    await clear_cache()
    access_a, email_a = await _register_and_login(client)
    access_b, _ = await _register_and_login(client)
    await _insert_visit_for_first_poi(db_session, email_a)
    params = {
        "bbox": "12.0,48.5,19.0,51.2",
        "zoom": 15,
        "collected": "collected",
    }
    a = await client.get(
        "/api/v1/pois/map", params=params, headers={"Authorization": f"Bearer {access_a}"}
    )
    b = await client.get(
        "/api/v1/pois/map", params=params, headers={"Authorization": f"Bearer {access_b}"}
    )
    assert a.json()["total"] == 1
    assert b.json()["total"] == 0


async def test_collected_filter_on_list_and_near(client: AsyncClient, db_session):
    await clear_cache()
    access, email = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    poi_id = await _insert_visit_for_first_poi(db_session, email)
    row = (
        await db_session.execute(
            text("SELECT ST_Y(geom::geometry), ST_X(geom::geometry) FROM pois WHERE id = :id"),
            {"id": poi_id},
        )
    ).one()
    lat, lon = float(row[0]), float(row[1])

    r = await client.get(
        "/api/v1/pois", params={"collected": "collected"}, headers=headers
    )
    assert r.status_code == 200, r.text
    assert [f["properties"]["id"] for f in r.json()["features"]] == [poi_id]

    r = await client.get(
        "/api/v1/pois/near",
        params={"lat": lat, "lon": lon, "radius_m": 100, "collected": "collected"},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    assert [f["properties"]["id"] for f in r.json()["features"]] == [poi_id]


async def test_collected_anonymous_list_and_near_empty(client: AsyncClient):
    await clear_cache()
    r = await client.get(
        "/api/v1/pois", params={"collected": "collected", "limit": 5, "offset": 2}
    )
    assert r.status_code == 200, r.text
    assert r.json() == {
        "type": "FeatureCollection",
        "features": [],
        "total": 0,
        "limit": 5,
        "offset": 2,
    }

    r = await client.get(
        "/api/v1/pois/near",
        params={"lat": 49.99528, "lon": 14.40139, "collected": "collected"},
    )
    assert r.status_code == 200, r.text
    assert r.json() == {
        "type": "FeatureCollection",
        "features": [],
        "total": 0,
        "limit": 20,
        "offset": 0,
    }


async def test_collected_invalid_value_returns_422(client: AsyncClient):
    for path, params in (
        ("/api/v1/pois", {"collected": "bogus"}),
        ("/api/v1/pois/near", {"lat": 49.99528, "lon": 14.40139, "collected": "bogus"}),
        ("/api/v1/pois/map", {"bbox": "12,48,19,51", "zoom": 7, "collected": "bogus"}),
    ):
        r = await client.get(path, params=params)
        assert r.status_code == 422, (path, r.text)
        assert r.json()["code"] == "VALIDATION_ERROR"


async def test_collected_anonymous_invalid_bbox_returns_422(client: AsyncClient):
    # The anonymous collected=collected short-circuit must not skip validation.
    for path, params in (
        ("/api/v1/pois", {"bbox": "garbage", "collected": "collected"}),
        (
            "/api/v1/pois/map",
            {"bbox": "garbage", "zoom": 7, "collected": "collected"},
        ),
    ):
        r = await client.get(path, params=params)
        assert r.status_code == 422, (path, r.text)
        assert r.json()["code"] == "VALIDATION_ERROR"

    # /pois/near has no bbox parameter; its own inputs are still validated.
    r = await client.get(
        "/api/v1/pois/near",
        params={
            "lat": 49.99528,
            "lon": 14.40139,
            "radius_m": 0,
            "collected": "collected",
        },
    )
    assert r.status_code == 422, r.text
    assert r.json()["code"] == "VALIDATION_ERROR"


async def test_collected_all_authenticated_cache_miss_then_hit(client: AsyncClient):
    await clear_cache()
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    params = {"bbox": "12.0,48.5,19.0,51.2", "zoom": 7, "collected": "all"}
    r1 = await client.get("/api/v1/pois/map", params=params, headers=headers)
    assert r1.status_code == 200, r1.text
    assert r1.headers.get("X-Cache") == "MISS"
    r2 = await client.get("/api/v1/pois/map", params=params, headers=headers)
    assert r2.status_code == 200, r2.text
    assert r2.headers.get("X-Cache") == "HIT"
    assert r1.json() == r2.json()


async def test_collected_bypasses_cache_on_list_and_near(
    client: AsyncClient, db_session
):
    await clear_cache()
    access, email = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    poi_id = await _insert_visit_for_first_poi(db_session, email)
    row = (
        await db_session.execute(
            text("SELECT ST_Y(geom::geometry), ST_X(geom::geometry) FROM pois WHERE id = :id"),
            {"id": poi_id},
        )
    ).one()
    lat, lon = float(row[0]), float(row[1])

    r = await client.get(
        "/api/v1/pois", params={"collected": "collected"}, headers=headers
    )
    assert r.status_code == 200, r.text
    assert r.headers.get("X-Cache") == "BYPASS"

    r = await client.get(
        "/api/v1/pois/near",
        params={"lat": lat, "lon": lon, "radius_m": 100, "collected": "collected"},
        headers=headers,
    )
    assert r.status_code == 200, r.text
    assert r.headers.get("X-Cache") == "BYPASS"
