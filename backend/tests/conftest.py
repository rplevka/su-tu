from __future__ import annotations

import os
import shutil
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

os.environ.setdefault("SECRET_KEY", "test-secret-key-1234567890")

from app.config import get_settings
from app.database import Base, get_db
from app.main import app
from app.models.category import Category

TEST_UPLOAD_DIR = Path(__file__).resolve().parent.parent / "test_uploads"
TEST_DATABASE_URL = "sqlite+aiosqlite:///:memory:"

engine = create_async_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


@pytest.fixture(scope="session", autouse=True)
def configure_settings():
    settings = get_settings()
    settings.upload_dir = TEST_UPLOAD_DIR
    if settings.upload_dir.exists():
        shutil.rmtree(settings.upload_dir)
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    yield
    if settings.upload_dir.exists():
        shutil.rmtree(settings.upload_dir)


@pytest.fixture
async def db_session() -> AsyncSession:
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.drop_all)
        await connection.run_sync(Base.metadata.create_all)

    async with TestingSessionLocal() as session:
        session.add_all(
            [
                Category(name="Streams", slug="stream", description="Flowing waterways"),
                Category(name="River Confluences", slug="confluence", description="Where waterways meet"),
            ]
        )
        await session.commit()
        yield session


@pytest.fixture
async def client(db_session: AsyncSession) -> AsyncClient:
    async def override_get_db():
        yield db_session

    app.dependency_overrides[get_db] = override_get_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as async_client:
        yield async_client
    app.dependency_overrides.clear()


@pytest.fixture
async def auth_headers(client: AsyncClient) -> dict[str, str]:
    register_response = await client.post(
        "/api/v1/auth/register",
        json={"username": "tester", "email": "tester@example.com", "password": "strongpass123"},
    )
    assert register_response.status_code == 201
    login_response = await client.post(
        "/api/v1/auth/login",
        data={"username": "tester", "password": "strongpass123"},
    )
    assert login_response.status_code == 200
    token = login_response.json()["access_token"]
    return {"Authorization": "Bearer " + token}


@pytest.fixture
async def point_id(client: AsyncClient, auth_headers: dict[str, str]) -> str:
    response = await client.post(
        "/api/v1/points/",
        headers=auth_headers,
        json={
            "name": "Forest Stream",
            "description": "A quiet stream point",
            "latitude": 45.0,
            "longitude": 24.0,
            "category_slug": "stream",
            "source": "custom",
            "tags": {"difficulty": "easy"},
        },
    )
    assert response.status_code == 201
    return response.json()["id"]
