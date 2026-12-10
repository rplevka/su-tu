"""Tests for local Geofabrik PBF confluence extraction."""

from __future__ import annotations

import json
import struct
import subprocess
import sys
import zlib
from pathlib import Path

import pytest

from etl.pbf_confluences import (
    ConfluenceCandidate,
    WayRecord,
    candidate_to_row,
    extract_candidates,
    find_confluence_candidates,
    is_real_name,
    main,
    read_bank_inputs,
    read_node_coords,
    read_water_polygons,
    read_waterway_ways,
    rows_from_payload,
)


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


def _way(way_id: int, keys: list[int], vals: list[int], refs: list[int]) -> bytes:
    deltas: list[int] = []
    previous = 0
    for ref in refs:
        deltas.append(ref - previous)
        previous = ref
    body = _field_varint(1, way_id)
    body += _packed(2, keys)
    body += _packed(3, vals)
    body += _packed_signed(8, deltas)
    return body


def _relation(
    relation_id: int,
    keys: list[int],
    vals: list[int],
    member_way_ids: list[int],
    roles: list[int],
) -> bytes:
    deltas: list[int] = []
    previous = 0
    for member_id in member_way_ids:
        deltas.append(member_id - previous)
        previous = member_id
    body = _field_varint(1, relation_id)
    body += _packed(2, keys)
    body += _packed(3, vals)
    body += _packed(8, roles)
    body += _packed_signed(9, deltas)
    body += _packed(10, [1] * len(member_way_ids))
    return body


def _tiny_pbf(path: Path, *, compressed: bool = False) -> None:
    strings = [
        "",
        "waterway",
        "river",
        "name",
        "Vltava",
        "Berounka",
        "stream",
        "tunnel",
        "yes",
        "12345",
        "natural",
        "water",
        "Pond",
        "type",
        "multipolygon",
        "Lake",
        "outer",
        "inner",
        "width",
        "12",
    ]
    stringtable = b"".join(_field_bytes(1, value.encode()) for value in strings)

    dense = (
        _packed_signed(1, [1, 1, 1])
        + _packed_signed(8, [500_000_000, 100_000, 100_000])
        + _packed_signed(9, [144_000_000, 100_000, 100_000])
    )
    upstream = _way(
        10,
        keys=[1, 3, 18],
        vals=[2, 4, 19],
        refs=[1, 2],
    )
    tributary = _way(
        11,
        keys=[1, 3],
        vals=[6, 5],
        refs=[3, 2],
    )
    tunnel = _way(
        12,
        keys=[7],
        vals=[8],
        refs=[9, 10],
    )
    numeric_name = _way(
        13,
        keys=[1, 3],
        vals=[2, 9],
        refs=[7, 2],
    )
    water_polygon = _way(
        14,
        keys=[10, 3],
        vals=[11, 12],
        refs=[1, 2, 3, 1],
    )
    lake_part_one = _way(15, keys=[], vals=[], refs=[20, 21])
    lake_part_two = _way(16, keys=[], vals=[], refs=[21, 22, 20])
    lake_island = _way(17, keys=[], vals=[], refs=[30, 31, 32, 30])
    lake = _relation(
        100,
        keys=[13, 10, 3],
        vals=[14, 11, 15],
        member_way_ids=[15, 16, 17],
        roles=[16, 16, 17],
    )
    group = (
        _field_bytes(2, dense)
        + _field_bytes(3, upstream)
        + _field_bytes(3, tributary)
        + _field_bytes(3, tunnel)
        + _field_bytes(3, numeric_name)
        + _field_bytes(3, water_polygon)
        + _field_bytes(3, lake_part_one)
        + _field_bytes(3, lake_part_two)
        + _field_bytes(3, lake_island)
        + _field_bytes(4, lake)
    )
    block = (
        _field_bytes(1, stringtable)
        + _field_bytes(2, group)
        + _field_varint(17, 100)
        + _field_varint(19, 0)
        + _field_varint(20, 0)
    )

    def blob(kind: str, payload: bytes) -> bytes:
        if compressed:
            blob_body = _field_varint(2, len(payload)) + _field_bytes(3, zlib.compress(payload))
        else:
            blob_body = _field_bytes(1, payload)
        header = _field_bytes(1, kind.encode()) + _field_varint(3, len(blob_body))
        return struct.pack(">I", len(header)) + header + blob_body

    path.write_bytes(blob("OSMHeader", b"") + blob("OSMData", block))


