"""Tests for confluence loading with 100 m protection."""

from __future__ import annotations

import pytest
from sqlalchemy import text

from etl.launch_volume import LaunchCandidate
from etl.load_pbf_confluences import load_confluence_rows


def row_for(source_id: str, lon: float, lat: float) -> LaunchCandidate:
    return LaunchCandidate(
        category_slug="soutok",
        slug=f"soutok-{source_id.replace(':', '-')}",
        name=f"Test confluence {source_id}",
        lon=lon,
        lat=lat,
        source="osm" if source_id.startswith("osm:") else "test",
        source_id=source_id,
        source_version="test",
        confidence="medium",
        metadata={"river_a": "A", "river_b": "B"},
    )


@pytest.mark.asyncio
async def test_load_confluence_rows_preserves_existing_nearby_row(db_session) -> None:
    anchor_id = "test:confluence-anchor"
    source_id = "osm:node:test-confluence-near"
    try:
        await db_session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES ((SELECT id FROM categories WHERE slug='soutok'), "
                "'test-confluence-anchor', 'Anchor', "
                "ST_GeogFromText('SRID=4326;POINT(12.5 49.5)'), "
                "'test', :anchor_id, 'test', 'low', 'published', '{}'::jsonb)"
            ),
            {"anchor_id": anchor_id},
        )
        await db_session.commit()

        stats = await load_confluence_rows(
            db_session,
            [row_for(source_id, 12.5005, 49.5)],
        )

        assert stats["inserted"] == 0
        assert stats["skipped_nearby"] == 1
        assert stats["updated"] == 0
        anchor = await db_session.execute(
            text("SELECT source_id, confidence FROM pois WHERE source_id = :source_id"),
            {"source_id": anchor_id},
        )
        assert anchor.fetchone() == (anchor_id, "low")
    finally:
        await db_session.execute(
            text("DELETE FROM pois WHERE source_id = ANY(:source_ids)"),
            {"source_ids": [anchor_id, source_id]},
        )
        await db_session.commit()
