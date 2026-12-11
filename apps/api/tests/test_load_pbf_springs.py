"""Tests for OSM spring import gate and POI row mapping."""

from __future__ import annotations

import pytest
from sqlalchemy import text

from etl.launch_volume import LaunchCandidate
from etl.load_pbf_springs import (
    is_importable_spring,
    load_rows,
    rows_from_payload,
    spring_metadata,
    spring_name,
    spring_to_row,
)


def test_gate_keeps_named_public_nonseasonal() -> None:
    assert is_importable_spring({"natural": "spring", "name": "Dobrá voda"}) is True
    assert is_importable_spring({"natural": "spring", "name:cs": "Dobrá voda"}) is True
    assert is_importable_spring({"man_made": "spring", "name": "Built"}) is True


def test_gate_rejects_unnamed_and_bad_states() -> None:
    assert is_importable_spring({"natural": "spring"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "intermittent": "yes"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "intermittent": "no"}) is True
    assert is_importable_spring({"natural": "spring", "name": "X", "seasonal": "yes"}) is False
    assert (
        is_importable_spring({"natural": "spring", "name": "X", "seasonal": "wet_season"}) is False
    )
    assert (
        is_importable_spring({"natural": "spring", "name": "X", "seasonal": "dry_season"}) is False
    )
    assert is_importable_spring({"natural": "spring", "name": "X", "seasonal": "no"}) is True
    assert (
        is_importable_spring({"natural": "spring", "name": "X", "permanence": "seasonal"}) is False
    )
    assert is_importable_spring({"natural": "spring", "name": "X", "access": "private"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "access": "no"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "disused": "yes"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "abandoned": "yes"}) is False
    assert is_importable_spring({"amenity": "drinking_water", "name": "Tap"}) is False


def test_spring_name_falls_back_to_czech_name() -> None:
    assert spring_name({"name": "  Pramen  "}) == "Pramen"
    assert spring_name({"name:cs": "Český pramen"}) == "Český pramen"
    assert spring_name({"name": "", "name:cs": "Záložní"}) == "Záložní"
    assert spring_name({}) == ""


def test_spring_metadata_maps_osm_tags() -> None:
    meta = spring_metadata(
        {
            "natural": "spring",
            "name": "Pramen",
            "man_made": "spring_box",
            "drinking_water": "yes",
            "ele": "512",
            "access": "yes",
            "water_characteristic": "mineral",
            "wikidata": "Q1",
            "wikipedia": "cs:Pramen",
            "website": "https://example.cz",
        },
        123,
    )

    assert meta == {
        "permanence": "perennial",
        "spring_type": "spring_box",
        "drinking_water": "yes",
        "elevation_m": 512,
        "access": "yes",
        "water_characteristic": "mineral",
        "wikidata": "Q1",
        "wikipedia": "cs:Pramen",
        "website": "https://example.cz",
        "osm_node_id": 123,
        "requires_review": False,
    }


def test_spring_metadata_uses_well_type_and_ignores_bad_elevation() -> None:
    meta = spring_metadata(
        {"natural": "spring", "man_made": "water_well", "ele": "not-a-number"},
        7,
    )

    assert meta["spring_type"] == "well"
    assert "elevation_m" not in meta


def test_spring_to_row_maps_launch_candidate() -> None:
    row = spring_to_row(
        {
            "node_id": 123,
            "lon": 14.40139,
            "lat": 49.99528,
            "name": "Pramen",
            "tags": {"natural": "spring", "name": "Pramen", "drinking_water": "yes"},
        },
        source_version="osm-pbf-test",
    )

    assert row is not None
    assert row.category_slug == "pramen"
    assert row.slug == "pramen-osm-123"
    assert row.name == "Pramen"
    assert row.lon == 14.40139
    assert row.lat == 49.99528
    assert row.source == "osm"
    assert row.source_id == "osm:node:123"
    assert row.source_version == "osm-pbf-test"
    assert row.confidence == "medium"
    assert row.metadata["osm_node_id"] == 123


def test_spring_to_row_rejects_bad_coordinates() -> None:
    assert (
        spring_to_row(
            {
                "node_id": 1,
                "lon": 200.0,
                "lat": 50.0,
                "name": "Bad",
                "tags": {"natural": "spring", "name": "Bad"},
            },
            source_version="v1",
        )
        is None
    )


def test_rows_from_payload_skips_rejected_rows() -> None:
    payload = {
        "candidates": [
            {
                "node_id": 1,
                "lon": 14.0,
                "lat": 50.0,
                "name": "Good",
                "tags": {"natural": "spring", "name": "Good"},
            },
            {
                "node_id": 2,
                "lon": 14.0,
                "lat": 50.0,
                "name": "",
                "tags": {"natural": "spring"},
            },
        ]
    }

    rows = rows_from_payload(payload, source_version="v1")

    assert [row.source_id for row in rows] == ["osm:node:1"]


def row_for(source_id: str, lon: float, lat: float) -> LaunchCandidate:
    source = "osm" if source_id.startswith("osm:") else "test"
    return LaunchCandidate(
        category_slug="pramen",
        slug=f"pramen-{source_id.replace(':', '-')}",
        name=f"Test spring {source_id}",
        lon=lon,
        lat=lat,
        source=source,
        source_id=source_id,
        source_version="test",
        confidence="medium",
        metadata={"permanence": "perennial", "osm_node_id": 0},
    )


async def _delete_rows(db_session, source_ids: list[str]) -> None:
    await db_session.execute(
        text("DELETE FROM pois WHERE source_id = ANY(:source_ids)"),
        {"source_ids": source_ids},
    )
    await db_session.commit()


@pytest.mark.asyncio
async def test_load_rows_skips_spring_near_seed(db_session) -> None:
    source_id = "osm:node:test-morava-near-seed"
    try:
        stats = await load_rows(
            db_session,
            [row_for(source_id, 16.8493899, 50.2051284)],
        )
        assert stats["skipped_seed_nearby"] == 1
        assert stats["inserted"] == 0
        assert stats["total"] == 1
        stored = await db_session.execute(
            text("SELECT id FROM pois WHERE source_id = :source_id"),
            {"source_id": source_id},
        )
        assert stored.fetchone() is None
    finally:
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_rows_inserts_and_is_idempotent(db_session) -> None:
    source_id = "osm:node:test-spring-far"
    rows = [row_for(source_id, 12.5, 49.5)]
    try:
        first = await load_rows(db_session, rows)
        assert first["inserted"] == 1
        second = await load_rows(db_session, rows)
        assert second["inserted"] == 0
        assert second["skipped_exists"] == 1
    finally:
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_rows_uses_normal_100m_dedup(db_session) -> None:
    anchor_id = "test:spring-anchor"
    source_id = "test:spring-nearby"
    try:
        await db_session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
                "'test-spring-anchor', 'Anchor', "
                "ST_GeogFromText('SRID=4326;POINT(12.5 49.5)'), "
                "'test', :anchor_id, 'test', 'low', 'published', '{}'::jsonb)"
            ),
            {"anchor_id": anchor_id},
        )
        await db_session.commit()

        stats = await load_rows(db_session, [row_for(source_id, 12.5005, 49.5)])

        assert stats["inserted"] == 0
        assert stats["skipped_nearby"] == 1
        assert stats["updated"] == 0
        anchor = await db_session.execute(
            text("SELECT source_id, confidence FROM pois WHERE source_id = :source_id"),
            {"source_id": anchor_id},
        )
        assert anchor.fetchone() == (anchor_id, "low")
    finally:
        await _delete_rows(db_session, [anchor_id, source_id])
