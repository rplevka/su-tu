"""Tests for mapping stream sources to pramen POI rows."""

from __future__ import annotations

import json

import pytest
from sqlalchemy import text

from etl.launch_volume import LaunchCandidate
from etl.load_pbf_stream_sources import (
    _dedup_publishable_rows,
    load_stream_rows,
    normalize_water_name,
    point_in_cz_sk,
    river_names_match,
    rows_from_payload,
    spring_marks_river_source,
    stream_source_metadata,
    stream_source_name,
    stream_source_to_row,
    water_names_match,
)


def test_stream_source_maps_to_low_confidence_pramen() -> None:
    row = stream_source_to_row(
        {
            "relation_id": 18933463,
            "node_id": 954540198,
            "way_id": 1049894880,
            "member_role": "main_stream",
            "name": "Nížkovický potok",
            "waterway": "stream",
            "lon": 16.9086683,
            "lat": 49.1006935,
            "unnamed_continuation": True,
            "unnamed_length_m": 123.4,
            "tags": {
                "name": "Nížkovický potok",
                "waterway": "stream",
                "wikidata": "Q123041897",
            },
        },
        source_version="osm-pbf-2026-12-10",
    )

    assert row is not None
    assert row.category_slug == "pramen"
    assert row.slug == "pramen-stream-18933463"
    assert row.name == "Nížkovický potok"
    assert row.lon == 16.9086683
    assert row.lat == 49.1006935
    assert row.source == "osm"
    assert row.source_id == "osm:relation:18933463"
    assert row.source_version == "osm-pbf-2026-12-10"
    assert row.confidence == "low"
    assert row.metadata["point_type"] == "stream_source"
    assert row.metadata["requires_review"] is True
    assert row.metadata["source_method"] == "connected_named_network"
    assert row.metadata["source_confidence"] == "low"
    assert row.metadata["unnamed_continuation"] is True
    assert row.metadata["unnamed_length_m"] == 123.4


def test_way_stream_source_maps_to_pramen_with_stable_component_id() -> None:
    row = stream_source_to_row(
        {
            "source_id": "osm:way:81899066",
            "relation_id": None,
            "component_way_id": 81899066,
            "node_id": 952914454,
            "way_id": 81899066,
            "member_role": "",
            "name": "Němčanský potok",
            "waterway": "stream",
            "lon": 16.9102202,
            "lat": 49.1778234,
            "tags": {"name": "Němčanský potok", "waterway": "stream"},
            "source_confidence": "high",
            "anchor_confluence_id": 5459,
            "gap_snapped_m": 0.0,
            "lake_bridge_m": 0.0,
            "branch_count": 0,
        },
        source_version="connected-2026-12-22-way-components",
    )

    assert row is not None
    assert row.category_slug == "pramen"
    assert row.slug == "pramen-stream-osm-way-81899066"
    assert row.name == "Němčanský potok"
    assert row.lon == 16.9102202
    assert row.lat == 49.1778234
    assert row.source == "osm"
    assert row.source_id == "osm:way:81899066"
    assert row.source_version == "connected-2026-12-22-way-components"
    assert row.confidence == "medium"
    assert row.metadata == {
        "point_type": "stream_source",
        "spring_type": "stream_source",
        "requires_review": True,
        "waterway": "stream",
        "osm_component_way_id": 81899066,
        "osm_node_id": 952914454,
        "osm_way_id": 81899066,
        "member_role": "",
        "name": "Němčanský potok",
        "source_method": "connected_named_network",
        "source_confidence": "high",
        "anchor_confluence_id": 5459,
        "gap_snapped_m": 0.0,
        "lake_bridge_m": 0.0,
        "branch_count": 0,
        "unnamed_continuation": False,
        "unnamed_length_m": 0.0,
    }


def test_stream_source_name_prefers_czech_name() -> None:
    assert stream_source_name({"name": "Elbe", "name:cs": "Labe"}, "Elbe") == "Labe"
    assert stream_source_name({"name": "Test Creek"}, "Test Creek") == "Test Creek"
    assert stream_source_name({}, "Fallback") == "Fallback"


