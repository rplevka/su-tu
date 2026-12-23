"""Admin staging/publish tests - §6.4, §13.1, §14, §5.2, §5.4, §16 (§17 pytest+httpx)."""

import json
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text

pytestmark = pytest.mark.asyncio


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


def _unique_email(prefix="admin") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"


async def _register(client: AsyncClient, email: str, password: str = "password123"):
    return await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "display_name": "AdminTester"},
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


async def _insert_staging(
    db_session,
    name: str,
    lon: float = 14.5,
    lat: float = 50.0,
    category_slug: str = "soutok",
    status: str = "pending",
    metadata: dict | None = None,
):
    if metadata is None:
        metadata = {"river_a": "Vltava", "river_b": "Berounka"}
    wkt = f"SRID=4326;POINT({lon} {lat})"
    result = await db_session.execute(
        text(
            """
            INSERT INTO staging_pois
              (category_slug, name, geom, source, source_id, confidence, metadata, status)
            VALUES
              (:slug, :name, ST_GeogFromText(:wkt), 'osm', :sid, 'high',
               CAST(:meta AS jsonb), :status)
            RETURNING id
            """
        ),
        {
            "slug": category_slug,
            "name": name,
            "wkt": wkt,
            "sid": f"test:{uuid.uuid4().hex[:8]}",
            "meta": json.dumps(metadata),
            "status": status,
        },
    )
    sid = int(result.scalar() or 0)
    await db_session.commit()
    return sid


async def _cleanup_staging(db_session, staging_id: int):
    await db_session.execute(text("DELETE FROM staging_pois WHERE id=:i"), {"i": staging_id})
    await db_session.commit()


async def _cleanup_poi(db_session, poi_id: int):
    await db_session.execute(text("DELETE FROM visits WHERE poi_id=:i"), {"i": poi_id})
    await db_session.execute(text("DELETE FROM pois WHERE id=:i"), {"i": poi_id})
    await db_session.commit()


# ---------------------------------------------------------------------------
# Auth: 401 unauth, 403 non-admin (§13.1 Admin role=admin)
# ---------------------------------------------------------------------------
async def test_admin_requires_auth(client: AsyncClient):
    r = await client.get("/api/v1/admin/staging")
    assert r.status_code == 401, r.text
    assert r.json()["code"] == "UNAUTHORIZED"

    r = await client.get("/api/v1/admin/staging/candidates")
    assert r.status_code == 401, r.text

    r = await client.patch("/api/v1/admin/staging/1", json={"action": "reject"})
    assert r.status_code == 401, r.text
    assert r.json()["code"] == "UNAUTHORIZED"

    r = await client.patch("/api/v1/admin/pois/1", json={"status": "hidden"})
    assert r.status_code == 401, r.text

    r = await client.patch("/api/v1/admin/categories/soutok", json={"config": {}})
    assert r.status_code == 401, r.text


async def test_admin_forbidden_for_user(client: AsyncClient):
    token, _ = await _make_user_token(client)
    headers = {"Authorization": f"Bearer {token}"}
    r = await client.get("/api/v1/admin/staging", headers=headers)
    assert r.status_code == 403, r.text
    j = r.json()
    assert j["code"] == "FORBIDDEN"
    assert "type" in j
    assert "title" in j
    assert "detail" in j

    r = await client.get("/api/v1/admin/staging/candidates", headers=headers)
    assert r.status_code == 403, r.text

    r = await client.patch(
        "/api/v1/admin/staging/1", headers=headers, json={"action": "reject"}
    )
    assert r.status_code == 403, r.text
    assert r.json()["code"] == "FORBIDDEN"

    r = await client.patch(
        "/api/v1/admin/pois/1", headers=headers, json={"status": "hidden"}
    )
    assert r.status_code == 403

    r = await client.patch(
        "/api/v1/admin/categories/soutok", headers=headers, json={"config": {}}
    )
    assert r.status_code == 403


