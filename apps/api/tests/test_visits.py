"""Visit write API tests - §11.1, §13.1, §13.2, §8.3, §8.4, §5.2 (§17 pytest+httpx)."""

import datetime
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text

pytestmark = pytest.mark.asyncio


def _unique_email() -> str:
    return f"visits_{uuid.uuid4().hex[:8]}@example.com"


async def _register_and_login(client: AsyncClient, email: str | None = None):
    if email is None:
        email = _unique_email()
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": "VisitTester"},
    )
    assert r.status_code == 201, r.text
    r = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": "password123"}
    )
    assert r.status_code == 200, r.text
    data = r.json()
    access = data.get("access_token") or data.get("access")
    assert access
    return access, email


async def _get_poi_ids(client: AsyncClient, db_session):
    # Use DB to get known IDs for taxonomy data-driven check
    result = await db_session.execute(text("SELECT id, slug FROM pois ORDER BY id"))
    rows = result.all()
    by_slug = {slug: pid for pid, slug in rows}
    return by_slug


def _now_iso():
    return datetime.datetime.now(datetime.UTC).isoformat()


# ---------------------------------------------------------------------------
# Auth required
# ---------------------------------------------------------------------------
async def test_visits_auth_required_post(client: AsyncClient):
    payload = {
        "poi_id": 1,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload)
    assert r.status_code == 401, r.text
    j = r.json()
    assert j["code"] == "UNAUTHORIZED"


async def test_visits_auth_required_get(client: AsyncClient):
    r = await client.get("/api/v1/visits/me")
    assert r.status_code == 401, r.text
    assert r.json()["code"] == "UNAUTHORIZED"