def test_stream_source_metadata_is_complete() -> None:
    metadata = stream_source_metadata(
        {
            "relation_id": 18933463,
            "node_id": 954540198,
            "way_id": 1049894880,
            "member_role": "main_stream",
            "name": "Nížkovický potok",
            "waterway": "stream",
            "tags": {
                "name": "Nížkovický potok",
                "waterway": "stream",
                "wikidata": "Q123041897",
                "dibavod:id": "415950000100",
                "wikipedia": "cs:Nížkovický potok",
            },
        }
    )

    assert metadata == {
        "point_type": "stream_source",
        "spring_type": "stream_source",
        "requires_review": True,
        "waterway": "stream",
        "osm_relation_id": 18933463,
        "osm_node_id": 954540198,
        "osm_way_id": 1049894880,
        "member_role": "main_stream",
        "name": "Nížkovický potok",
        "wikidata": "Q123041897",
        "dibavod:id": "415950000100",
        "wikipedia": "cs:Nížkovický potok",
        "source_method": "connected_named_network",
        "source_confidence": "low",
        "anchor_confluence_id": None,
        "gap_snapped_m": 0.0,
        "lake_bridge_m": 0.0,
        "branch_count": 0,
        "unnamed_continuation": False,
        "unnamed_length_m": 0.0,
    }


def test_stream_source_metadata_copies_confidence_fields() -> None:
    metadata = stream_source_metadata(
        {
            "relation_id": 123,
            "node_id": 1,
            "way_id": 2,
            "member_role": "main_stream",
            "waterway": "stream",
            "tags": {"name": "Test", "waterway": "stream"},
            "source_confidence": "high",
            "anchor_confluence_id": 7,
            "gap_snapped_m": 12.5,
            "lake_bridge_m": 3.0,
            "branch_count": 2,
        }
    )

    assert metadata["source_confidence"] == "high"
    assert metadata["anchor_confluence_id"] == 7
    assert metadata["gap_snapped_m"] == 12.5
    assert metadata["lake_bridge_m"] == 3.0
    assert metadata["branch_count"] == 2


def test_stream_source_to_row_maps_source_confidence_to_poi_confidence() -> None:
    item = {
        "relation_id": 123,
        "node_id": 1,
        "way_id": 2,
        "member_role": "main_stream",
        "waterway": "stream",
        "lon": 16.9,
        "lat": 49.1,
        "tags": {"name": "Test", "waterway": "stream"},
    }

    high = stream_source_to_row({**item, "source_confidence": "high"}, source_version="v1")
    medium = stream_source_to_row({**item, "source_confidence": "medium"}, source_version="v1")
    missing = stream_source_to_row(item, source_version="v1")

    assert high is not None
    assert medium is not None
    assert missing is not None
    assert high.confidence == "medium"
    assert medium.confidence == "low"
    assert missing.confidence == "low"


def test_stream_source_metadata_keeps_original_osm_name() -> None:
    metadata = stream_source_metadata(
        {
            "relation_id": 123822,
            "node_id": 1,
            "way_id": 2,
            "member_role": "main_stream",
            "name": "Labe",
            "waterway": "river",
            "tags": {"name": "Elbe", "name:cs": "Labe", "waterway": "river"},
        }
    )

    assert metadata["name"] == "Elbe"
    assert metadata["name:cs"] == "Labe"


def test_stream_source_to_row_rejects_bad_coordinates() -> None:
    assert (
        stream_source_to_row(
            {
                "relation_id": 1,
                "node_id": 2,
                "way_id": 3,
                "member_role": "main_stream",
                "name": "Bad",
                "waterway": "stream",
                "lon": 200.0,
                "lat": 50.0,
                "tags": {"waterway": "stream", "name": "Bad"},
            },
            source_version="v1",
        )
        is None
    )


def test_rows_from_payload_skips_unnamed_rows() -> None:
    payload = {
        "candidates": [
            {
                "relation_id": 1,
                "node_id": 2,
                "way_id": 3,
                "member_role": "main_stream",
                "name": "Good",
                "waterway": "stream",
                "lon": 16.9,
                "lat": 49.1,
                "tags": {"waterway": "stream", "name": "Good"},
            },
            {
                "relation_id": 4,
                "node_id": 5,
                "way_id": 6,
                "member_role": "main_stream",
                "name": "",
                "waterway": "stream",
                "lon": 16.9,
                "lat": 49.1,
                "tags": {"waterway": "stream"},
            },
        ]
    }

    rows = rows_from_payload(payload, source_version="v1")

    assert [row.source_id for row in rows] == ["osm:relation:1"]


