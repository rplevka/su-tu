"""Avatar upload/get/delete tests (§13.1)."""

import base64
import uuid

import pytest

pytestmark = pytest.mark.asyncio

# 1x1 transparent PNG.
PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk"
    "YPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
)


def unique_email() -> str:
    return f"avatar_{uuid.uuid4().hex[:8]}@example.com"


async def register_user(client) -> tuple[int, dict[str, str]]:
    email = unique_email()
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": "Avatar Tester"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "password123"},
    )
    assert login.status_code == 200, login.text
    tokens = login.json()
    token = tokens.get("access_token") or tokens.get("access")
    return body["id"], {"Authorization": f"Bearer {token}"}


async def test_avatar_round_trip(client):
    user_id, headers = await register_user(client)

    up = await client.put(
        "/api/v1/me/avatar",
        headers=headers,
        json={"image_base64": PNG_B64, "mime": "image/png"},
    )
    assert up.status_code == 200, up.text
    assert up.json()["avatar_updated_at"]

    got = await client.get(f"/api/v1/users/{user_id}/avatar")
    assert got.status_code == 200
    assert got.headers["content-type"].startswith("image/png")
    assert got.content == base64.b64decode(PNG_B64)

    me = await client.get("/api/v1/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["avatar_updated_at"]

    deleted = await client.delete("/api/v1/me/avatar", headers=headers)
    assert deleted.status_code == 200
    assert (await client.get(f"/api/v1/users/{user_id}/avatar")).status_code == 404


async def test_avatar_rejects_bad_payload(client):
    _, headers = await register_user(client)
    bad = await client.put(
        "/api/v1/me/avatar",
        headers=headers,
        json={"image_base64": "not base64 !!", "mime": "image/png"},
    )
    assert bad.status_code == 422

    too_large = base64.b64encode(b"\0" * (513 * 1024)).decode()
    big = await client.put(
        "/api/v1/me/avatar",
        headers=headers,
        json={"image_base64": too_large, "mime": "image/png"},
    )
    assert big.status_code == 413

    bad_type = await client.put(
        "/api/v1/me/avatar",
        headers=headers,
        json={"image_base64": PNG_B64, "mime": "image/gif"},
    )
    assert bad_type.status_code == 422
