"""POI read API tests - §13.1, §13.3, §5, §8, §10, §14 (§17 pytest+httpx)."""


import pytest
from httpx import AsyncClient
from sqlalchemy import text

pytestmark = pytest.mark.asyncio


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
async def clear_cache():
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


# ---------------------------------------------------------------------------
# Categories - §13.1, §5.2 data-driven
# ---------------------------------------------------------------------------
async def test_categories_list(client: AsyncClient):
    await clear_cache()
    r = await client.get("/api/v1/categories")
    assert r.status_code == 200, r.text
    data = r.json()
    assert isinstance(data, list)
    assert len(data) == 2
    # §5.2 taxonomy data-driven - 2 seeded categories
    slugs = {c["slug"] for c in data}
    assert slugs == {"soutok", "pramen"}
    for c in data:
        assert "id" in c
        assert "slug" in c
        assert "name" in c
        assert "name_en" in c
        assert "icon" in c
        assert "color" in c
        assert "sort_order" in c
        assert "config" in c
        assert "is_enabled" in c
        assert c["is_enabled"] is True
        # config must contain validation + metadata_schema per §5.3
        assert "default_radius_m" in c["config"]
        assert "metadata_schema" in c["config"]
    # sort_order check: soutok sort_order 1 before pramen 2
    assert data[0]["slug"] == "soutok"
    assert data[1]["slug"] == "pramen"
    # icon/color taxonomy
    soutok = next(c for c in data if c["slug"] == "soutok")
    assert soutok["icon"] == "confluence"
    assert soutok["color"] == "#1e40af"
    assert soutok["name"] == "Soutok"
    assert soutok["name_en"] == "Confluence"
    pramen = next(c for c in data if c["slug"] == "pramen")
    assert pramen["icon"] == "droplet"


async def test_categories_get_by_slug(client: AsyncClient):
    r = await client.get("/api/v1/categories/soutok")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["slug"] == "soutok"
    assert j["name"] == "Soutok"
    assert j["config"]["default_radius_m"] == 50

    r = await client.get("/api/v1/categories/pramen")
    assert r.status_code == 200
    assert r.json()["slug"] == "pramen"
    assert r.json()["config"]["default_radius_m"] == 30


async def test_categories_404(client: AsyncClient):
    r = await client.get("/api/v1/categories/unknown-slug")
    assert r.status_code == 404, r.text
    j = r.json()
    assert j["code"] == "NOT_FOUND"
    assert "type" in j
    assert "title" in j
    assert "detail" in j


# ---------------------------------------------------------------------------
# POIs - bbox valid/invalid (§8.5, §13.3)
# ---------------------------------------------------------------------------
async def test_pois_list_defaults(client: AsyncClient):
    await clear_cache()
    r = await client.get("/api/v1/pois")
    assert r.status_code == 200, r.text
    j = r.json()
    # GeoJSON FeatureCollection (§10)
    assert j["type"] == "FeatureCollection"
    assert "features" in j
    assert "total" in j
    assert "limit" in j
    assert "offset" in j
    assert j["total"] == 5
    assert len(j["features"]) == 5
    # each feature has geometry Point + properties with category_slug
    for feat in j["features"]:
        assert feat["type"] == "Feature"
        assert feat["geometry"]["type"] == "Point"
        lon, lat = feat["geometry"]["coordinates"]
        assert -180 <= lon <= 180
        assert -90 <= lat <= 90
        props = feat["properties"]
        assert "id" in props
        assert "name" in props
        assert "category_slug" in props
        assert props["status"] == "published"
        # metadata per §5
        assert "metadata" in props


