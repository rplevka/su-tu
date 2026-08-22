import argparse
from unittest.mock import patch
import pytest
from sqlalchemy import select

from app.models.ingestion_coverage import IngestionCoverage
from app.models.ingestion_run import IngestionRun
from app.models.point import Point
from scripts.import_osm import build_query, import_points


def test_build_query_loads_confluence_ql_template(tmp_path):
    query_text = build_query(40.0, 20.0, 41.0, 21.0, limit=100, category_slug="confluence")
    assert ".clean_endpoints" in query_text
    assert "40.0,20.0,41.0,21.0" in query_text
    assert "out geom 100;" in query_text

    custom_ql = tmp_path / "custom.ql"
    custom_ql.write_text("node({{bbox}}); out {{limit}};", encoding="utf-8")
    custom_query_text = build_query(10.0, 10.0, 11.0, 11.0, limit=50, query_file=str(custom_ql))
    assert custom_query_text == "node(10.0,10.0,11.0,11.0); out 50;"


@pytest.mark.asyncio
async def test_ingestion_run_and_coverage_model(db_session):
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
    await db_session.flush()

    coverage = IngestionCoverage(
        ingestion_run_id=run.id,
        source_name="osm_confluence_importer",
        query_version="v1.0",
        min_lat=40.0,
        min_lon=20.0,
        max_lat=41.0,
        max_lon=21.0,
        zoom_level=12,
        tile_key="12/2145/1420",
    )
    db_session.add(coverage)
    await db_session.commit()
    await db_session.refresh(run)

    assert run.id is not None
    assert run.source_name == "osm_confluence_importer"
    assert run.query_version == "v1.0"
    assert len(run.coverages) == 1
    assert run.coverages[0].tile_key == "12/2145/1420"
    assert run.coverages[0].zoom_level == 12


@pytest.mark.asyncio
async def test_import_osm_with_ingestion_coverage_and_bounded_deprecation(db_session, tmp_path):
    db_url = f"sqlite+aiosqlite:///{tmp_path}/test.db"

    # Region A (bbox 40.0, 20.0, 41.0, 21.0)
    mock_elements_region_a = [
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

    args_a1 = argparse.Namespace(
        bbox="40.0,20.0,41.0,21.0",
        min_waterway_order=None,
        query_version="v1.0",
        query_file=None,
        zoom_level=12,
        tile_key="12/2145/1420",
        category_slug="confluence",
        db_url=db_url,
        limit=100,
    )

    with patch("scripts.import_osm.fetch_elements", return_value=mock_elements_region_a):
        await import_points(args_a1)

    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
    engine = create_async_engine(db_url)
    async_session = async_sessionmaker(engine, expire_on_commit=False)

    async with async_session() as session:
        runs = (await session.execute(select(IngestionRun))).scalars().all()
        assert len(runs) == 1
        assert "query_text" in runs[0].query_params
        assert ".clean_endpoints" in runs[0].query_params["query_text"]

        coverages = (await session.execute(select(IngestionCoverage))).scalars().all()
        assert len(coverages) == 1
        assert coverages[0].tile_key == "12/2145/1420"
        assert coverages[0].zoom_level == 12

    # Region B (bbox 50.0, 14.0, 51.0, 15.0) - completely separate area
    mock_elements_region_b = [
        {
            "id": 2001,
            "lat": 50.5,
            "lon": 14.5,
            "tags": {"name": "Confluence Gamma", "waterway": "confluence", "stream_order": "5"},
        },
    ]

    args_b1 = argparse.Namespace(
        bbox="50.0,14.0,51.0,15.0",
        min_waterway_order=None,
        query_version="v1.0",
        query_file=None,
        zoom_level=12,
        tile_key="12/2200/1300",
        category_slug="confluence",
        db_url=db_url,
        limit=100,
    )

    with patch("scripts.import_osm.fetch_elements", return_value=mock_elements_region_b):
        await import_points(args_b1)

    # Verify Region B import did NOT soft-deprecate Region A points
    async with async_session() as session:
        points = (await session.execute(select(Point))).scalars().all()
        assert len(points) == 3
        for p in points:
            assert p.is_active is True

    # Now run Region A again with v2 query (excluding item 1002)
    mock_elements_region_a_v2 = [
        {
            "id": 1001,
            "lat": 40.5,
            "lon": 20.5,
            "tags": {"name": "Confluence Alpha Updated", "waterway": "confluence", "stream_order": "4"},
        },
    ]

    args_a2 = argparse.Namespace(
        bbox="40.0,20.0,41.0,21.0",
        min_waterway_order=3,
        query_version="v2.0",
        query_file=None,
        zoom_level=12,
        tile_key="12/2145/1420",
        category_slug="confluence",
        db_url=db_url,
        limit=100,
    )

    with patch("scripts.import_osm.fetch_elements", return_value=mock_elements_region_a_v2):
        await import_points(args_a2)

    async with async_session() as session:
        p1001 = (await session.execute(select(Point).where(Point.osm_id == 1001))).scalar_one()
        assert p1001.is_active is True
        assert p1001.query_version == "v2.0"

        # Item 1002 in Region A should now be soft-deprecated
        p1002 = (await session.execute(select(Point).where(Point.osm_id == 1002))).scalar_one()
        assert p1002.is_active is False

        # Item 2001 in Region B MUST STILL BE ACTIVE (not in Region A bbox)
        p2001 = (await session.execute(select(Point).where(Point.osm_id == 2001))).scalar_one()
        assert p2001.is_active is True

        coverages_v2 = (await session.execute(
            select(IngestionCoverage).where(IngestionCoverage.query_version == "v2.0")
        )).scalars().all()
        assert len(coverages_v2) == 1
        assert coverages_v2[0].tile_key == "12/2145/1420"

    await engine.dispose()