def row_for(
    source_id: str,
    lon: float,
    lat: float,
    name: str | None = None,
    metadata: dict | None = None,
) -> LaunchCandidate:
    return LaunchCandidate(
        category_slug="pramen",
        slug=f"pramen-{source_id.replace(':', '-')}",
        name=name or f"Test stream {source_id}",
        lon=lon,
        lat=lat,
        source="osm" if source_id.startswith("osm:") else "test",
        source_id=source_id,
        source_version="test",
        confidence="low",
        metadata={
            "point_type": "stream_source",
            "requires_review": True,
            "source_confidence": "high",
            **(metadata or {}),
        },
    )


def test_stream_source_dedup_prefers_relation_over_way_at_same_confidence() -> None:
    relation = row_for(
        "osm:relation:9002",
        13.55,
        49.65,
        "Zelezny potok",
        {"osm_relation_id": 9002},
    )
    way = row_for(
        "osm:way:81899066",
        13.55,
        49.65,
        "Zelezny potok",
        {"osm_component_way_id": 81899066},
    )

    kept, losers = _dedup_publishable_rows([way, relation])

    assert [row.source_id for row in kept] == ["osm:relation:9002"]
    assert [row.source_id for row in losers] == ["osm:way:81899066"]
    assert "candidate_relation_ids" not in kept[0].metadata
    assert "candidate_source_ids" not in kept[0].metadata


async def _delete_rows(db_session, source_ids: list[str]) -> None:
    await db_session.execute(
        text("DELETE FROM pois WHERE source_id = ANY(:source_ids)"),
        {"source_ids": source_ids},
    )
    await db_session.commit()


async def _insert_stream_stub(db_session, source_id: str, name: str) -> None:
    await db_session.execute(
        text(
            "INSERT INTO pois (category_id, slug, name, geom, source, "
            "source_id, source_version, confidence, status, metadata) "
            "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
            ":slug, :name, ST_GeogFromText('SRID=4326;POINT(13.4 49.6)'), "
            "'test', :source_id, 'test', 'low', 'hidden', "
            '\'{"point_type": "stream_source"}\'::jsonb)'
        ),
        {
            "slug": source_id.replace(":", "-"),
            "name": name,
            "source_id": source_id,
        },
    )
    await db_session.commit()


async def _insert_stream_poi(
    db_session,
    source_id: str,
    *,
    lon: float = 13.5,
    lat: float = 49.7,
    name: str = "Seed stream",
    status: str = "published",
    confidence: str = "low",
    metadata: dict | None = None,
) -> None:
    await db_session.execute(
        text(
            "INSERT INTO pois (category_id, slug, name, geom, source, "
            "source_id, source_version, confidence, status, metadata) "
            "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
            ":slug, :name, ST_GeogFromText(:wkt), 'osm', :source_id, "
            "'test', :confidence, :status, CAST(:metadata AS jsonb))"
        ),
        {
            "slug": source_id.replace(":", "-"),
            "name": name,
            "wkt": f"SRID=4326;POINT({lon} {lat})",
            "source_id": source_id,
            "confidence": confidence,
            "status": status,
            "metadata": json.dumps(
                {
                    "point_type": "stream_source",
                    "source_method": "relation_upstream_leaf",
                    **(metadata or {}),
                }
            ),
        },
    )
    await db_session.commit()


