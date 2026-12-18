"""Visit book and rating tests for per-POI visits."""

import datetime
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text

pytestmark = pytest.mark.asyncio

POI_LAT = 49.99528
POI_LON = 14.40139


def _email(prefix: str = "book") -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"


async def _user(client: AsyncClient, prefix: str = "book") -> tuple[int, dict[str, str]]:
    email = _email(prefix)
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": prefix.title()},
    )
    assert reg.status_code == 201, reg.text
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "password123"},
    )
    assert login.status_code == 200, login.text
    token = login.json().get("access_token") or login.json().get("access")
    return reg.json()["id"], {"Authorization": f"Bearer {token}"}


async def _collect(client: AsyncClient, headers: dict[str, str], poi_id: int) -> dict:
    r = await client.post(
        "/api/v1/visits",
        headers=headers,
        json={
            "poi_id": poi_id,
            "lat": POI_LAT,
            "lon": POI_LON,
            "accuracy": 5,
            "timestamp": datetime.datetime.now(datetime.UTC).isoformat(),
            "client_uuid": str(uuid.uuid4()),
        },
    )
    assert r.status_code == 200, r.text
    return r.json()


async def _soutok_id(db_session) -> int:
    result = await db_session.execute(
        text("SELECT id FROM pois WHERE slug = 'soutok-vltava-berounka'")
    )
    poi_id = result.scalar_one()
    return int(poi_id)


async def test_public_book_shows_only_count_and_last_visit(client, db_session):
    poi_id = await _soutok_id(db_session)
    before = (await client.get(f"/api/v1/pois/{poi_id}/visits")).json()

    user1, headers1 = await _user(client, "public1")
    user2, headers2 = await _user(client, "public2")
    visit1 = await _collect(client, headers1, poi_id)
    await _collect(client, headers2, poi_id)

    r = await client.get(f"/api/v1/pois/{poi_id}/visits")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["visit_count"] == before["visit_count"] + 2
    assert body["last_visit_at"] is not None
    assert "entries" not in body
    assert "average_rating" not in body
    assert "rating_count" not in body
    assert user1 is not None
    assert visit1["id"] > 0


async def test_logged_in_book_lists_entries_and_aggregates(client, db_session):
    poi_id = await _soutok_id(db_session)
    user1, headers1 = await _user(client, "reader1")
    user2, headers2 = await _user(client, "reader2")
    visit1 = await _collect(client, headers1, poi_id)
    visit2 = await _collect(client, headers2, poi_id)

    await client.put(
        f"/api/v1/visits/{visit1['id']}/review",
        headers=headers1,
        json={"rating": 5, "comment": "Great confluence"},
    )
    await client.put(
        f"/api/v1/visits/{visit2['id']}/review",
        headers=headers2,
        json={"rating": 3},
    )

    r = await client.get(f"/api/v1/pois/{poi_id}/visits", headers=headers1)
    assert r.status_code == 200, r.text
    body = r.json()
    assert "entries" in body
    by_id = {entry["visit_id"]: entry for entry in body["entries"]}
    assert by_id[visit1["id"]]["display_name"] == "Reader1"
    assert by_id[visit1["id"]]["rating"] == 5
    assert by_id[visit1["id"]]["comment"] == "Great confluence"
    assert by_id[visit1["id"]]["is_mine"] is True
    assert by_id[visit2["id"]]["display_name"] == "Reader2"
    assert by_id[visit2["id"]]["rating"] == 3
    assert by_id[visit2["id"]]["is_mine"] is False

    ratings = [e["rating"] for e in body["entries"] if e["rating"] is not None]
    assert body["rating_count"] == len(ratings)
    assert body["average_rating"] == round(sum(ratings) / len(ratings), 2)
    assert user1 != user2


async def test_review_owner_validation_and_history(client, db_session):
    poi_id = await _soutok_id(db_session)
    _, headers1 = await _user(client, "owner1")
    _, headers2 = await _user(client, "owner2")
    visit = await _collect(client, headers1, poi_id)
    visit_id = visit["id"]

    # Owner sets a trimmed review.
    r = await client.put(
        f"/api/v1/visits/{visit_id}/review",
        headers=headers1,
        json={"rating": 4, "comment": "  Worth the walk  "},
    )
    assert r.status_code == 200, r.text
    assert r.json()["rating"] == 4
    assert r.json()["comment"] == "Worth the walk"

    # Another user cannot review someone else's visit.
    r = await client.put(
        f"/api/v1/visits/{visit_id}/review",
        headers=headers2,
        json={"rating": 1},
    )
    assert r.status_code == 403, r.text
    assert r.json()["code"] == "FORBIDDEN"

    # Unauthenticated write is rejected.
    r = await client.put(f"/api/v1/visits/{visit_id}/review", json={"rating": 1})
    assert r.status_code == 401, r.text

    # Rating bounds and comment length.
    for bad in ({"rating": 0}, {"rating": 6}, {"rating": 4, "comment": "x" * 501}):
        r = await client.put(
            f"/api/v1/visits/{visit_id}/review", headers=headers1, json=bad
        )
        assert r.status_code == 422, r.text

    # History carries the review.
    r = await client.get("/api/v1/visits/me", headers=headers1)
    assert r.status_code == 200, r.text
    row = next(item for item in r.json() if item["id"] == visit_id)
    assert row["rating"] == 4
    assert row["comment"] == "Worth the walk"

    # Deleted visits cannot be reviewed.
    r = await client.delete(f"/api/v1/visits/{visit_id}", headers=headers1)
    assert r.status_code == 200, r.text
    r = await client.put(
        f"/api/v1/visits/{visit_id}/review",
        headers=headers1,
        json={"rating": 2},
    )
    assert r.status_code == 404, r.text


async def test_public_book_unknown_poi_is_404(client):
    r = await client.get("/api/v1/pois/99999999/visits")
    assert r.status_code == 404, r.text
    assert r.json()["code"] == "NOT_FOUND"
