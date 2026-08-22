import argparse
from unittest.mock import patch
import pytest
from sqlalchemy import select

from app.models.ingestion_run import IngestionRun
from app.models.point import Point
from scripts.import_osm import import_points


@pytest.mark.asyncio
async def test_ingestion_run_model(db_session):
    run = IngestionRun(
        source_name="osm_confluence_importer",
        query_version="v1.0",
        query_params={"bbox": "40,20,41,21", "min_waterway_order": 3},
        total_fetched=10,
        imported_count=8,
        updated_count=1,
        deprecated_count=1,
    )
    db_session.add(run)
    await db_session.commit()
    await db_session.refresh(run)

    assert run.id is not None
    assert run.source_name == "osm_confluence_importer"
    assert run.query_version == "v1.0"
    assert run.imported_count == 8


@pytest.mark.asyncio
async def test_import_osm_with_ingestion_run_and_soft_deprecation(db_session, tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path}/test.db"

    mock_elements_v1 = [
        {
            "id": 1001,
            "lat": 40.5,
            "lon": 20.5,
            "tags": {"name": "Confluence Alpha", "waterway": "confluence", "stream_order": "4"},
        },
        {
            "id": 1002,
            "lat": 40.6,
            "lon": 20.6,
            "tags": {"name": "Confluence Beta", "waterway": "confluence", "stream_order": "2"},
        },
    ]

    args_v1 = argparse.Namespace(
        bbox="40.0,20.0,41.0,21.0",
        min_waterway_order=None,
        query_version="v1.0",
        category_slug="confluence",
        db_url=db_url,
        limit=100,
    )

    with patch("scripts.import_osm.fetch_elements", return_value=mock_elements_v1):
        await import_points(args_v1)

    # Re-connect to test db to verify results
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    engine = create_async_engine(db_url)
    async_session = async_sessionmaker(engine, expire_on_commit=False)

    async with async_session() as session:
        runs = (await session.execute(select(IngestionRun))).scalars().all()
        assert len(runs) == 1
        run_v1 = runs[0]
        assert run_v1.query_version == "v1.0"
        assert run_v1.imported_count == 2

        points = (await session.execute(select(Point))).scalars().all()
        assert len(points) == 2
        for p in points:
            assert p.created_run_id == run_v1.id
            assert p.last_seen_run_id == run_v1.id
            assert p.query_version == "v1.0"
            assert p.is_active is True

    # Now run v2 with fine-tuned filter (min_waterway_order=3), which excludes item 1002
    mock_elements_v2 = [
        {
            "id": 1001,
            "lat": 40.5,
            "lon": 20.5,
            "tags": {"name": "Confluence Alpha Updated", "waterway": "confluence", "stream_order": "4"},
        },
    ]

    args_v2 = argparse.Namespace(
        bbox="40.0,20.0,41.0,21.0",
        min_waterway_order=3,
        query_version="v2.0",
        category_slug="confluence",
        db_url=db_url,
        limit=100,
    )

    with patch("scripts.import_osm.fetch_elements", return_value=mock_elements_v2):
        await import_points(args_v2)

    async with async_session() as session:
        runs = (await session.execute(select(IngestionRun).order_by(IngestionRun.started_at))).scalars().all()
        assert len(runs) == 2
        run_v2 = runs[1]
        assert run_v2.query_version == "v2.0"
        assert run_v2.updated_count == 1
        assert run_v2.deprecated_count == 1

        p1001 = (await session.execute(select(Point).where(Point.osm_id == 1001))).scalar_one()
        assert p1001.name == "Confluence Alpha Updated"
        assert p1001.created_run_id == run_v1.id
        assert p1001.last_seen_run_id == run_v2.id
        assert p1001.query_version == "v2.0"
        assert p1001.is_active is True

        p1002 = (await session.execute(select(Point).where(Point.osm_id == 1002))).scalar_one()
        assert p1002.created_run_id == run_v1.id
        assert p1002.last_seen_run_id == run_v1.id
        assert p1002.is_active is False

    await engine.dispose()