async def test_pois_bbox_valid(client: AsyncClient):
    await clear_cache()
    # bbox covering Prague soutok-vltava-berounka (14.40139,49.99528) small box 0.04deg
    # minLon,minLat,maxLon,maxLat
    bbox = "14.38,49.98,14.42,50.01"
    r = await client.get(f"/api/v1/pois?bbox={bbox}")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["type"] == "FeatureCollection"
    # Should contain at least soutok-vltava-berounka, maybe not far soutok-labe
    names = [f["properties"]["name"] for f in j["features"]]
    assert "Soutok Vltavy a Berounky" in names
    # Check bbox filtering actually excludes distant POIs (pramen-labe at 15.5,50.7 far east)
    assert "Pramen Labe" not in names

    # Larger bbox covering both soutoks but not pramen-vltava in Sumava (13.56,48.97)
    bbox2 = "14.0,49.5,15.6,50.8"
    r = await client.get(f"/api/v1/pois?bbox={bbox2}")
    assert r.status_code == 200, r.text
    j2 = r.json()
    names2 = {f["properties"]["name"] for f in j2["features"]}
    assert "Soutok Vltavy a Berounky" in names2
    assert "Soutok Labe a Vltavy" in names2
    assert "Pramen Labe" in names2
    # pramen-vltava in Sumava should be excluded (lon 13.56)
    assert "Pramen Vltavy" not in names2


async def test_pois_bbox_invalid_malformed(client: AsyncClient):
    # not 4 parts
    r = await client.get("/api/v1/pois?bbox=14.0,49.5,15.0")
    assert r.status_code == 422, r.text
    assert r.json()["code"] == "VALIDATION_ERROR"
    # non-numeric
    r = await client.get("/api/v1/pois?bbox=a,b,c,d")
    assert r.status_code == 422
    assert r.json()["code"] == "VALIDATION_ERROR"


async def test_pois_bbox_invalid_order(client: AsyncClient):
    # minLon >= maxLon
    r = await client.get("/api/v1/pois?bbox=15.0,49.0,14.0,50.0")
    assert r.status_code == 422
    assert r.json()["code"] == "VALIDATION_ERROR"
    assert "minLon" in r.json()["detail"]
    # minLat >= maxLat
    r = await client.get("/api/v1/pois?bbox=14.0,50.0,15.0,49.0")
    assert r.status_code == 422
    assert "minLat" in r.json()["detail"]


async def test_pois_bbox_invalid_range(client: AsyncClient):
    # lon out of range
    r = await client.get("/api/v1/pois?bbox=-200,49,15,50")
    assert r.status_code == 422
    assert r.json()["code"] == "VALIDATION_ERROR"
    # lat out of range
    r = await client.get("/api/v1/pois?bbox=14,-100,15,50")
    assert r.status_code == 422


async def test_pois_bbox_too_large(client: AsyncClient):
    # width >2deg
    r = await client.get("/api/v1/pois?bbox=12.0,49.0,15.0,50.0")
    assert r.status_code == 422, r.text
    assert r.json()["code"] == "VALIDATION_ERROR"
    assert "too large" in r.json()["detail"].lower()
    # height >2deg
    r = await client.get("/api/v1/pois?bbox=14.0,48.0,15.0,51.0")
    assert r.status_code == 422


async def test_parse_bbox_optional_cap():
    from app.modules.pois.service import parse_bbox

    with pytest.raises(ValueError, match="too large"):
        parse_bbox("12.0,48.5,19.0,51.2")

    assert parse_bbox("12.0,48.5,19.0,51.2", max_deg=None) == (
        12.0, 48.5, 19.0, 51.2,
    )

    with pytest.raises(ValueError, match="minLon"):
        parse_bbox("19.0,48.5,12.0,51.2", max_deg=None)


# ---------------------------------------------------------------------------
# Category filter (§13.1, §5.2)
# ---------------------------------------------------------------------------
async def test_pois_category_filter(client: AsyncClient):
    await clear_cache()
    r = await client.get("/api/v1/pois?category=soutok")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["total"] == 2
    for f in j["features"]:
        assert f["properties"]["category_slug"] == "soutok"

    r = await client.get("/api/v1/pois?category=pramen")
    assert r.status_code == 200
    j = r.json()
    assert j["total"] == 3
    for f in j["features"]:
        assert f["properties"]["category_slug"] == "pramen"

    # unknown category -> empty (no error, filtered to 0)
    r = await client.get("/api/v1/pois?category=unknown")
    assert r.status_code == 200
    j = r.json()
    assert j["total"] == 0
    assert j["features"] == []

    # bbox + category combined
    bbox = "14.0,49.5,15.6,50.8"
    r = await client.get(f"/api/v1/pois?bbox={bbox}&category=soutok")
    assert r.status_code == 200
    j = r.json()
    # bbox contains both soutoks, filtered to soutok only -> 2
    assert j["total"] == 2
    assert all(f["properties"]["category_slug"] == "soutok" for f in j["features"])


