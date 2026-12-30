"""User preference persistence tests (§13.1, §14, §17)."""

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.modules.auth.models import User

pytestmark = pytest.mark.asyncio


def unique_email() -> str:
    return f"prefs_{uuid.uuid4().hex[:8]}@example.com"


async def auth_headers(client: AsyncClient) -> tuple[str, dict[str, str]]:
    email = unique_email()
    register = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": "Prefs Tester"},
    )
    assert register.status_code == 201, register.text
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "password123"},
    )
    assert login.status_code == 200, login.text
    data = login.json()
    access = data.get("access_token") or data.get("access")
    assert access
    return email, {"Authorization": f"Bearer {access}"}


async def test_me_preferences_default_empty(client: AsyncClient) -> None:
    _, headers = await auth_headers(client)

    response = await client.get("/api/v1/me", headers=headers)

    assert response.status_code == 200, response.text
    assert response.json()["preferences"] == {}


async def test_patch_preferences_requires_auth(client: AsyncClient) -> None:
    response = await client.patch(
        "/api/v1/me/preferences",
        json={"show_tips_on_startup": False},
    )

    assert response.status_code == 401, response.text
    assert response.json()["code"] == "UNAUTHORIZED"


async def test_patch_preferences_persists_and_keeps_other_keys(
    client: AsyncClient,
    db_session,
) -> None:
    email, headers = await auth_headers(client)
    user = (
        await db_session.execute(select(User).where(User.email == email.lower()))
    ).scalar_one()
    user.preferences = {"future_setting": "kept"}
    await db_session.commit()

    response = await client.patch(
        "/api/v1/me/preferences",
        headers=headers,
        json={"show_tips_on_startup": False},
    )

    assert response.status_code == 200, response.text
    assert response.json()["preferences"] == {
        "future_setting": "kept",
        "show_tips_on_startup": False,
    }

    me = await client.get("/api/v1/me", headers=headers)
    assert me.status_code == 200, me.text
    assert me.json()["preferences"]["show_tips_on_startup"] is False

    export = await client.get("/api/v1/me/export", headers=headers)
    assert export.status_code == 200, export.text
    assert export.json()["user"]["preferences"]["show_tips_on_startup"] is False


@pytest.mark.parametrize(
    "payload",
    [
        {"show_tips_on_startup": "not-a-boolean"},
        {"show_tips_on_startup": False, "unexpected": True},
        {},
    ],
)
async def test_patch_preferences_rejects_invalid_payload(
    client: AsyncClient,
    payload: dict,
) -> None:
    _, headers = await auth_headers(client)

    response = await client.patch(
        "/api/v1/me/preferences",
        headers=headers,
        json=payload,
    )

    assert response.status_code == 422, response.text
    assert response.json()["code"] == "VALIDATION_ERROR"