def test_read_pbf_waterways_and_infrastructure(tmp_path: Path) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    _tiny_pbf(pbf)

    ways, infra_nodes = read_waterway_ways(pbf)

    assert [(way.way_id, way.name, way.node_refs) for way in ways] == [
        (10, "Vltava", (1, 2)),
        (11, "Berounka", (3, 2)),
    ]
    assert [(way.waterway, way.width_m) for way in ways] == [
        ("river", 12.0),
        ("stream", 3.0),
    ]
    assert infra_nodes == {9, 10}


def test_read_pbf_water_polygons(tmp_path: Path) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    _tiny_pbf(pbf)

    polygons = read_water_polygons(pbf)

    assert [
        (polygon.osm_type, polygon.osm_id, polygon.name, polygon.node_refs) for polygon in polygons
    ] == [
        ("way", 14, "Pond", (1, 2, 3, 1)),
        ("relation", 100, "Lake", (20, 21, 22, 20)),
    ]


def test_read_bank_inputs_includes_water_relations(tmp_path: Path) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    _tiny_pbf(pbf)

    ways, infra_nodes, polygons = read_bank_inputs(pbf)

    assert [(way.way_id, way.name) for way in ways] == [
        (10, "Vltava"),
        (11, "Berounka"),
    ]
    assert infra_nodes == {9, 10}
    assert [polygon.node_refs for polygon in polygons] == [
        (1, 2, 3, 1),
        (20, 21, 22, 20),
    ]


def test_read_pbf_node_coords_only_requested_nodes(tmp_path: Path) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    _tiny_pbf(pbf)

    coords = read_node_coords(pbf, {2})

    assert coords[2] == pytest.approx((14.41, 50.01))


def test_extract_candidates_from_pbf(tmp_path: Path) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    _tiny_pbf(pbf)

    candidates = extract_candidates(pbf)

    assert len(candidates) == 1
    assert candidates[0].node_id == 2
    assert candidates[0].names == ("Berounka", "Vltava")
    assert candidates[0].way_ids == (10, 11)


def test_extract_candidates_from_zlib_pbf(tmp_path: Path) -> None:
    pbf = tmp_path / "tiny-zlib.osm.pbf"
    _tiny_pbf(pbf, compressed=True)

    candidates = extract_candidates(pbf)

    assert [candidate.node_id for candidate in candidates] == [2]
    assert candidates[0].names == ("Berounka", "Vltava")


def test_cli_writes_candidates_json(tmp_path: Path) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    out = tmp_path / "candidates.json"
    _tiny_pbf(pbf)

    exit_code = main(["--pbf", str(pbf), "--out", str(out)])

    assert exit_code == 0
    payload = json.loads(out.read_text(encoding="utf-8"))
    assert payload["count"] == 1
    assert payload["candidates"][0]["source_key"] == "osm:node:2"
    assert payload["candidates"][0]["names"] == ["Berounka", "Vltava"]
    assert payload["candidates"][0]["way_ids"] == [10, 11]