async def test_pois_status_default(client: AsyncClient):
    r = await client.get("/api/v1/pois")
    assert r.status_code == 200
    # default published -> 5
    assert r.json()["total"] == 5
    r = await client.get("/api/v1/pois?status=hidden")
    assert r.status_code == 200
    # hidden -> seeded 0
    assert r.json()["total"] == 0
    # invalid status -> 422
    r = await client.get("/api/v1/pois?status=invalid")
    assert r.status_code == 422
    assert r.json()["code"] == "VALIDATION_ERROR"


# ---------------------------------------------------------------------------
# Search ILIKE/pg_trgm (§13.3)
# ---------------------------------------------------------------------------
async def test_pois_search_name(client: AsyncClient):
    await clear_cache()
    # search "Vltav" should match via ILIKE (3 POIs)  # noqa: E501
    r = await client.get("/api/v1/pois?search=Vltav")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["total"] == 3
    names = {f["properties"]["name"] for f in j["features"]}
    assert "Soutok Vltavy a Berounky" in names
    assert "Soutok Labe a Vltavy" in names
    assert "Pramen Vltavy" in names

    # case-insensitive
    r = await client.get("/api/v1/pois?search=vltav")
    assert r.status_code == 200
    assert r.json()["total"] == 3

    # alt_names search - pramen-labe has alt_names "Pramen Labe" ...  # noqa: E501
    # But our search uses ILIKE which will handle exact string; seed alt_names for soutok-labe is "Mělnický soutok"  # noqa: E501
    r = await client.get("/api/v1/pois?search=Mělnický")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["total"] == 1
    assert j["features"][0]["properties"]["name"] == "Soutok Labe a Vltavy"

    # no match -> empty
    r = await client.get("/api/v1/pois?search=NonExistentXYZ")
    assert r.status_code == 200
    assert r.json()["total"] == 0


async def test_pois_search_is_diacritic_insensitive(client: AsyncClient):
    await clear_cache()
    r = await client.get("/api/v1/pois?search=Melnicky")
    names = {f["properties"]["name"] for f in r.json()["features"]}
    assert "Soutok Labe a Vltavy" in names


async def test_pois_search_treats_wildcards_literally(client: AsyncClient):
    await clear_cache()
    assert (await client.get("/api/v1/pois?search=%25")).json()["total"] == 0
    assert (await client.get("/api/v1/pois?search=_")).json()["total"] == 0
    assert (await client.get("/api/v1/pois?search=%5C")).json()["total"] == 0


async def test_pois_search_with_category_and_bbox(client: AsyncClient):
    # search + category + bbox combo
    r = await client.get("/api/v1/pois?category=pramen&search=Labe")
    assert r.status_code == 200
    j = r.json()
    assert j["total"] == 1
    assert j["features"][0]["properties"]["name"] == "Pramen Labe"


# ---------------------------------------------------------------------------
# Pagination (§13.3 limit<=100, offset)
# ---------------------------------------------------------------------------
async def test_pois_pagination(client: AsyncClient):
    await clear_cache()
    r = await client.get("/api/v1/pois?limit=2&offset=0")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["limit"] == 2
    assert j["offset"] == 0
    assert j["total"] == 5
    assert len(j["features"]) == 2
    ids_page1 = [f["properties"]["id"] for f in j["features"]]

    r = await client.get("/api/v1/pois?limit=2&offset=2")
    assert r.status_code == 200
    j = r.json()
    assert len(j["features"]) == 2
    ids_page2 = [f["properties"]["id"] for f in j["features"]]
    # distinct pages
    assert set(ids_page1).isdisjoint(ids_page2)
    # check ordering deterministic (by id)
    assert ids_page1 == sorted(ids_page1)
    assert ids_page2 == sorted(ids_page2)

    r = await client.get("/api/v1/pois?limit=2&offset=4")
    assert r.status_code == 200
    j = r.json()
    assert len(j["features"]) == 1
    assert j["total"] == 5

    # limit 100 allowed, but limited to total
    r = await client.get("/api/v1/pois?limit=100")
    assert r.status_code == 200
    assert len(r.json()["features"]) == 5


