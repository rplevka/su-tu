"""Admin users and submissions moderation tests (§13.1, §21)."""

import datetime
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text

pytestmark = pytest.mark.asyncio


def _unique_email(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"


async def _register_and_login(client: AsyncClient, email: str, display_name: str = "Tester"):
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": display_name},
    )
    assert r.status_code == 201, r.text
    r = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": "password123"}
    )
    assert r.status_code == 200, r.text
    data = r.json()
    return data.get("access_token") or data.get("access")


async def _make_admin(client: AsyncClient, db_session, email: str):
    token = await _register_and_login(client, email, "AdminTester")
    await db_session.execute(
        text("UPDATE users SET role='admin' WHERE email=:e"), {"e": email.lower()}
    )
    await db_session.commit()
    # Re-login so the access token resolves the updated role from DB (it already does).
    r = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": "password123"}
    )
    assert r.status_code == 200, r.text
    data = r.json()
    return data.get("access_token") or data.get("access")


async def _user_id(db_session, email: str) -> int:
    row = await db_session.execute(
        text("SELECT id FROM users WHERE email=:e"), {"e": email.lower()}
    )
    return int(row.scalar_one())


async def _create_visit(client: AsyncClient, db_session, token: str) -> tuple[int, int]:
    poi = await db_session.execute(
        text(
            "SELECT id, ST_Y(geom::geometry) AS lat, ST_X(geom::geometry) AS lon "
            "FROM pois WHERE status='published' ORDER BY id LIMIT 1"
        )
    )
    row = poi.one()
    payload = {
        "poi_id": int(row.id),
        "lat": float(row.lat),
        "lon": float(row.lon),
        "accuracy": 5,
        "timestamp": datetime.datetime.now(datetime.UTC).isoformat(),
        "client_uuid": str(uuid.uuid4()),
    }
    r = await client.post(
        "/api/v1/visits", json=payload, headers={"Authorization": f"Bearer {token}"}
    )
    assert r.status_code == 200, r.text
    return int(r.json()["id"]), int(row.id)


async def _cleanup_users(db_session, emails: list[str]):
    for email in emails:
        await db_session.execute(
            text("DELETE FROM users WHERE email=:e"), {"e": email.lower()}
        )
    await db_session.commit()


async def test_admin_user_and_submission_routes_require_admin(client: AsyncClient, db_session):
    email = _unique_email("normal")
    token = await _register_and_login(client, email)
    headers = {"Authorization": f"Bearer {token}"}
    try:
        r = await client.get("/api/v1/admin/users")
        assert r.status_code == 401, r.text
        assert r.json()["code"] == "UNAUTHORIZED"

        r = await client.get("/api/v1/admin/users", headers=headers)
        assert r.status_code == 403, r.text

        uid = await _user_id(db_session, email)
        r = await client.patch(
            f"/api/v1/admin/users/{uid}", json={"is_active": False}, headers=headers
        )
        assert r.status_code == 403, r.text

        r = await client.get(f"/api/v1/admin/users/{uid}/visits", headers=headers)
        assert r.status_code == 403, r.text

        r = await client.delete("/api/v1/admin/visits/1", headers=headers)
        assert r.status_code == 403, r.text
    finally:
        await _cleanup_users(db_session, [email])


async def test_admin_lists_users_with_search_and_stats(client: AsyncClient, db_session):
    admin_email = _unique_email("admin")
    user_email = _unique_email("visitor")
    admin_token = await _make_admin(client, db_session, admin_email)
    user_token = await _register_and_login(client, user_email, "Visitor One")
    headers = {"Authorization": f"Bearer {admin_token}"}
    try:
        visit_id, _ = await _create_visit(client, db_session, user_token)
        assert visit_id > 0
        uid = await _user_id(db_session, user_email)

        r = await client.get(
            "/api/v1/admin/users",
            params={"q": user_email.split("@")[0]},
            headers=headers,
        )
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["total"] >= 1
        item = next(i for i in body["items"] if i["id"] == uid)
        assert item["email"] == user_email
        assert item["display_name"] == "Visitor One"
        assert item["role"] == "user"
        assert item["is_active"] is True
        assert item["visit_count"] >= 1
        assert item["points"] > 0
        assert item["last_visit_at"] is not None

        r = await client.get(
            "/api/v1/admin/users", params={"status": "inactive"}, headers=headers
        )
        assert r.status_code == 200, r.text
        assert all(i["is_active"] is False for i in r.json()["items"])
    finally:
        await _cleanup_users(db_session, [admin_email, user_email])


