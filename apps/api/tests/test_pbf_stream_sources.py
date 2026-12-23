"""Tests for named waterway relation source extraction."""

from __future__ import annotations

import json
import struct
import zlib
from pathlib import Path

import pytest
from shapely.geometry import Point, box

from etl.pbf_stream_sources import (
    WaterwayRelation,
    build_stream_sources,
    first_main_stream_member,
    load_country_boundary,
    read_waterway_relations,
    select_mouth_node,
    select_source_node,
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


def _node(node_id: int, lon: float, lat: float) -> bytes:
    scale = 10_000_000
    body = _field_varint(1, _zigzag(node_id))
    body += _field_varint(8, _zigzag(int(lat * scale)))
    body += _field_varint(9, _zigzag(int(lon * scale)))
    return body


def _way(way_id: int, refs: list[int]) -> bytes:
    deltas: list[int] = []
    previous = 0
    for ref in refs:
        deltas.append(ref - previous)
        previous = ref
    return _field_varint(1, way_id) + _packed_signed(8, deltas)


def _relation(
    relation_id: int,
    keys: list[int],
    vals: list[int],
    member_way_ids: list[int],
    roles: list[int],
) -> bytes:
    deltas: list[int] = []
    previous = 0
    for way_id in member_way_ids:
        deltas.append(way_id - previous)
        previous = way_id
    return (
        _field_varint(1, relation_id)
        + _packed(2, keys)
        + _packed(3, vals)
        + _packed(8, roles)
        + _packed_signed(9, deltas)
        + _packed(10, [1] * len(member_way_ids))
    )


def _stream_pbf(path: Path) -> None:
    strings = [
        "",
        "type",
        "waterway",
        "stream",
        "name",
        "Test Creek",
        "side_stream",
        "main_stream",
        "river",
        "name:cs",
        "Test River",
        "Missing Creek",
        "Outside",
    ]
    stringtable = b"".join(_field_bytes(1, value.encode()) for value in strings)

    nodes = b"".join(
        _field_bytes(
            1,
            _node(node_id, lon, lat),
        )
        for node_id, lon, lat in (
            (20, 14.41, 50.01),
            (21, 14.42, 50.02),
            (22, 14.43, 50.03),
            (30, 14.51, 50.11),
            (31, 14.52, 50.12),
            (40, 20.0, 50.0),
            (41, 20.1, 50.1),
        )
    )
    ways = b"".join(
        _field_bytes(3, _way(way_id, refs))
        for way_id, refs in (
            (10, [20, 21]),
            (11, [20, 22]),
            (12, [30, 31]),
            (14, [40, 41]),
        )
    )
    relations = (
        _field_bytes(
            4,
            _relation(
                100,
                keys=[1, 2, 4],
                vals=[2, 3, 5],
                member_way_ids=[10, 11],
                roles=[6, 7],
            ),
        )
        + _field_bytes(
            4,
            _relation(
                101,
                keys=[1, 2, 9],
                vals=[2, 8, 10],
                member_way_ids=[12],
                roles=[0],
            ),
        )
        + _field_bytes(
            4,
            _relation(
                102,
                keys=[1, 2, 4],
                vals=[2, 3, 11],
                member_way_ids=[13],
                roles=[7],
            ),
        )
        + _field_bytes(
            4,
            _relation(
                103,
                keys=[1, 2],
                vals=[2, 3],
                member_way_ids=[11],
                roles=[7],
            ),
        )
        + _field_bytes(
            4,
            _relation(
                104,
                keys=[1, 2, 4],
                vals=[2, 3, 12],
                member_way_ids=[14],
                roles=[7],
            ),
        )
    )
    group = nodes + ways + relations
    block = (
        _field_bytes(1, stringtable)
        + _field_bytes(2, group)
        + _field_varint(17, 100)
        + _field_varint(19, 0)
        + _field_varint(20, 0)
    )

    def blob(kind: str, payload: bytes) -> bytes:
        compressed = zlib.compress(payload)
        blob_body = _field_varint(2, len(payload)) + _field_bytes(3, compressed)
        header = _field_bytes(1, kind.encode()) + _field_varint(3, len(blob_body))
        return struct.pack(">I", len(header)) + header + blob_body

    path.write_bytes(blob("OSMHeader", b"") + blob("OSMData", block))


def test_read_waterway_relations_keeps_named_river_and_stream(tmp_path: Path) -> None:
    pbf = tmp_path / "streams.osm.pbf"
    _stream_pbf(pbf)

    relations = read_waterway_relations(pbf)

    assert [
        (
            relation.relation_id,
            relation.name,
            relation.waterway,
            relation.member_way_ids,
            relation.member_roles,
        )
        for relation in relations
    ] == [
        (100, "Test Creek", "stream", (10, 11), ("side_stream", "main_stream")),
        (101, "Test River", "river", (12,), ("",)),
        (102, "Missing Creek", "stream", (13,), ("main_stream",)),
        (104, "Outside", "stream", (14,), ("main_stream",)),
    ]


def test_first_main_stream_member(tmp_path: Path) -> None:
    pbf = tmp_path / "streams.osm.pbf"
    _stream_pbf(pbf)
    relations = read_waterway_relations(pbf)

    assert first_main_stream_member(relations[0]) == (11, "main_stream")
    assert first_main_stream_member(relations[1]) == (12, "")
    assert first_main_stream_member(relations[2]) == (13, "main_stream")


def test_select_source_node_prefers_far_upstream_branch() -> None:
    relation = WaterwayRelation(
        relation_id=7029300,
        name="Kyjovka",
        waterway="river",
        tags={"name": "Kyjovka", "waterway": "river"},
        member_way_ids=(20, 21),
        member_roles=("main_stream", "main_stream"),
    )
    refs_by_way = {
        20: (50, 51),
        21: (60, 61),
    }
    coords = {
        50: (14.0, 49.9),
        51: (14.001, 49.9),
        60: (14.5, 49.9),
        61: (14.0, 49.91),
    }

    assert select_source_node(relation, refs_by_way, coords) == (60, 21, "main_stream")


def test_select_source_node_prefers_farthest_source_in_branched_network() -> None:
    relation = WaterwayRelation(
        relation_id=1,
        name="Branched",
        waterway="river",
        tags={"name": "Branched", "waterway": "river"},
        member_way_ids=(20, 21, 22),
        member_roles=("main_stream", "main_stream", "main_stream"),
    )
    refs_by_way = {
        20: (50, 60),
        21: (70, 60),
        22: (60, 80),
    }
    coords = {
        50: (14.0, 49.9),
        60: (14.2, 49.9),
        70: (14.5, 49.9),
        80: (14.2, 49.8),
    }

    assert select_source_node(relation, refs_by_way, coords) == (70, 21, "main_stream")


def test_select_mouth_node_prefers_leaf_nearest_anchor():
    relation = WaterwayRelation(
        relation_id=1,
        name="Test",
        waterway="stream",
        tags={},
        member_way_ids=(10, 11),
        member_roles=("main_stream", "main_stream"),
    )
    refs_by = {10: (1, 2), 11: (3, 4)}
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.60, 49.50), 4: (12.61, 49.50)}

    assert select_mouth_node(relation, refs_by, coords, [(12.61, 49.50)]) == 4