@pytest.mark.asyncio
async def test_load_stream_rows_uses_normal_100m_dedup(db_session) -> None:
    anchor_id = "test:stream-anchor"
    source_id = "osm:relation:test-stream-near"
    try:
        await db_session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
                "'test-stream-anchor', 'Anchor', "
                "ST_GeogFromText('SRID=4326;POINT(13.5 49.7)'), "
                "'test', :anchor_id, 'test', 'low', 'published', "
                '\'{"point_type": "stream_source"}\'::jsonb)'
            ),
            {"anchor_id": anchor_id},
        )
        await db_session.commit()

        stats = await load_stream_rows(
            db_session,
            [row_for(source_id, 13.5005, 49.7)],
        )

        assert stats["inserted"] == 0
        assert stats["skipped_nearby"] == 1
        assert stats["updated"] == 0
    finally:
        await _delete_rows(db_session, [anchor_id, source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_inserts_and_is_idempotent(db_session) -> None:
    source_id = "osm:relation:test-stream-far"
    rows = [row_for(source_id, 13.6, 49.6)]
    try:
        first = await load_stream_rows(db_session, rows)
        assert first["inserted"] == 1
        second = await load_stream_rows(db_session, rows)
        assert second["inserted"] == 0
        assert second["skipped_exists"] == 1
    finally:
        await _delete_rows(db_session, [source_id])


def test_water_names_match_handlovka_spring() -> None:
    assert normalize_water_name("Prameň Handlovky") == "handlovky"
    assert normalize_water_name("Handlovka") == "handlovka"
    assert water_names_match("Handlovka", "Prameň Handlovky") is True
    assert water_names_match("Úpa", "Pramen Úpy") is True
    assert water_names_match("Rokytka", "Prameniště Rokytky") is True
    assert water_names_match("Suchý potok", "Suchý jarok") is False
    assert water_names_match("Svidovský potok", "Stanišovský potok") is False


def test_river_names_match_requires_all_significant_stems() -> None:
    assert river_names_match("Nitra", "Prameň rieky Nitra") is True
    assert river_names_match("Revúca", "prameň rieky Revúca") is True
    assert river_names_match("Ipoltica", "Ipoltica") is True
    assert river_names_match("Orava", "Prameň rieky Biela Orava") is False
    assert river_names_match("Suchý potok", "Suchý jarok") is False
    assert spring_marks_river_source("Prameň rieky Nitra") is True
    assert spring_marks_river_source("Zlatý pramen") is False


@pytest.mark.asyncio
async def test_load_stream_rows_skips_named_spring_within_5km(db_session) -> None:
    spring_id = "test:handlovka-spring"
    stream_id = "osm:relation:test-handlovka-stream"
    try:
        await db_session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
                "'test-handlovka-spring', 'Prameň Handlovky', "
                "ST_GeogFromText('SRID=4326;POINT(13.5 49.7)'), "
                "'test', :spring_id, 'test', 'medium', 'published', '{}'::jsonb)"
            ),
            {"spring_id": spring_id},
        )
        await db_session.commit()

        stats = await load_stream_rows(
            db_session,
            [row_for(stream_id, 13.52, 49.7, "Handlovka")],
        )

        assert stats["inserted"] == 0
        assert stats["skipped_spring_match"] == 1
    finally:
        await _delete_rows(db_session, [spring_id, stream_id])


@pytest.mark.asyncio
async def test_load_stream_rows_skips_river_spring_within_20km(db_session) -> None:
    spring_id = "test:nitra-spring"
    stream_id = "osm:relation:test-nitra-stream"
    try:
        await db_session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
                "'test-nitra-spring', 'Prameň rieky Nitra', "
                "ST_GeogFromText('SRID=4326;POINT(13.5 49.7)'), "
                "'test', :spring_id, 'test', 'medium', 'published', '{}'::jsonb)"
            ),
            {"spring_id": spring_id},
        )
        await db_session.commit()

        stats = await load_stream_rows(
            db_session,
            [row_for(stream_id, 13.5, 49.77, "Nitra", {"waterway": "river"})],
        )

        assert stats["inserted"] == 0
        assert stats["skipped_spring_match"] == 1
    finally:
        await _delete_rows(db_session, [spring_id, stream_id])


@pytest.mark.asyncio
async def test_load_stream_rows_keeps_distant_stream_without_river_tag(db_session) -> None:
    spring_id = "test:hlboky-spring"
    stream_id = "osm:relation:test-hlboky-stream"
    try:
        await db_session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
                "'test-hlboky-spring', 'Hlboký potok', "
                "ST_GeogFromText('SRID=4326;POINT(13.5 49.7)'), "
                "'test', :spring_id, 'test', 'medium', 'published', '{}'::jsonb)"
            ),
            {"spring_id": spring_id},
        )
        await db_session.commit()

        stats = await load_stream_rows(
            db_session,
            [row_for(stream_id, 13.5, 49.84, "Hlboký potok", {"waterway": "stream"})],
        )

        assert stats["inserted"] == 1
        assert stats["skipped_spring_match"] == 0
    finally:
        await _delete_rows(db_session, [spring_id, stream_id])