# ---------------------------------------------------------------------------
# GET /admin/staging list with status, limit, offset
# ---------------------------------------------------------------------------
async def test_admin_staging_list(client: AsyncClient, db_session):
    await clear_cache()
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    suffix = uuid.uuid4().hex[:6]
    s1 = await _insert_staging(db_session, f"Staging List Á {suffix}", lon=14.51, lat=50.01)
    s2 = await _insert_staging(db_session, f"Staging List B {suffix}", lon=14.52, lat=50.02)
    s3 = await _insert_staging(
        db_session, f"Staging List C {suffix}", lon=14.53, lat=50.03, status="rejected"
    )
    try:
        r = await client.get("/api/v1/admin/staging?status=pending", headers=headers)
        assert r.status_code == 200, r.text
        j = r.json()
        assert "items" in j and "total" in j
        ids = {item["id"] for item in j["items"]}
        assert s1 in ids
        assert s2 in ids
        assert s3 not in ids

        r = await client.get(
            "/api/v1/admin/staging?status=pending&limit=1&offset=0", headers=headers
        )
        assert r.status_code == 200
        assert len(r.json()["items"]) == 1

        # name filter is case-insensitive and matches substring
        r = await client.get(
            "/api/v1/admin/staging",
            headers=headers,
            params={"status": "pending", "name": f"list a {suffix}"},
        )
        assert r.status_code == 200, r.text
        filtered = r.json()
        filtered_ids = {item["id"] for item in filtered["items"]}
        assert s1 in filtered_ids
        assert s2 not in filtered_ids
        assert filtered["total"] == 1

        # admin map candidate endpoint returns compact pending points only
        r = await client.get("/api/v1/admin/staging/candidates", headers=headers)
        assert r.status_code == 200, r.text
        candidates = r.json()
        candidate_by_id = {item["id"]: item for item in candidates["items"]}
        assert s1 in candidate_by_id
        assert s2 in candidate_by_id
        assert s3 not in candidate_by_id
        assert candidates["total"] == len(candidates["items"])
        candidate = candidate_by_id[s1]
        assert candidate["name"] == f"Staging List Á {suffix}"
        assert candidate["lon"] == pytest.approx(14.51)
        assert candidate["lat"] == pytest.approx(50.01)
        assert "metadata" not in candidate

        r = await client.get("/api/v1/admin/staging?status=rejected", headers=headers)
        assert r.status_code == 200
        ids_rej = {item["id"] for item in r.json()["items"]}
        assert s3 in ids_rej

        # limit validation
        r = await client.get("/api/v1/admin/staging?status=pending&limit=101", headers=headers)
        assert r.status_code == 422, r.text
        assert r.json()["code"] == "VALIDATION_ERROR"

        # invalid status
        r = await client.get("/api/v1/admin/staging?status=unknown", headers=headers)
        assert r.status_code == 422
    finally:
        await _cleanup_staging(db_session, s1)
        await _cleanup_staging(db_session, s2)
        await _cleanup_staging(db_session, s3)
        await clear_cache()


# ---------------------------------------------------------------------------
# Approve creates poi visible in GET /pois
# ---------------------------------------------------------------------------
async def test_admin_approve_creates_poi(client: AsyncClient, db_session):
    await clear_cache()
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    suffix = uuid.uuid4().hex[:6]
    name = f"Approve Test Soutok {suffix}"
    sid = await _insert_staging(db_session, name, lon=14.60, lat=50.10)
    poi_id = None
    try:
        # Prime cache to verify invalidation on publish
        r = await client.get("/api/v1/pois?search=Approve%20Test")
        assert r.status_code == 200
        assert r.headers.get("X-Cache") == "MISS"
        r = await client.get("/api/v1/pois?search=Approve%20Test")
        assert r.headers.get("X-Cache") == "HIT"

        r = await client.patch(
            f"/api/v1/admin/staging/{sid}", headers=headers, json={"action": "approve"}
        )
        assert r.status_code == 201, r.text
        j = r.json()
        assert j["staging"]["status"] == "approved"
        assert "poi" in j
        poi_id = j["poi"]["id"]
        assert j["poi"]["status"] == "published"
        assert j["poi"]["category_slug"] == "soutok"

        # Visible in GET /pois after cache invalidation
        r = await client.get(f"/api/v1/pois?search={suffix}")
        assert r.status_code == 200, r.text
        assert r.headers.get("X-Cache") == "MISS"
        names = [f["properties"]["name"] for f in r.json()["features"]]
        assert name in names

        # Second approve conflicts
        r = await client.patch(
            f"/api/v1/admin/staging/{sid}", headers=headers, json={"action": "approve"}
        )
        assert r.status_code == 409, r.text

        # DB check published status
        result = await db_session.execute(
            text("SELECT slug, status FROM pois WHERE id=:i"), {"i": poi_id}
        )
        row = result.fetchone()
        assert row is not None
        assert row[1] == "published"
    finally:
        if poi_id is not None:
            await _cleanup_poi(db_session, poi_id)
        await _cleanup_staging(db_session, sid)
        await clear_cache()