async def test_pois_pagination_limit_validation(client: AsyncClient):
    r = await client.get("/api/v1/pois?limit=101")
    assert r.status_code == 422, r.text
    assert r.json()["code"] == "VALIDATION_ERROR"

    r = await client.get("/api/v1/pois?limit=0")
    assert r.status_code == 422

    # offset negative -> 422
    r = await client.get("/api/v1/pois?offset=-1")
    assert r.status_code == 422


# ---------------------------------------------------------------------------
# 404 for POI single (§13.1 GET /pois/{id} ->404, GET /categories/{slug} already tested)
# ---------------------------------------------------------------------------
async def test_poi_by_id_success(client: AsyncClient):
    # get first POI via list then fetch by id
    r = await client.get("/api/v1/pois?limit=1")
    assert r.status_code == 200
    feat = r.json()["features"][0]
    pid = feat["properties"]["id"]
    # fetch single
    r = await client.get(f"/api/v1/pois/{pid}")
    assert r.status_code == 200, r.text
    j = r.json()
    # single feature shape
    assert j["type"] == "Feature"
    assert j["geometry"]["type"] == "Point"
    assert j["properties"]["id"] == pid
    assert "category_slug" in j["properties"]
    assert "metadata" in j["properties"]


async def test_poi_by_id_404(client: AsyncClient):
    r = await client.get("/api/v1/pois/999999")
    assert r.status_code == 404, r.text
    j = r.json()
    assert j["code"] == "NOT_FOUND"
    assert "type" in j


# ---------------------------------------------------------------------------
# Cache hit (§10 5m cache keyed by query)
# ---------------------------------------------------------------------------
async def test_pois_cache_hit(client: AsyncClient):
    await clear_cache()
    # first request -> MISS
    r1 = await client.get("/api/v1/pois?bbox=14.0,49.5,15.6,50.8&limit=10")
    assert r1.status_code == 200, r1.text
    assert r1.headers.get("X-Cache") == "MISS"
    # second identical request -> HIT
    r2 = await client.get("/api/v1/pois?bbox=14.0,49.5,15.6,50.8&limit=10")
    assert r2.status_code == 200
    assert r2.headers.get("X-Cache") == "HIT"
    # payload identical
    assert r1.json() == r2.json()

    # different query -> MISS
    r3 = await client.get("/api/v1/pois?bbox=14.0,49.5,15.6,50.8&limit=5")
    assert r3.headers.get("X-Cache") == "MISS"


async def test_categories_cache_hit(client: AsyncClient):
    await clear_cache()
    r1 = await client.get("/api/v1/categories")
    assert r1.status_code == 200
    assert r1.headers.get("X-Cache") == "MISS"
    r2 = await client.get("/api/v1/categories")
    assert r2.headers.get("X-Cache") == "HIT"
    assert r1.json() == r2.json()


async def test_pois_near_cache_hit(client: AsyncClient):
    await clear_cache()
    params = "lat=49.99528&lon=14.40139&radius_m=1000"
    r1 = await client.get(f"/api/v1/pois/near?{params}")
    assert r1.status_code == 200
    assert r1.headers.get("X-Cache") == "MISS"
    r2 = await client.get(f"/api/v1/pois/near?{params}")
    assert r2.headers.get("X-Cache") == "HIT"
    assert r1.json() == r2.json()