def test_select_mouth_node_falls_back_to_first_member_leaf():
    relation = WaterwayRelation(
        relation_id=1,
        name="Test",
        waterway="stream",
        tags={},
        member_way_ids=(10, 11),
        member_roles=("", "main_stream"),
    )
    refs_by = {10: (1, 2), 11: (3, 4)}
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.60, 49.50), 4: (12.61, 49.50)}

    assert select_mouth_node(relation, refs_by, coords) == 2


def test_select_mouth_node_ignores_side_stream_leaf():
    relation = WaterwayRelation(
        relation_id=1,
        name="Test",
        waterway="stream",
        tags={},
        member_way_ids=(10, 11),
        member_roles=("main_stream", "side_stream"),
    )
    refs_by = {10: (1, 2), 11: (3, 4)}
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.60, 49.50), 4: (12.61, 49.50)}

    assert select_mouth_node(relation, refs_by, coords, [(12.61, 49.50)]) == 2


def test_select_mouth_node_uses_anchor_score_override():
    relation = WaterwayRelation(
        relation_id=1,
        name="Test",
        waterway="stream",
        tags={},
        member_way_ids=(10, 11),
        member_roles=("main_stream", "main_stream"),
    )
    refs_by = {10: (1, 2), 11: (3, 4)}
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.60, 49.50), 4: (12.61, 49.50)}
    scored: list[tuple[float, float]] = []

    def score(point: tuple[float, float]) -> float:
        scored.append(point)
        return 0.0 if point == coords[4] else 10.0

    assert (
        select_mouth_node(
            relation, refs_by, coords, [(12.61, 49.50)], anchor_score=score
        )
        == 4
    )
    assert scored == [coords[2], coords[4]]


def test_select_mouth_node_returns_none_without_coordinates():
    relation = WaterwayRelation(
        relation_id=1,
        name="Test",
        waterway="stream",
        tags={},
        member_way_ids=(10,),
        member_roles=("main_stream",),
    )

    assert select_mouth_node(relation, {10: (1, 2)}, {}, [(12.61, 49.50)]) is None


