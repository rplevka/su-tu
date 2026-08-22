import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_health_check(client: AsyncClient):
    response = await client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"


@pytest.mark.asyncio
async def test_create_user(client: AsyncClient):
    response = await client.post(
        "/api/v1/users/",
        json={
            "email": "alice@example.com",
            "username": "alice",
            "password": "SecurePass123!",
        },
    )
    assert response.status_code == 201
    data = response.json()
    assert data["email"] == "alice@example.com"
    assert data["username"] == "alice"
    assert "id" in data
    assert "hashed_password" not in data


@pytest.mark.asyncio
async def test_create_user_duplicate_email(client: AsyncClient):
    payload = {"email": "bob@example.com", "username": "bob", "password": "SecurePass123!"}
    await client.post("/api/v1/users/", json=payload)
    payload2 = {"email": "bob@example.com", "username": "bob2", "password": "SecurePass123!"}
    response = await client.post("/api/v1/users/", json=payload2)
    assert response.status_code == 409


@pytest.mark.asyncio
async def test_create_user_duplicate_username(client: AsyncClient):
    await client.post(
        "/api/v1/users/",
        json={"email": "carol@example.com", "username": "carol", "password": "SecurePass123!"},
    )
    response = await client.post(
        "/api/v1/users/",
        json={"email": "carol2@example.com", "username": "carol", "password": "SecurePass123!"},
    )
    assert response.status_code == 409


@pytest.mark.asyncio
async def test_get_user(client: AsyncClient):
    create_resp = await client.post(
        "/api/v1/users/",
        json={"email": "dave@example.com", "username": "dave", "password": "SecurePass123!"},
    )
    user_id = create_resp.json()["id"]
    response = await client.get(f"/api/v1/users/{user_id}")
    assert response.status_code == 200
    assert response.json()["id"] == user_id


@pytest.mark.asyncio
async def test_get_user_not_found(client: AsyncClient):
    response = await client.get("/api/v1/users/00000000-0000-0000-0000-000000000000")
    assert response.status_code == 404


@pytest.mark.asyncio
async def test_list_users(client: AsyncClient):
    response = await client.get("/api/v1/users/")
    assert response.status_code == 200
    data = response.json()
    assert "items" in data
    assert "total" in data
    assert "page" in data
    assert "size" in data


@pytest.mark.asyncio
async def test_update_user(client: AsyncClient):
    create_resp = await client.post(
        "/api/v1/users/",
        json={"email": "eve@example.com", "username": "eve", "password": "SecurePass123!"},
    )
    user_id = create_resp.json()["id"]
    response = await client.patch(
        f"/api/v1/users/{user_id}", json={"full_name": "Eve Updated"}
    )
    assert response.status_code == 200
    assert response.json()["full_name"] == "Eve Updated"


@pytest.mark.asyncio
async def test_delete_user(client: AsyncClient):
    create_resp = await client.post(
        "/api/v1/users/",
        json={"email": "frank@example.com", "username": "frank", "password": "SecurePass123!"},
    )
    user_id = create_resp.json()["id"]
    del_resp = await client.delete(f"/api/v1/users/{user_id}")
    assert del_resp.status_code == 204
    get_resp = await client.get(f"/api/v1/users/{user_id}")
    assert get_resp.status_code == 404


@pytest.mark.asyncio
async def test_list_pagination(client: AsyncClient):
    response = await client.get("/api/v1/users/?page=1&size=2")
    assert response.status_code == 200
    data = response.json()
    assert data["size"] == 2
    assert data["page"] == 1