def test_module_entrypoint_writes_candidates_json(tmp_path: Path) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    out = tmp_path / "candidates.json"
    _tiny_pbf(pbf)
    api_root = Path(__file__).resolve().parents[1]

    result = subprocess.run(
        [
            sys.executable,
            "-m",
            "etl.pbf_confluences",
            "--pbf",
            str(pbf),
            "--out",
            str(out),
        ],
        cwd=api_root,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert out.exists()


def test_endpoint_needs_two_distinct_waterway_names() -> None:
    ways = [
        WayRecord(way_id=10, name="Vltava", node_refs=(1, 2)),
        WayRecord(way_id=11, name="Berounka", node_refs=(3, 2)),
    ]

    candidates = find_confluence_candidates(
        ways,
        infra_nodes=set(),
        node_coords={2: (14.40139, 49.99528)},
    )

    assert len(candidates) == 1
    assert candidates[0].node_id == 2
    assert candidates[0].names == ("Berounka", "Vltava")
    assert candidates[0].way_ids == (10, 11)


def test_same_name_segments_are_not_a_confluence() -> None:
    ways = [
        WayRecord(way_id=10, name="Vltava", node_refs=(1, 2)),
        WayRecord(way_id=11, name="Vltava", node_refs=(2, 3)),
    ]

    candidates = find_confluence_candidates(
        ways,
        infra_nodes=set(),
        node_coords={2: (14.40139, 49.99528)},
    )

    assert candidates == []


def test_infrastructure_endpoint_is_excluded() -> None:
    ways = [
        WayRecord(way_id=10, name="Vltava", node_refs=(1, 2)),
        WayRecord(way_id=11, name="Berounka", node_refs=(3, 2)),
    ]

    candidates = find_confluence_candidates(
        ways,
        infra_nodes={2},
        node_coords={2: (14.40139, 49.99528)},
    )

    assert candidates == []


def test_way_passing_through_endpoint_contributes_name() -> None:
    ways = [
        WayRecord(way_id=10, name="Vltava", node_refs=(1, 2)),
        WayRecord(way_id=11, name="Berounka", node_refs=(3, 2)),
        WayRecord(way_id=12, name="Sazava", node_refs=(4, 2, 5)),
    ]

    candidates = find_confluence_candidates(
        ways,
        infra_nodes=set(),
        node_coords={2: (14.40139, 49.99528)},
    )

    assert len(candidates) == 1
    assert candidates[0].names == ("Berounka", "Sazava", "Vltava")
    assert candidates[0].way_ids == (10, 11, 12)


def test_numeric_only_names_are_not_real_names() -> None:
    assert is_real_name("Vltava") is True
    assert is_real_name("  Berounka  ") is True
    assert is_real_name("") is False
    assert is_real_name("12345") is False
    assert is_real_name("4-12-02-138") is False
    assert is_real_name("*") is False


def test_candidate_to_row_uses_stable_source_key_and_river_metadata() -> None:
    candidate = ConfluenceCandidate(
        node_id=248119371,
        lon=14.4015548,
        lat=49.9956015,
        names=("Berounka", "Vltava"),
        way_ids=(10, 11),
    )

    row = candidate_to_row(candidate, source_version="osm-pbf-2026-12-10")

    assert row["source_id"] == "osm:node:248119371"
    assert row["slug"] == "soutok-osm-248119371"
    assert row["name"] == "Soutok Berounka a Vltava"
    assert row["metadata"]["river_a"] == "Berounka"
    assert row["metadata"]["river_b"] == "Vltava"
    assert row["metadata"]["way_ids"] == [10, 11]


def test_rows_from_payload_maps_all_candidates() -> None:
    payload = {
        "candidates": [
            {
                "node_id": 1,
                "lon": 14.0,
                "lat": 50.0,
                "names": ["Vltava", "Berounka"],
                "way_ids": [10, 11],
            },
            {
                "node_id": 2,
                "lon": 15.0,
                "lat": 49.0,
                "names": ["Labe", "Ohre"],
                "way_ids": [20, 21],
            },
        ]
    }

    rows = rows_from_payload(payload, source_version="test-version")

    assert [row["source_id"] for row in rows] == ["osm:node:1", "osm:node:2"]
    assert all(row["source_version"] == "test-version" for row in rows)
    assert rows[1]["name"] == "Soutok Labe a Ohre"
