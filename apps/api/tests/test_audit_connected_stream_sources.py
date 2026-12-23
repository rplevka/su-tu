"""Tests for the read-only connected stream source audit."""

from __future__ import annotations

from etl.audit_connected_stream_sources import (
    SpringRow,
    StreamRow,
    duplicate_pairs,
    spring_hits,
)


def _stream(
    row_id: int,
    lon: float,
    lat: float,
    name: str = "Zelezny potok",
    status: str = "published",
) -> StreamRow:
    return StreamRow(
        id=row_id,
        name=name,
        lon=lon,
        lat=lat,
        status=status,
        source_confidence="high",
    )


def test_duplicate_pairs_detects_rows_within_100m() -> None:
    streams = [
        _stream(1, 13.5, 49.7),
        _stream(2, 13.5005, 49.7, name="Jiny potok"),
        _stream(3, 13.6, 49.7, name="Daleko"),
    ]

    pairs = duplicate_pairs(streams)

    assert [(first, second) for first, second, _name, _distance in pairs] == [(1, 2)]
    assert pairs[0][3] <= 100.0


def test_duplicate_pairs_ignores_hidden_rows() -> None:
    streams = [
        _stream(1, 13.5, 49.7),
        _stream(2, 13.5005, 49.7, status="hidden"),
    ]

    assert duplicate_pairs(streams) == []


def test_spring_hits_detects_any_spring_name() -> None:
    streams = [_stream(1, 13.5, 49.7, name="Neznamy potok")]
    springs = [SpringRow(9, "Jiny pramen", 13.5002, 49.7001)]

    hits = spring_hits(streams, springs)

    assert len(hits) == 1
    assert hits[0][0] == 1
    assert hits[0][2] == 9


def test_spring_hits_respects_radius() -> None:
    streams = [_stream(1, 13.5, 49.7)]
    springs = [SpringRow(9, "Daleky pramen", 13.52, 49.7)]

    assert spring_hits(streams, springs) == []