def test_build_stream_sources_uses_first_main_stream_node(tmp_path: Path) -> None:
    pbf = tmp_path / "streams.osm.pbf"
    _stream_pbf(pbf)

    sources = build_stream_sources(pbf, read_waterway_relations(pbf))

    assert [
        (
            source.relation_id,
            source.name,
            source.way_id,
            source.member_role,
            source.node_id,
        )
        for source in sources
    ] == [
        (100, "Test Creek", 11, "main_stream", 20),
        (101, "Test River", 12, "", 30),
    ]
    assert sources[0].lon == pytest.approx(14.41)
    assert sources[0].lat == pytest.approx(50.01)
    assert sources[1].lon == pytest.approx(14.51)
    assert sources[1].lat == pytest.approx(50.11)


def test_build_stream_sources_skips_outside_boundary(tmp_path: Path) -> None:
    pbf = tmp_path / "streams.osm.pbf"
    _stream_pbf(pbf)

    sources = build_stream_sources(
        pbf,
        read_waterway_relations(pbf),
        boundary=box(14.0, 49.9, 14.6, 50.2),
    )

    assert [source.relation_id for source in sources] == [100, 101]


def test_czechia_boundary_fixture_excludes_known_foreign_points() -> None:
    boundary = load_country_boundary()

    for lon, lat in (
        (13.5637857, 48.9625867),
        (12.5170664, 49.6703147),
        (12.1754913, 50.2126332),
        (14.1980752, 50.8593406),
        (14.2492415, 50.8878268),
        (12.4855303, 50.3825338),
    ):
        assert boundary.covers(Point(lon, lat)) is False
    assert boundary.covers(Point(16.9086683, 49.1006935)) is True


def test_cli_writes_stream_sources(tmp_path: Path) -> None:
    from etl.pbf_stream_sources import main

    pbf = tmp_path / "streams.osm.pbf"
    out = tmp_path / "streams.json"
    _stream_pbf(pbf)

    assert main(["--pbf", str(pbf), "--out", str(out)]) == 0

    payload = json.loads(out.read_text(encoding="utf-8"))
    assert payload["relations"] == 4
    assert payload["sources"] == 2
    assert [candidate["relation_id"] for candidate in payload["candidates"]] == [100, 101]


def test_cli_honors_boundary_option(tmp_path: Path) -> None:
    from etl.pbf_stream_sources import main

    pbf = tmp_path / "streams.osm.pbf"
    out = tmp_path / "streams.json"
    boundary = tmp_path / "boundary.geojson"
    _stream_pbf(pbf)
    boundary.write_text(
        json.dumps(
            {
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "properties": {},
                        "geometry": {
                            "type": "Polygon",
                            "coordinates": [
                                [
                                    [14.3, 49.95],
                                    [14.3, 50.05],
                                    [14.45, 50.05],
                                    [14.45, 49.95],
                                    [14.3, 49.95],
                                ]
                            ],
                        },
                    }
                ],
            }
        ),
        encoding="utf-8",
    )

    assert (
        main(
            [
                "--pbf",
                str(pbf),
                "--boundary",
                str(boundary),
                "--out",
                str(out),
            ]
        )
        == 0
    )

    payload = json.loads(out.read_text(encoding="utf-8"))
    assert [candidate["relation_id"] for candidate in payload["candidates"]] == [100]


def test_committed_stream_fixture_counts_and_nizkovicky_sample() -> None:
    fixture = Path(__file__).resolve().parents[1] / "etl/fixtures/osm_stream_sources_cz.json"
    payload = json.loads(fixture.read_text(encoding="utf-8"))

    assert payload["relations"] == 6417
    assert payload["sources"] == 6156
    sample = [c for c in payload["candidates"] if c["relation_id"] == 18933463]
    assert len(sample) == 1
    source = sample[0]
    assert source["name"] == "Nížkovický potok"
    assert source["waterway"] == "stream"
    assert source["way_id"] == 1049894880
    assert source["member_role"] == "main_stream"
    assert source["node_id"] == 954540198
    assert source["lon"] == pytest.approx(16.9086683)
    assert source["lat"] == pytest.approx(49.1006935)
    assert source["tags"] == {
        "dibavod:id": "415950000100",
        "name": "Nížkovický potok",
        "type": "waterway",
        "waterway": "stream",
        "wikidata": "Q123041897",
    }

    by_relation = {c["relation_id"]: c for c in payload["candidates"]}
    assert by_relation[123822]["name"] == "Labe"
    kyjovka = by_relation[7029300]
    assert kyjovka["node_id"] == 954441930
    assert kyjovka["lon"] == pytest.approx(17.284775)
    assert kyjovka["lat"] == pytest.approx(49.1602922)
    for relation_id in (10795113, 11053339, 16375760, 19400474, 6172886):
        assert relation_id not in by_relation
