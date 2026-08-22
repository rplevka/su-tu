import pytest


@pytest.mark.asyncio
async def test_create_and_list_visits(client, auth_headers, point_id):
    create_response = await client.post(
        "/api/v1/visits/",
        headers=auth_headers,
        json={
            "point_id": point_id,
            "accessibility_rating": 3,
            "popularity_rating": 4,
            "transport_mode": "bike",
            "weather": "sunny",
            "distance_from_point": 12.5,
            "notes": "Easy to reach",
        },
    )
    assert create_response.status_code == 201

    list_response = await client.get("/api/v1/visits/", headers=auth_headers)
    assert list_response.status_code == 200
    payload = list_response.json()
    assert len(payload) == 1
    assert payload[0]["transport_mode"] == "bike"


@pytest.mark.asyncio
async def test_update_visit(client, auth_headers, point_id):
    create_response = await client.post(
        "/api/v1/visits/",
        headers=auth_headers,
        json={"point_id": point_id, "transport_mode": "foot"},
    )
    visit_id = create_response.json()["id"]

    update_response = await client.put(
        f"/api/v1/visits/{visit_id}",
        headers=auth_headers,
        json={"transport_mode": "car", "weather": "cloudy", "accessibility_rating": 5},
    )
    assert update_response.status_code == 200
    payload = update_response.json()
    assert payload["transport_mode"] == "car"
    assert payload["weather"] == "cloudy"
    assert payload["accessibility_rating"] == 5


@pytest.mark.asyncio
async def test_upload_and_list_photos(client, auth_headers, point_id):
    create_response = await client.post(
        "/api/v1/visits/",
        headers=auth_headers,
        json={"point_id": point_id, "transport_mode": "foot"},
    )
    visit_id = create_response.json()["id"]

    upload_response = await client.post(
        f"/api/v1/visits/{visit_id}/photos",
        headers=auth_headers,
        files={"file": ("trail.jpg", b"fake-image-bytes", "image/jpeg")},
    )
    assert upload_response.status_code == 201
    photo_id = upload_response.json()["id"]

    list_response = await client.get(f"/api/v1/visits/{visit_id}/photos", headers=auth_headers)
    assert list_response.status_code == 200
    photos = list_response.json()
    assert len(photos) == 1
    assert photos[0]["id"] == photo_id
    assert photos[0]["original_filename"] == "trail.jpg"