@pytest.mark.asyncio
async def test_load_stream_rows_skips_explicit_river_source_within_30km(db_session) -> None:
    spring_id = "test:revuca-spring"
    stream_id = "osm:relation:test-revuca-stream"
    try:
        await db_session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
                "'test-revuca-spring', 'prameň rieky Revúca', "
                "ST_GeogFromText('SRID=4326;POINT(13.5 49.7)'), "
                "'test', :spring_id, 'test', 'medium', 'published', '{}'::jsonb)"
            ),
            {"spring_id": spring_id},
        )
        await db_session.commit()

        stats = await load_stream_rows(
            db_session,
            [row_for(stream_id, 13.5, 49.925, "Revúca", {"waterway": "river"})],
        )

        assert stats["inserted"] == 0
        assert stats["skipped_spring_match"] == 1
    finally:
        await _delete_rows(db_session, [spring_id, stream_id])


@pytest.mark.asyncio
async def test_load_stream_rows_keeps_river_spring_beyond_15km_without_marker(db_session) -> None:
    spring_id = "test:zlaty-spring"
    stream_id = "osm:relation:test-zlaty-stream"
    stub_ids = [f"test:zlaty-stub-{index}" for index in range(3)]
    try:
        for stub_id in stub_ids:
            await _insert_stream_stub(db_session, stub_id, "Zlatý potok")
        await db_session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
                "'test-zlaty-spring', 'Zlatý pramen', "
                "ST_GeogFromText('SRID=4326;POINT(13.5 49.7)'), "
                "'test', :spring_id, 'test', 'medium', 'published', '{}'::jsonb)"
            ),
            {"spring_id": spring_id},
        )
        await db_session.commit()

        stats = await load_stream_rows(
            db_session,
            [row_for(stream_id, 13.5, 49.926, "Zlatý potok", {"waterway": "river"})],
        )

        assert stats["inserted"] == 1
        assert stats["skipped_spring_match"] == 0
    finally:
        await _delete_rows(db_session, [spring_id, stream_id, *stub_ids])


