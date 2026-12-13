"""Tests for physical country metadata assignment."""

from __future__ import annotations

import uuid

import pytest
from shapely.geometry import box
from sqlalchemy import text

from etl.assign_country import assign_country, country_for_point


def test_country_for_point_uses_physical_location() -> None:
    czech = box(12.0, 48.5, 19.0, 51.2)
    slovak = box(16.8, 47.7, 22.6, 49.6)

    assert country_for_point(czech, slovak, 14.4, 50.0) == "CZ"
    assert country_for_point(czech, slovak, 17.1, 48.1) == "SK"
    assert country_for_point(czech, slovak, 13.0, 48.0) is None


@pytest.mark.asyncio
async def test_assign_country_sets_null_country_when_key_missing(db_session) -> None:
    suffix = uuid.uuid4().hex[:8]
    source_id = f"test:country-missing-{suffix}"
    try:
        await db_session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
                ":slug, :name, ST_GeogFromText(:wkt), 'test', :source_id, "
                "'test', 'low', 'published', CAST('{}' AS jsonb))"
            ),
            {
                "slug": source_id.replace(":", "-"),
                "name": source_id,
                "wkt": "SRID=4326;POINT(13.5 48.9)",
                "source_id": source_id,
            },
        )
        await db_session.commit()

        await assign_country(db_session)

        row = (
            await db_session.execute(
                text(
                    "SELECT metadata ? 'country', metadata->>'country' FROM pois "
                    "WHERE source_id = :source_id"
                ),
                {"source_id": source_id},
            )
        ).one()
        assert row == (True, None)
    finally:
        await db_session.execute(
            text("DELETE FROM pois WHERE source_id = :source_id"),
            {"source_id": source_id},
        )
        await db_session.commit()


@pytest.mark.asyncio
async def test_assign_country_updates_and_is_idempotent(db_session) -> None:
    suffix = uuid.uuid4().hex[:8]
    source_ids = [
        f"test:country-cz-{suffix}",
        f"test:country-sk-{suffix}",
        f"test:country-none-{suffix}",
    ]
    try:
        for source_id, lon, lat, meta in (
            (source_ids[0], 14.4, 50.0, "{}"),
            (source_ids[1], 17.1, 48.1, "{}"),
            (source_ids[2], 13.5, 48.9, '{"country":"CZ"}'),
        ):
            await db_session.execute(
                text(
                    "INSERT INTO pois (category_id, slug, name, geom, source, "
                    "source_id, source_version, confidence, status, metadata) "
                    "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
                    ":slug, :name, ST_GeogFromText(:wkt), 'test', :source_id, "
                    "'test', 'low', 'published', CAST(:meta AS jsonb))"
                ),
                {
                    "slug": source_id.replace(":", "-"),
                    "name": source_id,
                    "wkt": f"SRID=4326;POINT({lon} {lat})",
                    "source_id": source_id,
                    "meta": meta,
                },
            )
        await db_session.commit()

        first = await assign_country(db_session)

        assert first["changed"] >= 3
        rows = await db_session.execute(
            text(
                "SELECT source_id, metadata->>'country' FROM pois "
                "WHERE source_id = ANY(:source_ids) ORDER BY source_id"
            ),
            {"source_ids": source_ids},
        )
        assert rows.fetchall() == [
            (source_ids[0], "CZ"),
            (source_ids[2], None),
            (source_ids[1], "SK"),
        ]

        second = await assign_country(db_session)
        assert second["changed"] == 0
    finally:
        await db_session.execute(
            text("DELETE FROM pois WHERE source_id = ANY(:source_ids)"),
            {"source_ids": source_ids},
        )
        await db_session.commit()
