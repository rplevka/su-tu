"""Tests for country boundary extraction."""

from __future__ import annotations

import json
import struct
import zlib
from pathlib import Path

from shapely.geometry import Point

from etl.country_boundaries import build_boundary, load_boundary, main, read_boundary_ways


def _varint(value: int) -> bytes:
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            return bytes(out)


def _zigzag(value: int) -> int:
    return (value << 1) ^ (value >> 63)


def _key(field: int, wire: int) -> bytes:
    return _varint((field << 3) | wire)


def _field_varint(field: int, value: int) -> bytes:
    return _key(field, 0) + _varint(value)


def _field_bytes(field: int, value: bytes) -> bytes:
    return _key(field, 2) + _varint(len(value)) + value


def _packed(field: int, values: list[int]) -> bytes:
    return _field_bytes(field, b"".join(_varint(value) for value in values))


def _packed_signed(field: int, values: list[int]) -> bytes:
    return _field_bytes(field, b"".join(_varint(_zigzag(value)) for value in values))


def _node(node_id: int, lon: float, lat: float) -> bytes:
    scale = 10_000_000
    return (
        _field_varint(1, _zigzag(node_id))
        + _field_varint(8, _zigzag(int(lat * scale)))
        + _field_varint(9, _zigzag(int(lon * scale)))
    )


def _way(way_id: int, refs: list[int]) -> bytes:
    deltas: list[int] = []
    previous = 0
    for ref in refs:
        deltas.append(ref - previous)
        previous = ref
    return _field_varint(1, way_id) + _packed_signed(8, deltas)


def _relation(relation_id: int, keys: list[int], vals: list[int], ways: list[int]) -> bytes:
    deltas: list[int] = []
    previous = 0
    for way_id in ways:
        deltas.append(way_id - previous)
        previous = way_id
    return (
        _field_varint(1, relation_id)
        + _packed(2, keys)
        + _packed(3, vals)
        + _packed(8, [7] * len(ways))
        + _packed_signed(9, deltas)
        + _packed(10, [1] * len(ways))
    )


def _boundary_pbf(path: Path) -> None:
    strings = ["", "type", "boundary", "admin_level", "2", "ISO3166-1", "CZ", "outer", "inner"]
    stringtable = b"".join(_field_bytes(1, value.encode()) for value in strings)
    nodes = b"".join(
        _field_bytes(1, _node(node_id, lon, lat))
        for node_id, lon, lat in (
            (1, 14.0, 50.0),
            (2, 14.0, 50.1),
            (3, 14.1, 50.1),
            (4, 14.1, 50.0),
        )
    )
    ways = b"".join(
        _field_bytes(3, _way(way_id, refs))
        for way_id, refs in (
            (10, [1, 2]),
            (11, [2, 3]),
            (12, [3, 4]),
            (13, [4, 1]),
        )
    )
    relation = _field_bytes(
        4,
        _relation(
            200,
            keys=[1, 3, 5],
            vals=[2, 4, 6],
            ways=[10, 11, 12, 13],
        ),
    )
    group = nodes + ways + relation
    block = (
        _field_bytes(1, stringtable)
        + _field_bytes(2, group)
        + _field_varint(17, 100)
        + _field_varint(19, 0)
        + _field_varint(20, 0)
    )

    def blob(kind: str, payload: bytes) -> bytes:
        compressed = zlib.compress(payload)
        body = _field_varint(2, len(payload)) + _field_bytes(3, compressed)
        header = _field_bytes(1, kind.encode()) + _field_varint(3, len(body))
        return struct.pack(">I", len(header)) + header + body

    path.write_bytes(blob("OSMHeader", b"") + blob("OSMData", block))


def test_read_boundary_ways_returns_outer_members(tmp_path: Path) -> None:
    pbf = tmp_path / "boundary.osm.pbf"
    _boundary_pbf(pbf)

    assert read_boundary_ways(pbf, 200) == (10, 11, 12, 13)


def test_build_boundary_covers_inside_and_rejects_outside(tmp_path: Path) -> None:
    pbf = tmp_path / "boundary.osm.pbf"
    _boundary_pbf(pbf)

    boundary = build_boundary(pbf, 200, simplify_deg=0.0)

    assert boundary.covers(Point(14.05, 50.05)) is True
    assert boundary.covers(Point(14.2, 50.05)) is False


def test_slovakia_boundary_fixture_accepts_and_rejects_points() -> None:
    boundary = load_boundary(
        Path(__file__).resolve().parents[1] / "etl/fixtures/slovakia_boundary.geojson"
    )

    for lon, lat in (
        (17.1077, 48.1486),
        (21.2611, 48.7164),
        (18.7408, 49.2194),
        (21.2393, 48.9978),
        (19.1462, 48.7395),
        (18.0862, 48.3069),
        (17.5872, 48.3709),
        (18.0444, 48.8945),
        (20.2985, 49.0512),
        (21.9163, 48.8877),
    ):
        assert boundary.covers(Point(lon, lat)) is True
    for lon, lat in (
        (14.4378, 50.0755),
        (16.6068, 49.1951),
        (16.3738, 48.2082),
        (19.0402, 47.4979),
        (21.0122, 52.2297),
        (19.9450, 50.0647),
        (13.5637857, 48.9625867),
    ):
        assert boundary.covers(Point(lon, lat)) is False


def test_cli_writes_boundary_geojson(tmp_path: Path) -> None:
    pbf = tmp_path / "boundary.osm.pbf"
    out = tmp_path / "boundary.geojson"
    _boundary_pbf(pbf)

    assert main(["--pbf", str(pbf), "--relation-id", "200", "--out", str(out)]) == 0

    payload = json.loads(out.read_text(encoding="utf-8"))
    assert payload["type"] == "FeatureCollection"
    assert load_boundary(out).covers(Point(14.05, 50.05)) is True