@pytest.mark.asyncio
async def test_load_stream_rows_stages_low_confidence(db_session) -> None:
    source_id = "osm:relation:test-low-confidence"
    row = row_for(source_id, 13.5, 49.7, "Test")
    row.metadata["source_confidence"] = "low"

    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["inserted"] == 0
        assert stats["staged_low_confidence"] == 1
        status = await db_session.scalar(
            text("SELECT status FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        reason = await db_session.scalar(
            text("SELECT reason FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert status == "pending"
        assert reason == "low_confidence_stream_source"
    finally:
        await db_session.execute(
            text("DELETE FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        await db_session.commit()
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_stages_low_confidence_idempotently(db_session) -> None:
    source_id = "osm:relation:test-low-confidence-again"
    row = row_for(source_id, 13.51, 49.71, "Test again")
    row.metadata["source_confidence"] = "low"

    try:
        await load_stream_rows(db_session, [row])
        await load_stream_rows(db_session, [row])

        count = await db_session.scalar(
            text("SELECT count(*) FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert count == 1
    finally:
        await db_session.execute(
            text("DELETE FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        await db_session.commit()
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_keeps_publishable_connected_row(db_session) -> None:
    source_id = "osm:relation:test-connected-publish"
    row = row_for(source_id, 13.7, 49.7, "Test connected")
    row.confidence = "medium"
    row.metadata.update(
        {
            "source_method": "connected_named_network",
            "source_confidence": "high",
        }
    )

    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["inserted"] == 1
        assert stats["hidden_stale"] == 0
        status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert status == "published"
    finally:
        await db_session.execute(
            text("DELETE FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        await db_session.commit()
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_hides_stale_connected_row(db_session) -> None:
    stale_id = "osm:relation:test-stale-connected"
    await db_session.execute(
        text(
            "INSERT INTO pois (category_id, slug, name, geom, source, source_id, "
            "source_version, confidence, status, metadata) "
            "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
            "'test-stale-connected', 'Stale', "
            "ST_GeogFromText('SRID=4326;POINT(13.5 49.7)'), 'osm', :source_id, "
            "'test', 'low', 'published', "
            '\'{"point_type":"stream_source","source_method":"connected_named_network"}\'::jsonb)'
        ),
        {"source_id": stale_id},
    )
    await db_session.commit()

    try:
        stats = await load_stream_rows(db_session, [])
        assert stats["hidden_stale"] >= 1
        status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": stale_id},
        )
        assert status == "hidden"
    finally:
        await _delete_rows(db_session, [stale_id])


@pytest.mark.asyncio
async def test_load_stream_rows_keeps_stale_when_hide_disabled(db_session) -> None:
    stale_id = "osm:relation:test-stale-kept"
    await _insert_stream_poi(
        db_session,
        stale_id,
        metadata={
            "source_method": "connected_named_network",
            "source_confidence": "high",
        },
    )

    try:
        stats = await load_stream_rows(db_session, [], hide_stale=False)

        assert stats["hidden_stale"] == 0
        status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": stale_id},
        )
        assert status == "published"
    finally:
        await _delete_rows(db_session, [stale_id])


@pytest.mark.asyncio
async def test_load_stream_rows_refreshes_hidden_row(db_session) -> None:
    source_id = "osm:relation:test-refresh-hidden"
    await _insert_stream_poi(
        db_session,
        source_id,
        lon=12.4,
        lat=49.4,
        name="Old name",
        status="hidden",
        metadata={
            "source_method": "connected_named_network",
            "source_confidence": "low",
            "branch_count": 0,
        },
    )
    row = row_for(source_id, 13.75, 49.75, "New name")
    row.confidence = "medium"
    row.source_version = "new-version"
    row.metadata.update(
        {
            "source_method": "connected_named_network",
            "source_confidence": "high",
            "branch_count": 2,
        }
    )

    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["refreshed_existing"] == 1
        assert stats["inserted"] == 0
        result = await db_session.execute(
            text(
                "SELECT name, status, confidence, source_version, "
                "ST_X(geom::geometry), ST_Y(geom::geometry), metadata "
                "FROM pois WHERE source_id=:source_id"
            ),
            {"source_id": source_id},
        )
        name, status, confidence, version, lon, lat, metadata = result.one()
        assert name == "New name"
        assert status == "published"
        assert confidence == "medium"
        assert version == "new-version"
        assert lon == pytest.approx(13.75)
        assert lat == pytest.approx(49.75)
        assert metadata["source_confidence"] == "high"
        assert metadata["branch_count"] == 2
    finally:
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_refreshes_old_method_row(db_session) -> None:
    source_id = "osm:relation:test-refresh-old-method"
    await _insert_stream_poi(
        db_session,
        source_id,
        metadata={
            "source_method": "relation_upstream_leaf",
            "source_confidence": "low",
        },
    )
    row = row_for(source_id, 13.8, 49.8, "Refreshed stream")
    row.confidence = "medium"
    row.metadata.update(
        {
            "source_method": "connected_named_network",
            "source_confidence": "high",
        }
    )

    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["refreshed_existing"] == 1
        result = await db_session.execute(
            text("SELECT status, confidence, metadata FROM pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        status, confidence, metadata = result.one()
        assert status == "published"
        assert confidence == "medium"
        assert metadata["source_method"] == "connected_named_network"
        assert metadata["source_confidence"] == "high"
    finally:
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_low_confidence_hides_existing_row(db_session) -> None:
    source_id = "osm:relation:test-low-hides-existing"
    await _insert_stream_poi(
        db_session,
        source_id,
        metadata={
            "source_method": "relation_upstream_leaf",
            "source_confidence": "medium",
        },
    )
    row = row_for(source_id, 13.9, 49.9, "Now low")
    row.metadata["source_confidence"] = "low"

    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["inserted"] == 0
        assert stats["staged_low_confidence"] == 1
        assert stats["hidden_low_existing"] == 1
        status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert status == "hidden"
    finally:
        await db_session.execute(
            text("DELETE FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        await db_session.commit()
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_stages_unknown_confidence(db_session) -> None:
    source_id = "osm:relation:test-unknown-confidence"
    row = row_for(source_id, 13.6, 49.6, "Unknown confidence")
    row.metadata["source_confidence"] = "unexpected"

    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["inserted"] == 0
        assert stats["staged_low_confidence"] == 1
        status = await db_session.scalar(
            text("SELECT status FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert status == "pending"
    finally:
        await db_session.execute(
            text("DELETE FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        await db_session.commit()
        await _delete_rows(db_session, [source_id])


def test_stream_source_metadata_guards_malformed_numeric_fields() -> None:
    metadata = stream_source_metadata(
        {
            "relation_id": 123,
            "node_id": 1,
            "way_id": 2,
            "member_role": "main_stream",
            "waterway": "stream",
            "tags": {"name": "Test", "waterway": "stream"},
            "source_confidence": "unexpected",
            "anchor_confluence_id": "not-a-number",
            "gap_snapped_m": "not-a-number",
            "lake_bridge_m": "inf",
            "branch_count": "not-a-number",
        }
    )

    assert metadata["source_confidence"] == "low"
    assert metadata["anchor_confluence_id"] is None
    assert metadata["gap_snapped_m"] == 0.0
    assert metadata["lake_bridge_m"] == 0.0
    assert metadata["branch_count"] == 0


def test_point_in_cz_sk_accepts_both_countries_and_rejects_hungary() -> None:
    assert point_in_cz_sk(14.4378, 50.0755) is True
    assert point_in_cz_sk(17.1077, 48.1486) is True
    assert point_in_cz_sk(19.0402, 47.4979) is False


@pytest.mark.asyncio
async def test_load_stream_rows_skips_outside_boundary(db_session) -> None:
    source_id = "osm:relation:test-outside-boundary"
    row = row_for(source_id, 19.0402, 47.4979, "Hungary stream")

    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["skipped_outside_boundary"] == 1
        assert stats["inserted"] == 0
        assert stats["staged_low_confidence"] == 0
        count = await db_session.scalar(
            text("SELECT count(*) FROM pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert count == 0
    finally:
        await db_session.execute(
            text("DELETE FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        await db_session.commit()
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_hides_existing_outside_boundary_row(db_session) -> None:
    source_id = "osm:relation:test-outside-existing"
    await _insert_stream_poi(
        db_session,
        source_id,
        lon=19.0402,
        lat=47.4979,
        metadata={
            "source_method": "connected_named_network",
            "source_confidence": "high",
        },
    )
    row = row_for(source_id, 19.0401, 47.4978, "Hungary stream refreshed")
    row.confidence = "medium"

    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["skipped_outside_boundary"] == 1
        assert stats["refreshed_existing"] == 0
        status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert status == "hidden"
    finally:
        await _delete_rows(db_session, [source_id])


async def _insert_spring_poi(
    db_session,
    source_id: str,
    *,
    lon: float = 13.5,
    lat: float = 49.7,
    name: str = "Pramen Testu",
) -> None:
    await db_session.execute(
        text(
            "INSERT INTO pois (category_id, slug, name, geom, source, "
            "source_id, source_version, confidence, status, metadata) "
            "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
            ":slug, :name, ST_GeogFromText(:wkt), 'test', :source_id, "
            "'test', 'medium', 'published', '{}'::jsonb)"
        ),
        {
            "slug": source_id.replace(":", "-"),
            "name": name,
            "wkt": f"SRID=4326;POINT({lon} {lat})",
            "source_id": source_id,
        },
    )
    await db_session.commit()


async def _insert_staging_row(
    db_session,
    source_id: str,
    status: str,
) -> None:
    await db_session.execute(
        text(
            "INSERT INTO staging_pois (category_slug, name, geom, source, "
            "source_id, source_version, confidence, metadata, status, reason) "
            "VALUES ('pramen', 'Staged', "
            "ST_GeogFromText('SRID=4326;POINT(13.5 49.7)'), 'osm', :source_id, "
            "'test', 'low', '{}'::jsonb, :status, 'low_confidence_stream_source')"
        ),
        {"source_id": source_id, "status": status},
    )
    await db_session.commit()


async def _delete_staging(db_session, source_id: str) -> None:
    await db_session.execute(
        text("DELETE FROM staging_pois WHERE source_id=:source_id"),
        {"source_id": source_id},
    )
    await db_session.commit()


@pytest.mark.asyncio
async def test_load_stream_rows_skips_row_within_100m_of_any_spring(db_session) -> None:
    spring_id = "test:proximity-spring"
    source_id = "osm:relation:test-spring-proximity"
    row = row_for(source_id, 13.5002, 49.7001, "Neznamy potok")
    try:
        await _insert_spring_poi(db_session, spring_id)

        stats = await load_stream_rows(db_session, [row])

        assert stats["skipped_spring_nearby"] == 1
        assert stats["inserted"] == 0
        assert stats["refreshed_existing"] == 0
        count = await db_session.scalar(
            text("SELECT count(*) FROM pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert count == 0
    finally:
        await _delete_staging(db_session, source_id)
        await _delete_rows(db_session, [spring_id, source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_does_not_stage_low_row_near_spring(db_session) -> None:
    spring_id = "test:proximity-low-spring"
    source_id = "osm:relation:test-spring-proximity-low"
    await _insert_stream_poi(
        db_session,
        source_id,
        lon=13.5,
        lat=49.7,
        status="published",
        metadata={"source_confidence": "medium"},
    )
    row = row_for(source_id, 13.5, 49.7, "Neznamy potok")
    row.metadata["source_confidence"] = "low"
    try:
        await _insert_spring_poi(db_session, spring_id, name="Jiny pramen")

        stats = await load_stream_rows(db_session, [row])

        assert stats["skipped_spring_nearby"] == 1
        assert stats["staged_low_confidence"] == 0
        staged = await db_session.scalar(
            text("SELECT count(*) FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert staged == 0
        status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert status == "hidden"
    finally:
        await _delete_staging(db_session, source_id)
        await _delete_rows(db_session, [spring_id, source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_dedups_same_name_rows_at_same_point(db_session) -> None:
    keeper_id = "osm:relation:9001"
    loser_id = "osm:relation:9002"
    loser_row = row_for(loser_id, 13.55, 49.65, "Zelezny potok")
    await _insert_stream_poi(
        db_session,
        loser_id,
        lon=13.55,
        lat=49.65,
        name="Zelezny potok",
        status="published",
        metadata={"source_confidence": "high"},
    )
    keeper_row = row_for(keeper_id, 13.55, 49.65, "Zelezny potok")
    try:
        stats = await load_stream_rows(db_session, [keeper_row, loser_row])

        assert stats["deduplicated_publishable"] == 1
        keeper_status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": keeper_id},
        )
        loser_status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": loser_id},
        )
        metadata = await db_session.scalar(
            text("SELECT metadata FROM pois WHERE source_id=:source_id"),
            {"source_id": keeper_id},
        )
        assert keeper_status == "published"
        assert loser_status == "hidden"
        assert metadata["candidate_relation_ids"] == [9002]
    finally:
        await _delete_rows(db_session, [keeper_id, loser_id])


@pytest.mark.asyncio
async def test_load_stream_rows_does_not_revive_admin_hidden_row(db_session) -> None:
    source_id = "osm:relation:test-admin-hidden"
    await _insert_stream_poi(
        db_session,
        source_id,
        lon=13.3,
        lat=49.3,
        status="hidden",
        metadata={
            "source_method": "connected_named_network",
            "source_confidence": "low",
            "hidden_by_admin": True,
        },
    )
    row = row_for(source_id, 13.31, 49.31, "Admin hidden stream")
    row.confidence = "medium"
    row.metadata.update(
        {
            "source_method": "connected_named_network",
            "source_confidence": "high",
        }
    )
    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["refreshed_existing"] == 0
        status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert status == "hidden"
    finally:
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
@pytest.mark.parametrize("decision", ["approved", "rejected"])
async def test_load_stream_rows_preserves_moderated_staging_rows(db_session, decision: str) -> None:
    source_id = f"osm:relation:test-staging-{decision}"
    await _insert_staging_row(db_session, source_id, decision)
    row = row_for(source_id, 13.45, 49.45, "Staged kept")
    row.metadata["source_confidence"] = "low"
    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["staged_low_confidence"] == 0
        status = await db_session.scalar(
            text("SELECT status FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert status == decision
    finally:
        await _delete_staging(db_session, source_id)
        await _delete_rows(db_session, [source_id])