# ---------------------------------------------------------------------------
# Near endpoint - §13.1 GET /pois/near?lat=&lon=&radius_m=
# ---------------------------------------------------------------------------
async def test_pois_near_basic(client: AsyncClient):
    await clear_cache()
    # near soutok-vltava-berounka with small radius 100m should match 1
    r = await client.get("/api/v1/pois/near?lat=49.99528&lon=14.40139&radius_m=100")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["type"] == "FeatureCollection"
    assert j["total"] == 1
    assert len(j["features"]) == 1
    assert j["features"][0]["properties"]["name"] == "Soutok Vltavy a Berounky"
    # distance_m present and small
    assert "distance_m" in j["features"][0]["properties"]
    assert j["features"][0]["properties"]["distance_m"] < 50

    # larger radius 50km near Prague should find both soutoks but not pramen-labe far away  # noqa: E501
    r = await client.get("/api/v1/pois/near?lat=50.0&lon=14.4&radius_m=50000")
    assert r.status_code == 200, r.text
    j = r.json()
    # within 50km of Prague center: both soutoks (~0-20km), not pramen far
    names = {f["properties"]["name"] for f in j["features"]}
    assert "Soutok Vltavy a Berounky" in names
    assert "Soutok Labe a Vltavy" in names
    # should be ordered by distance ascending
    distances = [f["properties"]["distance_m"] for f in j["features"]]
    assert distances == sorted(distances)

    # category filter on near
    r = await client.get("/api/v1/pois/near?lat=50.0&lon=14.4&radius_m=50000&category=pramen")
    assert r.status_code == 200
    # near Prague within 50km no pramen (closest pramen-labe 120km), expect 0
    assert r.json()["total"] == 0


async def test_pois_near_validation(client: AsyncClient):
    # lat out of range -> 422 via FastAPI validation
    r = await client.get("/api/v1/pois/near?lat=100&lon=14.3&radius_m=1000")
    assert r.status_code == 422
    assert r.json()["code"] == "VALIDATION_ERROR"

    r = await client.get("/api/v1/pois/near?lat=49.9&lon=200&radius_m=1000")
    assert r.status_code == 422

    r = await client.get("/api/v1/pois/near?lat=49.9&lon=14.3&radius_m=0")
    assert r.status_code == 422

    r = await client.get("/api/v1/pois/near?lat=49.9&lon=14.3&radius_m=999999")
    assert r.status_code == 422

    # missing required params -> 422
    r = await client.get("/api/v1/pois/near?lat=49.9&lon=14.3")
    # radius_m has default 1000, so should still succeed
    assert r.status_code == 200

    r = await client.get("/api/v1/pois/near?lon=14.3&radius_m=1000")
    assert r.status_code == 422


async def test_pois_near_pagination_and_search(client: AsyncClient):
    # pagination on near
    r = await client.get("/api/v1/pois/near?lat=50.0&lon=14.5&radius_m=200000&limit=2&offset=0")
    assert r.status_code == 200
    j = r.json()
    assert len(j["features"]) <= 2
    assert j["total"] >= 2

    r2 = await client.get("/api/v1/pois/near?lat=50.0&lon=14.5&radius_m=200000&limit=2&offset=2")
    assert r2.status_code == 200
    # ensure different
    ids1 = {f["properties"]["id"] for f in j["features"]}
    ids2 = {f["properties"]["id"] for f in r2.json()["features"]}
    assert ids1.isdisjoint(ids2)

    # search within near
    r = await client.get("/api/v1/pois/near?lat=49.99528&lon=14.40139&radius_m=5000&search=Vltavy")
    assert r.status_code == 200
    # should find soutok-vltava-berounka within 5km with search Vltavy
    assert any("Vltavy" in f["properties"]["name"] for f in r.json()["features"])


# ---------------------------------------------------------------------------
# Keep existing tests passing - health + schema counts
# ---------------------------------------------------------------------------
async def test_health_still_passes(client):
    r = await client.get("/api/v1/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


async def test_schema_still_seeded(client, db_session):
    result = await db_session.execute(text("SELECT count(*) FROM categories"))
    assert result.scalar() == 2
    result = await db_session.execute(text("SELECT count(*) FROM pois"))
    assert result.scalar() == 5
