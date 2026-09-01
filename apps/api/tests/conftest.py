"""Test setup — pytest + httpx + testcontainers (§17)."""

import pytest
from httpx import ASGITransport, AsyncClient

from app.main import app


@pytest.fixture
async def client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        yield ac


# TODO: ephemeral Postgres with PostGIS for integration tests (§17)
# @pytest.fixture(scope="session")
# def pg_container(): ...