async def test_admin_approve_validates_category_and_coords(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    suffix = uuid.uuid4().hex[:6]
    sid = await _insert_staging(
        db_session, f"Bad Category {suffix}", category_slug="unknown-cat-xyz"
    )
    try:
        r = await client.patch(
            f"/api/v1/admin/staging/{sid}", headers=headers, json={"action": "approve"}
        )
        assert r.status_code == 422, r.text
        assert r.json()["code"] == "VALIDATION_ERROR"
    finally:
        await _cleanup_staging(db_session, sid)

    # Invalid lon via pydantic gives 422
    sid2 = await _insert_staging(db_session, f"Bad Coords {suffix}")
    try:
        r = await client.patch(
            f"/api/v1/admin/staging/{sid2}",
            headers=headers,
            json={"action": "move", "lon": 200, "lat": 50},
        )
        assert r.status_code == 422, r.text
    finally:
        await _cleanup_staging(db_session, sid2)

    # Approve 404
    r = await client.patch(
        "/api/v1/admin/staging/999999", headers=headers, json={"action": "approve"}
    )
    assert r.status_code == 404
    assert r.json()["code"] == "NOT_FOUND"


async def test_admin_approve_with_new_position(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    suffix = uuid.uuid4().hex[:6]
    sid = await _insert_staging(
        db_session, f"Approve Moved {suffix}", lon=14.60, lat=50.10
    )
    poi_id = None
    try:
        r = await client.patch(
            f"/api/v1/admin/staging/{sid}",
            headers=headers,
            json={"action": "approve", "lon": 14.61, "lat": 50.11},
        )
        assert r.status_code == 201, r.text
        poi = r.json()["poi"]
        poi_id = poi["id"]
        assert poi["lon"] == pytest.approx(14.61)
        assert poi["lat"] == pytest.approx(50.11)
        result = await db_session.execute(
            text("SELECT ST_X(geom::geometry), ST_Y(geom::geometry) FROM pois WHERE id=:i"),
            {"i": poi_id},
        )
        row = result.fetchone()
        assert row is not None
        assert row[0] == pytest.approx(14.61)
        assert row[1] == pytest.approx(50.11)
    finally:
        if poi_id is not None:
            await _cleanup_poi(db_session, poi_id)
        await _cleanup_staging(db_session, sid)
        await clear_cache()


# ---------------------------------------------------------------------------
# Reject sets rejected
# ---------------------------------------------------------------------------
async def test_admin_reject(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    suffix = uuid.uuid4().hex[:6]
    sid = await _insert_staging(db_session, f"Reject Me {suffix}")
    try:
        r = await client.patch(
            f"/api/v1/admin/staging/{sid}",
            headers=headers,
            json={"action": "reject", "reason": "duplicate"},
        )
        assert r.status_code == 200, r.text
        assert r.json()["staging"]["status"] == "rejected"
        assert r.json()["staging"]["reason"] == "duplicate"
    finally:
        await _cleanup_staging(db_session, sid)


# ---------------------------------------------------------------------------
# Move updates ST_AsText(geom) for staging
# ---------------------------------------------------------------------------
async def test_admin_staging_move_updates_geom(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    suffix = uuid.uuid4().hex[:6]
    sid = await _insert_staging(db_session, f"Move Me {suffix}", lon=14.50, lat=50.00)
    try:
        r = await client.patch(
            f"/api/v1/admin/staging/{sid}",
            headers=headers,
            json={"action": "move", "lon": 14.61, "lat": 50.11},
        )
        assert r.status_code == 200, r.text
        # Response must carry new coords, not stale identity map values
        assert r.json()["staging"]["lon"] == 14.61
        assert r.json()["staging"]["lat"] == 50.11
        result = await db_session.execute(
            text("SELECT ST_AsText(geom) FROM staging_pois WHERE id=:i"), {"i": sid}
        )
        wkt = result.scalar()
        assert wkt is not None
        assert "14.61" in wkt and "50.11" in wkt

        # Move without coords fails
        r = await client.patch(
            f"/api/v1/admin/staging/{sid}", headers=headers, json={"action": "move"}
        )
        assert r.status_code == 422, r.text
    finally:
        await _cleanup_staging(db_session, sid)


# ---------------------------------------------------------------------------
# PATCH /admin/pois move pin, hide removes from published, visits intact §5.4
# ---------------------------------------------------------------------------
async def test_admin_poi_move_hide_and_visits_intact(client: AsyncClient, db_session):
    import datetime

    await clear_cache()
    admin_token, _ = await _make_admin(client, db_session)
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    user_token, _ = await _make_user_token(client)
    user_headers = {"Authorization": f"Bearer {user_token}"}
    suffix = uuid.uuid4().hex[:6]
    name = f"Poi Move Hide {suffix}"
    sid = await _insert_staging(db_session, name, lon=14.70, lat=50.20)
    poi_id = None
    try:
        r = await client.patch(
            f"/api/v1/admin/staging/{sid}", headers=admin_headers, json={"action": "approve"}
        )
        assert r.status_code == 201, r.text
        poi_id = r.json()["poi"]["id"]

        # Move pin
        r = await client.patch(
            f"/api/v1/admin/pois/{poi_id}",
            headers=admin_headers,
            json={"lon": 14.71, "lat": 50.21},
        )
        assert r.status_code == 200, r.text
        # Response must carry new coords
        assert r.json()["poi"]["lon"] == 14.71
        assert r.json()["poi"]["lat"] == 50.21
        result = await db_session.execute(
            text("SELECT ST_AsText(geom) FROM pois WHERE id=:i"), {"i": poi_id}
        )
        wkt = result.scalar()
        assert wkt is not None
        assert "14.71" in wkt and "50.21" in wkt

        # Visit the moved poi at its new location
        now_iso = datetime.datetime.now(datetime.UTC).isoformat()
        r = await client.post(
            "/api/v1/visits",
            headers=user_headers,
            json={
                "poi_id": poi_id,
                "lat": 50.21,
                "lon": 14.71,
                "accuracy": 5,
                "timestamp": now_iso,
                "client_uuid": str(uuid.uuid4()),
            },
        )
        assert r.status_code == 200, r.text
        visit_id = r.json()["id"]

        # Hide removes from published
        r = await client.patch(
            f"/api/v1/admin/pois/{poi_id}", headers=admin_headers, json={"status": "hidden"}
        )
        assert r.status_code == 200, r.text
        assert r.json()["poi"]["status"] == "hidden"

        r = await client.get(f"/api/v1/pois?search={suffix}")
        assert r.status_code == 200
        assert r.json()["total"] == 0

        r = await client.get(f"/api/v1/pois?search={suffix}&status=hidden")
        assert r.status_code == 200
        assert r.json()["total"] == 1

        # Visits intact per §5.4
        result = await db_session.execute(
            text("SELECT count(*) FROM visits WHERE id=:v AND poi_id=:p"),
            {"v": visit_id, "p": poi_id},
        )
        assert result.scalar() == 1
        r = await client.get("/api/v1/visits/me", headers=user_headers)
        assert r.status_code == 200
        assert any(v["poi_id"] == poi_id for v in r.json())

        # Invalid status
        r = await client.patch(
            f"/api/v1/admin/pois/{poi_id}", headers=admin_headers, json={"status": "bogus"}
        )
        assert r.status_code == 422, r.text

        # 404
        r = await client.patch(
            "/api/v1/admin/pois/999999", headers=admin_headers, json={"status": "hidden"}
        )
        assert r.status_code == 404
    finally:
        if poi_id is not None:
            await _cleanup_poi(db_session, poi_id)
        await _cleanup_staging(db_session, sid)
        await clear_cache()


async def test_admin_poi_metadata_edit(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    suffix = uuid.uuid4().hex[:6]
    name = f"Poi Meta {suffix}"
    sid = await _insert_staging(db_session, name, lon=14.72, lat=50.22)
    poi_id = None
    try:
        r = await client.patch(
            f"/api/v1/admin/staging/{sid}", headers=headers, json={"action": "approve"}
        )
        assert r.status_code == 201, r.text
        poi_id = r.json()["poi"]["id"]
        new_meta = {"river_a": "Vltava", "river_b": "Berounka", "note": "edited"}
        r = await client.patch(
            f"/api/v1/admin/pois/{poi_id}", headers=headers, json={"metadata": new_meta}
        )
        assert r.status_code == 200, r.text
        assert r.json()["poi"]["metadata"]["note"] == "edited"
    finally:
        if poi_id is not None:
            await _cleanup_poi(db_session, poi_id)
        await _cleanup_staging(db_session, sid)
        await clear_cache()


# ---------------------------------------------------------------------------
# PATCH /admin/categories/{slug} changes validation §5.2
# ---------------------------------------------------------------------------
async def test_admin_category_patch_changes_validation(client: AsyncClient, db_session):
    import datetime

    await clear_cache()
    # Save original config
    result = await db_session.execute(
        text("SELECT config FROM categories WHERE slug='pramen'")
    )
    original = result.scalar()
    assert isinstance(original, dict)
    original_radius = original.get("default_radius_m")
    assert original_radius == 30

    admin_token, _ = await _make_admin(client, db_session)
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    try:
        # Widen radius to 5000m without migration
        r = await client.patch(
            "/api/v1/admin/categories/pramen",
            headers=admin_headers,
            json={"config": {"default_radius_m": 5000}},
        )
        assert r.status_code == 200, r.text
        assert r.json()["config"]["default_radius_m"] == 5000

        # Verify GET reflects change
        r = await client.get("/api/v1/categories/pramen")
        assert r.status_code == 200
        assert r.json()["config"]["default_radius_m"] == 5000

        # Validation now allows far visit: pramen-labe at 50.7743,15.5381
        # 1km away would fail with 30m but passes with 5000m
        user_token, user_email = await _make_user_token(client)
        user_headers = {"Authorization": f"Bearer {user_token}"}
        result = await db_session.execute(
            text("SELECT id FROM pois WHERE slug='pramen-labe'")
        )
        pramen_id = int(result.scalar() or 0)
        assert pramen_id > 0
        now_iso = datetime.datetime.now(datetime.UTC).isoformat()
        r = await client.post(
            "/api/v1/visits",
            headers=user_headers,
            json={
                "poi_id": pramen_id,
                "lat": 50.7843,
                "lon": 15.5381,
                "accuracy": 5,
                "timestamp": now_iso,
                "client_uuid": str(uuid.uuid4()),
            },
        )
        # 0.01 deg lat is about 1110m, within 5000m so should succeed
        assert r.status_code == 200, r.text
        assert r.json()["was_already_collected"] is False
        # Cleanup only this test user's visit to avoid polluting other tests
        await db_session.execute(
            text(
                "DELETE FROM visits WHERE poi_id=:p AND user_id="
                "(SELECT id FROM users WHERE email=:e)"
            ),
            {"p": pramen_id, "e": user_email.lower()},
        )
        # Only delete visits of this test user to avoid wiping others
        await db_session.commit()
    finally:
        # Restore original config
        await db_session.execute(
            text("UPDATE categories SET config = CAST(:c AS jsonb) WHERE slug='pramen'"),
            {"c": json.dumps(original)},
        )
        await db_session.commit()
        await clear_cache()
    # Verify restored
    r = await client.get("/api/v1/categories/pramen")
    assert r.json()["config"]["default_radius_m"] == 30


async def test_admin_category_404(client: AsyncClient, db_session):
    token, _ = await _make_admin(client, db_session)
    headers = {"Authorization": f"Bearer {token}"}
    r = await client.patch(
        "/api/v1/admin/categories/unknown-slug", headers=headers, json={"config": {}}
    )
    assert r.status_code == 404
    assert r.json()["code"] == "NOT_FOUND"