async def test_admin_deactivates_and_reactivates_user(client: AsyncClient, db_session):
    admin_email = _unique_email("admin")
    user_email = _unique_email("target")
    admin_token = await _make_admin(client, db_session, admin_email)
    user_token = await _register_and_login(client, user_email)
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    try:
        uid = await _user_id(db_session, user_email)

        r = await client.patch(
            f"/api/v1/admin/users/{uid}", json={"is_active": False}, headers=admin_headers
        )
        assert r.status_code == 200, r.text
        assert r.json()["is_active"] is False

        r = await client.post(
            "/api/v1/auth/login",
            json={"email": user_email, "password": "password123"},
        )
        assert r.status_code == 401, r.text
        r = await client.get(
            "/api/v1/me", headers={"Authorization": f"Bearer {user_token}"}
        )
        assert r.status_code == 401, r.text

        r = await client.patch(
            f"/api/v1/admin/users/{uid}", json={"is_active": True}, headers=admin_headers
        )
        assert r.status_code == 200, r.text
        assert r.json()["is_active"] is True
        r = await client.post(
            "/api/v1/auth/login",
            json={"email": user_email, "password": "password123"},
        )
        assert r.status_code == 200, r.text

        admin_id = await _user_id(db_session, admin_email)
        r = await client.patch(
            f"/api/v1/admin/users/{admin_id}",
            json={"is_active": False},
            headers=admin_headers,
        )
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "CANNOT_DEACTIVATE_SELF"
    finally:
        await _cleanup_users(db_session, [admin_email, user_email])


async def test_admin_lists_and_rejects_visit_with_points_reversal(
    client: AsyncClient, db_session
):
    admin_email = _unique_email("admin")
    user_email = _unique_email("visitor")
    admin_token = await _make_admin(client, db_session, admin_email)
    user_token = await _register_and_login(client, user_email, "Visitor Two")
    admin_headers = {"Authorization": f"Bearer {admin_token}"}
    user_headers = {"Authorization": f"Bearer {user_token}"}
    try:
        visit_id, poi_id = await _create_visit(client, db_session, user_token)
        uid = await _user_id(db_session, user_email)

        r = await client.put(
            f"/api/v1/visits/{visit_id}/review",
            json={"rating": 4, "comment": "Nice spot"},
            headers=user_headers,
        )
        assert r.status_code == 200, r.text

        r = await client.get(f"/api/v1/admin/users/{uid}/visits", headers=admin_headers)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["user"]["id"] == uid
        assert body["total"] >= 1
        visit = next(i for i in body["items"] if i["id"] == visit_id)
        assert visit["poi_id"] == poi_id
        assert visit["poi_name"]
        assert visit["status"] == "active"
        assert visit["rating"] == 4
        assert visit["comment"] == "Nice spot"
        assert visit["points"] > 0

        r = await client.delete(
            f"/api/v1/admin/visits/{visit_id}", headers=admin_headers
        )
        assert r.status_code == 200, r.text
        rejected = r.json()["visit"]
        assert rejected["id"] == visit_id
        assert rejected["status"] == "removed"
        assert rejected["removed_at"] is not None

        r = await client.get(f"/api/v1/admin/users/{uid}/visits", headers=admin_headers)
        assert r.status_code == 200, r.text
        visit = next(i for i in r.json()["items"] if i["id"] == visit_id)
        assert visit["status"] == "removed"
        assert visit["points"] == 0

        r = await client.get("/api/v1/visits/me", headers=user_headers)
        assert r.status_code == 200, r.text
        assert all(v["id"] != visit_id for v in r.json())

        r = await client.get("/api/v1/me/stats", headers=user_headers)
        assert r.status_code == 200, r.text
        assert r.json()["total_collected"] == 0

        r = await client.get("/api/v1/leaderboard/me", headers=user_headers)
        assert r.status_code == 200, r.text
        assert r.json()["points"] == 0

        r = await client.delete(
            f"/api/v1/admin/visits/{visit_id}", headers=admin_headers
        )
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "VISIT_ALREADY_REMOVED"

        r = await client.post(
            f"/api/v1/admin/visits/{visit_id}/reject", headers=admin_headers
        )
        assert r.status_code == 409, r.text
        assert r.json()["code"] == "VISIT_ALREADY_REMOVED"

        r = await client.delete("/api/v1/admin/visits/99999999", headers=admin_headers)
        assert r.status_code == 404, r.text

        r = await client.get(
            "/api/v1/admin/users/99999999/visits", headers=admin_headers
        )
        assert r.status_code == 404, r.text
    finally:
        await _cleanup_users(db_session, [admin_email, user_email])
