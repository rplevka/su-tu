"""Tests for local OSM spring extraction."""

from __future__ import annotations

import json
import struct
import zlib
from pathlib import Path

import pytest

from etl.pbf_springs import _parse_dense_nodes, is_spring, read_spring_nodes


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


def _node(
    node_id: int,
    lon_raw: int,
    lat_raw: int,
    keys: list[int],
    vals: list[int],
) -> bytes:
    body = _field_varint(1, _zigzag(node_id))
    body += _packed(2, keys)
    body += _packed(3, vals)
    body += _field_varint(8, _zigzag(lat_raw))
    body += _field_varint(9, _zigzag(lon_raw))
    return body


def _dense(
    ids: list[int],
    lon_raw: list[int],
    lat_raw: list[int],
    keys_vals: list[int],
) -> bytes:
    id_deltas: list[int] = []
    previous = 0
    for node_id in ids:
        id_deltas.append(node_id - previous)
        previous = node_id
    lon_deltas: list[int] = []
    previous = 0
    for value in lon_raw:
        lon_deltas.append(value - previous)
        previous = value
    lat_deltas: list[int] = []
    previous = 0
    for value in lat_raw:
        lat_deltas.append(value - previous)
        previous = value
    return (
        _packed_signed(1, id_deltas)
        + _packed_signed(8, lat_deltas)
        + _packed_signed(9, lon_deltas)
        + _packed(10, keys_vals)
    )


def _spring_pbf(path: Path) -> None:
    strings = [
        "",
        "name",
        "Plain spring",
        "Dense spring",
        "man_made",
        "spring",
        "natural",
        "Built spring",
    ]
    stringtable = b"".join(_field_bytes(1, value.encode()) for value in strings)

    # 0.01 degree grid with granularity 100 and zero offsets.
    scale = 10_000_000
    plain = _node(
        1,
        lon_raw=int(14.41 * scale),
        lat_raw=int(50.01 * scale),
        keys=[6, 1],
        vals=[5, 2],
    )
    dense = _dense(
        ids=[2, 3, 4],
        lon_raw=[int(14.42 * scale), int(14.43 * scale), int(14.44 * scale)],
        lat_raw=[int(50.02 * scale), int(50.03 * scale), int(50.04 * scale)],
        # Node 2 has no tags, node 3 is natural=spring, node 4 is man_made=spring.
        keys_vals=[0, 6, 5, 1, 3, 0, 4, 5, 1, 7, 0],
    )
    group = _field_bytes(1, plain) + _field_bytes(2, dense)
    block = (
        _field_bytes(1, stringtable)
        + _field_bytes(2, group)
        + _field_varint(17, 100)
        + _field_varint(19, 0)
        + _field_varint(20, 0)
    )

    def blob(kind: str, payload: bytes) -> bytes:
        blob_body = _field_varint(2, len(payload)) + _field_bytes(3, zlib.compress(payload))
        header = _field_bytes(1, kind.encode()) + _field_varint(3, len(blob_body))
        return struct.pack(">I", len(header)) + header + blob_body

    path.write_bytes(blob("OSMHeader", b"") + blob("OSMData", block))


def test_read_spring_nodes_plain_and_dense(tmp_path: Path) -> None:
    pbf = tmp_path / "springs.osm.pbf"
    _spring_pbf(pbf)

    nodes = read_spring_nodes(pbf)

    assert [(node.node_id, node.tags["name"]) for node in nodes] == [
        (1, "Plain spring"),
        (3, "Dense spring"),
        (4, "Built spring"),
    ]
    assert nodes[0].lon == pytest.approx(14.41)
    assert nodes[0].lat == pytest.approx(50.01)


def test_is_spring_accepts_natural_and_man_made() -> None:
    assert is_spring({"natural": "spring"}) is True
    assert is_spring({"man_made": "spring"}) is True
    assert is_spring({"man_made": "water_well"}) is False


def test_dense_parser_keeps_tags_aligned_when_a_pair_is_dangling() -> None:
    strings = ["", "name", "Dense spring", "man_made", "spring"]
    data = _dense(
        ids=[10, 11],
        lon_raw=[10_000_000, 11_000_000],
        lat_raw=[10_000_000, 11_000_000],
        # Node 10 has a dangling name key before its terminator.
        keys_vals=[3, 4, 1, 0, 3, 4, 1, 2, 0],
    )

    nodes = _parse_dense_nodes(data, strings, 100, 0, 0)

    assert [(node.node_id, node.tags.get("name")) for node in nodes] == [
        (10, None),
        (11, "Dense spring"),
    ]
    assert nodes[0].tags["man_made"] == "spring"


def test_cli_writes_spring_candidates(tmp_path: Path) -> None:
    from etl.pbf_springs import main

    pbf = tmp_path / "springs.osm.pbf"
    out = tmp_path / "springs.json"
    _spring_pbf(pbf)

    exit_code = main(["--pbf", str(pbf), "--out", str(out)])

    assert exit_code == 0
    payload = json.loads(out.read_text(encoding="utf-8"))
    assert payload["count"] == 3
    assert payload["candidates"][0]["node_id"] == 1
    assert payload["candidates"][0]["name"] == "Plain spring"
