"""Tests for mapping stream sources to pramen POI rows."""

from __future__ import annotations

from etl.load_pbf_stream_sources import (
    rows_from_payload,
    stream_source_metadata,
    stream_source_name,
    stream_source_to_row,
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
    assert row.metadata["source_method"] == "relation_first_main_stream_way"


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
        "source_method": "relation_first_main_stream_way",
    }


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