# ---------------------------------------------------------------------------
# Success - soutok 50m, pramen 30m data-driven (§5.2, §11.1)
# ---------------------------------------------------------------------------
async def test_visit_success_soutok(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["poi_id"] == soutok_id
    assert j["was_already_collected"] is False
    assert "id" in j
    assert "distance_m" in j
    assert j["distance_m"] == pytest.approx(0, abs=1)
    assert "visited_at" in j


async def test_visit_success_pramen(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    pramen_id = ids["pramen-labe"]
    payload = {
        "poi_id": pramen_id,
        "lat": 50.7743,
        "lon": 15.5381,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["was_already_collected"] is False


# ---------------------------------------------------------------------------
# Too far - ST_Distance > category.default_radius_m
# ---------------------------------------------------------------------------
async def test_visit_too_far_soutok(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    # 1km away ~0.01 deg lat >50m
    payload = {
        "poi_id": soutok_id,
        "lat": 50.0,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 400, r.text
    j = r.json()
    assert j["code"] == "TOO_FAR"
    assert j["type"] == "https://su-tu.cz/errors/too_far"
    assert "title" in j and "detail" in j
    assert "m away" in j["detail"].lower() or "too far" in j["detail"].lower()


async def test_visit_too_far_pramen(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    pramen_id = ids["pramen-labe"]
    # pramen radius 30, offset 0.001 deg ~111m >30
    payload = {
        "poi_id": pramen_id,
        "lat": 50.7753,
        "lon": 15.5381,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 400, r.text
    assert r.json()["code"] == "TOO_FAR"
    # ensure problem+json media type? FastAPI may not set, but check code
    assert r.json()["title"] == "Too far from POI"


# ---------------------------------------------------------------------------
# Bad accuracy - accuracy > max_accuracy_m (50)
# ---------------------------------------------------------------------------
async def test_visit_bad_accuracy(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    pramen_id = ids["pramen-labe"]
    payload = {
        "poi_id": pramen_id,
        "lat": 50.7743,
        "lon": 15.5381,
        "accuracy": 100,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 400, r.text
    j = r.json()
    assert j["code"] == "BAD_ACCURACY"
    assert j["type"] == "https://su-tu.cz/errors/bad_accuracy"
    assert "accuracy" in j["detail"].lower()


# ---------------------------------------------------------------------------
# Stale fix - abs(now - fix.timestamp) > max_age_seconds (300)
# ---------------------------------------------------------------------------
async def test_visit_stale_fix_old(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    stale = (datetime.datetime.now(datetime.UTC) - datetime.timedelta(seconds=600)).isoformat()
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": stale,
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 400, r.text
    j = r.json()
    assert j["code"] == "STALE_FIX"
    assert j["type"] == "https://su-tu.cz/errors/stale_fix"


async def test_visit_stale_fix_future(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    future = (datetime.datetime.now(datetime.UTC) + datetime.timedelta(seconds=600)).isoformat()
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": future,
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 400, r.text
    assert r.json()["code"] == "STALE_FIX"


async def test_visit_offline_replay_accepts_old_fix(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    captured = datetime.datetime.now(datetime.UTC) - datetime.timedelta(hours=2)
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": captured.isoformat(),
        "client_uuid": str(uuid.uuid4()),
        "offline": True,
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["poi_id"] == soutok_id
    assert j["was_already_collected"] is False
    visited = datetime.datetime.fromisoformat(j["visited_at"])
    assert abs((visited - captured).total_seconds()) < 2


async def test_visit_offline_replay_rejects_too_old_fix(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    old = (datetime.datetime.now(datetime.UTC) - datetime.timedelta(days=8)).isoformat()
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": old,
        "client_uuid": str(uuid.uuid4()),
        "offline": True,
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 400, r.text
    assert r.json()["code"] == "STALE_FIX"


async def test_visit_offline_requires_client_uuid(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "offline": True,
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 422, r.text


# ---------------------------------------------------------------------------
# Cooldown plus client_uuid idempotency - §13.1, §13.2
# ---------------------------------------------------------------------------
async def test_visit_same_poi_cooldown_and_uuid_idempotent(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-labe-vltava"]
    payload = {
        "poi_id": soutok_id,
        "lat": 50.3489,
        "lon": 14.4745,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r1 = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r1.status_code == 200, r1.text
    j1 = r1.json()
    assert j1["was_already_collected"] is False
    assert j1["visit_rank"] is not None
    assert j1["visit_rank"] >= 1
    assert j1["points_awarded"] > 0
    # second with a different uuid but the same poi is a revisit inside cooldown
    payload_new_uuid = dict(payload)
    payload_new_uuid["client_uuid"] = str(uuid.uuid4())
    r2 = await client.post("/api/v1/visits", json=payload_new_uuid, headers=headers)
    assert r2.status_code == 409, r2.text
    assert r2.json()["code"] == "REVISIT_COOLDOWN"
    assert "next_revisit_at" in r2.json()
    # replay with the original uuid stays idempotent even with a far location
    payload_far = {
        "poi_id": soutok_id,
        "lat": 51.0,
        "lon": 14.0,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": payload["client_uuid"],
    }
    r3 = await client.post("/api/v1/visits", json=payload_far, headers=headers)
    assert r3.status_code == 200, r3.text
    assert r3.json()["was_already_collected"] is True
    assert r3.json()["id"] == j1["id"]
    assert r3.json()["points_awarded"] == j1["points_awarded"]


# ---------------------------------------------------------------------------
# Client_uuid replay - same uuid returns same visit (offline queue §13.2)
# ---------------------------------------------------------------------------
async def test_visit_client_uuid_replay(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    cu = str(uuid.uuid4())
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": cu,
    }
    r1 = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r1.status_code == 200, r1.text
    j1 = r1.json()
    # replay identical
    r2 = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r2.status_code == 200, r2.text
    j2 = r2.json()
    assert j2["id"] == j1["id"]
    assert j2["was_already_collected"] is True
    # replay same uuid but different payload (different poi) should still return original
    pramen_id = ids["pramen-labe"]
    payload_diff = {
        "poi_id": pramen_id,
        "lat": 50.7743,
        "lon": 15.5381,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": cu,
    }
    r3 = await client.post("/api/v1/visits", json=payload_diff, headers=headers)
    assert r3.status_code == 200, r3.text
    j3 = r3.json()
    # still returns original visit (soutok)
    assert j3["id"] == j1["id"]
    assert j3["poi_id"] == soutok_id


# ---------------------------------------------------------------------------
# Validation - lat/lon ranges §8.5 => 422, poi not found => 404
# ---------------------------------------------------------------------------
async def test_visit_invalid_lat_lon(client: AsyncClient):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    payload = {
        "poi_id": 1,
        "lat": 100,
        "lon": 14.0,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 422, r.text
    assert r.json()["code"] == "VALIDATION_ERROR"
    payload = {
        "poi_id": 1,
        "lat": 49.9,
        "lon": 200,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 422
    assert r.json()["code"] == "VALIDATION_ERROR"


async def test_visit_poi_not_found(client: AsyncClient):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    payload = {
        "poi_id": 999999,
        "lat": 49.9,
        "lon": 14.0,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 404, r.text
    assert r.json()["code"] == "NOT_FOUND"


# ---------------------------------------------------------------------------
# GET /visits/me - history + check collected
# ---------------------------------------------------------------------------
async def test_visits_me_history_and_check(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    pramen_id = ids["pramen-labe"]
    # create one visit
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 200
    visit_id = r.json()["id"]
    # history
    r = await client.get("/api/v1/visits/me", headers=headers)
    assert r.status_code == 200, r.text
    data = r.json()
    # data is list per implementation
    assert isinstance(data, list)
    assert len(data) == 1
    assert data[0]["poi_id"] == soutok_id
    assert data[0]["id"] == visit_id
    # check collected true
    r = await client.get(f"/api/v1/visits/me?poi_id={soutok_id}", headers=headers)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["collected"] is True
    assert j["visit"] is not None
    assert j["visit"]["poi_id"] == soutok_id
    # check collected false for not visited pramen
    r = await client.get(f"/api/v1/visits/me?poi_id={pramen_id}", headers=headers)
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["collected"] is False
    assert j["visit"] is None


async def test_visits_history_includes_poi_name_and_category(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    poi_id = ids["soutok-vltava-berounka"]
    payload = {
        "poi_id": poi_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    assert (await client.post("/api/v1/visits", json=payload, headers=headers)).status_code == 200
    row = (await client.get("/api/v1/visits/me", headers=headers)).json()[0]
    assert row["poi_name"] == "Soutok Vltavy a Berounky"
    assert row["poi_category_slug"] == "soutok"


# ---------------------------------------------------------------------------
# Keep existing tests passing - health + schema + pois
# ---------------------------------------------------------------------------
async def test_keep_schema_seeded(client, db_session):
    result = await db_session.execute(text("SELECT count(*) FROM categories"))
    assert result.scalar() == 2
    result = await db_session.execute(text("SELECT count(*) FROM pois"))
    assert result.scalar() == 5


async def test_keep_health(client):
    r = await client.get("/api/v1/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


async def test_keep_categories(client):
    r = await client.get("/api/v1/categories")
    assert r.status_code == 200
    assert len(r.json()) == 2


# ---------------------------------------------------------------------------
# DELETE /visits/{id} - undo own visit within 24h §13.1
# Local fixtures only, no external calls.
# ---------------------------------------------------------------------------
async def test_visit_delete_own_recent_success_soft_deletes_row(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 200, r.text
    visit_id = r.json()["id"]

    r = await client.delete(f"/api/v1/visits/{visit_id}", headers=headers)
    assert r.status_code == 200, r.text
    j = r.json()
    # returns the same visit shape
    assert j.get("id") == visit_id

    # row is kept and soft-deleted, never hard deleted
    result = await db_session.execute(
        text("SELECT deleted_at FROM visits WHERE id=:i"), {"i": visit_id}
    )
    deleted_at = result.scalar()
    assert deleted_at is not None

    # history no longer contains the visit
    r = await client.get("/api/v1/visits/me", headers=headers)
    assert r.status_code == 200, r.text
    history = r.json()
    assert isinstance(history, list)
    assert all(v["id"] != visit_id for v in history)


async def test_visit_delete_repeat_returns_not_found(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-labe-vltava"]
    payload = {
        "poi_id": soutok_id,
        "lat": 50.3489,
        "lon": 14.4745,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 200, r.text
    visit_id = r.json()["id"]

    r = await client.delete(f"/api/v1/visits/{visit_id}", headers=headers)
    assert r.status_code == 200, r.text

    r = await client.delete(f"/api/v1/visits/{visit_id}", headers=headers)
    assert r.status_code == 404, r.text
    assert r.json()["code"] == "NOT_FOUND"


async def test_visit_delete_foreign_returns_forbidden(client: AsyncClient, db_session):
    access_a, _ = await _register_and_login(client)
    headers_a = {"Authorization": f"Bearer {access_a}"}
    ids = await _get_poi_ids(client, db_session)
    soutok_id = ids["soutok-vltava-berounka"]
    payload = {
        "poi_id": soutok_id,
        "lat": 49.99528,
        "lon": 14.40139,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers_a)
    assert r.status_code == 200, r.text
    visit_id = r.json()["id"]

    access_b, _ = await _register_and_login(client)
    headers_b = {"Authorization": f"Bearer {access_b}"}
    r = await client.delete(f"/api/v1/visits/{visit_id}", headers=headers_b)
    assert r.status_code == 403, r.text
    assert r.json()["code"] == "FORBIDDEN"

    # foreign delete must not remove the row
    result = await db_session.execute(
        text("SELECT count(*) FROM visits WHERE id=:i"), {"i": visit_id}
    )
    assert result.scalar() == 1


async def test_visit_delete_expired_returns_expired(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    pramen_id = ids["pramen-labe"]
    payload = {
        "poi_id": pramen_id,
        "lat": 50.7743,
        "lon": 15.5381,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post("/api/v1/visits", json=payload, headers=headers)
    assert r.status_code == 200, r.text
    visit_id = r.json()["id"]

    # age the row beyond 24h with a local fixture update
    old = datetime.datetime.now(datetime.UTC) - datetime.timedelta(hours=25)
    await db_session.execute(
        text("UPDATE visits SET visited_at=:ts, created_at=:ts WHERE id=:i"),
        {"ts": old, "i": visit_id},
    )
    await db_session.commit()

    r = await client.delete(f"/api/v1/visits/{visit_id}", headers=headers)
    assert r.status_code == 410, r.text
    assert r.json()["code"] == "EXPIRED"

    # expired delete must not soft-delete the row
    result = await db_session.execute(
        text("SELECT deleted_at FROM visits WHERE id=:i"), {"i": visit_id}
    )
    assert result.scalar() is None
