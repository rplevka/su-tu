import pytest


@pytest.mark.asyncio
async def test_create_and_get_point(client, auth_headers):
    create_response = await client.post(
        "/api/v1/points/",
        headers=auth_headers,
        json={
            "name": "Hidden Confluence",
            "description": "Two rivers meet here",
            "latitude": 46.1,
            "longitude": 25.2,
            "category_slug": "confluence",
            "source": "custom",
            "tags": {"scenery": "excellent"},
        },
    )
    assert create_response.status_code == 201
    point_id = create_response.json()["id"]

    get_response = await client.get(f"/api/v1/points/{point_id}")
    assert get_response.status_code == 200
    payload = get_response.json()
    assert payload["name"] == "Hidden Confluence"
    assert payload["category_slug"] == "confluence"


@pytest.mark.asyncio
async def test_list_points_with_bbox_filter(client, auth_headers):
    inside = {
        "name": "Inside Box",
        "description": None,
        "latitude": 45.5,
        "longitude": 24.5,
        "category_slug": "stream",
        "source": "custom",
        "tags": {},
    }
    outside = {
        "name": "Outside Box",
        "description": None,
        "latitude": 10.0,
        "longitude": 10.0,
        "category_slug": "stream",
        "source": "custom",
        "tags": {},
    }
    await client.post("/api/v1/points/", headers=auth_headers, json=inside)
    await client.post("/api/v1/points/", headers=auth_headers, json=outside)

    response = await client.get(
        "/api/v1/points/",
        params={"bbox": "45.0,24.0,46.0,25.0"},
    )
    assert response.status_code == 200
    names = {item["name"] for item in response.json()}
    assert "Inside Box" in names
    assert "Outside Box" not in names


@pytest.mark.asyncio
async def test_list_points_with_category_filter(client, auth_headers):
    await client.post(
        "/api/v1/points/",
        headers=auth_headers,
        json={
            "name": "Stream Point",
            "description": None,
            "latitude": 44.0,
            "longitude": 23.0,
            "category_slug": "stream",
            "source": "custom",
            "tags": {},
        },
    )
    await client.post(
        "/api/v1/points/",
        headers=auth_headers,
        json={
            "name": "Confluence Point",
            "description": None,
            "latitude": 44.1,
            "longitude": 23.1,
            "category_slug": "confluence",
            "source": "custom",
            "tags": {},
        },
    )

    response = await client.get("/api/v1/points/", params={"category_slug": "confluence"})
    assert response.status_code == 200
    payload = response.json()
    assert len(payload) == 1
    assert payload[0]["name"] == "Confluence Point"


@pytest.mark.asyncio
async def test_point_stats(client, auth_headers, point_id):
    visit_response = await client.post(
        "/api/v1/visits/",
        headers=auth_headers,
        json={
            "point_id": point_id,
            "accessibility_rating": 4,
            "popularity_rating": 5,
            "transport_mode": "foot",
            "distance_from_point": 10,
        },
    )
    assert visit_response.status_code == 201

    response = await client.get(f"/api/v1/points/{point_id}/stats")
    assert response.status_code == 200
    payload = response.json()
    assert payload["visit_count"] == 1
    assert payload["avg_accessibility_rating"] == 4.0
    assert payload["avg_popularity_rating"] == 5.0
