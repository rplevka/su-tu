import pytest


@pytest.mark.asyncio
async def test_register_user(client):
    response = await client.post(
        "/api/v1/auth/register",
        json={"username": "newuser", "email": "newuser@example.com", "password": "strongpass123"},
    )

    assert response.status_code == 201
    payload = response.json()
    assert payload["username"] == "newuser"
    assert payload["email"] == "newuser@example.com"
    assert "id" in payload


@pytest.mark.asyncio
async def test_duplicate_registration(client):
    payload = {"username": "dupeuser", "email": "dupe@example.com", "password": "strongpass123"}
    first = await client.post("/api/v1/auth/register", json=payload)
    second = await client.post("/api/v1/auth/register", json=payload)

    assert first.status_code == 201
    assert second.status_code == 400
    assert second.json()["detail"] == "Username or email already registered"


@pytest.mark.asyncio
async def test_login_success(client):
    await client.post(
        "/api/v1/auth/register",
        json={"username": "loginuser", "email": "login@example.com", "password": "strongpass123"},
    )
    response = await client.post(
        "/api/v1/auth/login",
        data={"username": "loginuser", "password": "strongpass123"},
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["token_type"] == "bearer"
    assert payload["access_token"]


@pytest.mark.asyncio
async def test_login_bad_credentials(client):
    await client.post(
        "/api/v1/auth/register",
        json={"username": "wronguser", "email": "wrong@example.com", "password": "strongpass123"},
    )
    response = await client.post(
        "/api/v1/auth/login",
        data={"username": "wronguser", "password": "incorrectpass"},
    )

    assert response.status_code == 401
    assert response.json()["detail"] == "Incorrect username or password"
