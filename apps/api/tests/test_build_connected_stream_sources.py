"""Tests for the connected stream source candidate builder."""

from __future__ import annotations

import asyncio
import json
import struct
import zlib
from pathlib import Path

import pytest

from etl import build_connected_stream_sources
from etl.build_connected_stream_sources import (
    _anchor_names,
    _read_confluences,
    build_candidates,
    endpoint_way,
    main,
    ways_by_name_index,
)
from etl.pbf_stream_sources import WaterwayRelation
from etl.stream_network import ConfluenceAnchor, NetworkWay, SpringAnchor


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


def _way(way_id: int, keys: list[int], vals: list[int], refs: list[int]) -> bytes:
    deltas: list[int] = []
    previous = 0
    for ref in refs:
        deltas.append(ref - previous)
        previous = ref
    return (
        _field_varint(1, way_id) + _packed(2, keys) + _packed(3, vals) + _packed_signed(8, deltas)
    )


def _relation_msg(
    relation_id: int, keys: list[int], vals: list[int], member_way_ids: list[int]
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
        + _packed(8, [0] * len(member_way_ids))
        + _packed_signed(9, deltas)
        + _packed(10, [1] * len(member_way_ids))
    )


def _tiny_pbf(path: Path, *, extra_named_way: bool = False) -> None:
    strings = ["", "waterway", "stream", "name", "Test", "natural", "water"]
    if extra_named_way:
        strings.append("Lonely")
    stringtable = b"".join(_field_bytes(1, value.encode()) for value in strings)
    node_coords = [
        (20, 12.50, 49.50),
        (21, 12.51, 49.50),
        (22, 12.52, 49.50),
        (30, 12.60, 49.60),
        (31, 12.61, 49.60),
        (32, 12.61, 49.61),
        (33, 12.60, 49.61),
    ]
    if extra_named_way:
        node_coords.extend([(40, 12.70, 49.50), (41, 12.71, 49.50)])
    nodes = b"".join(
        _field_bytes(1, _node(node_id, lon, lat)) for node_id, lon, lat in node_coords
    )
    way = _field_bytes(3, _way(10, keys=[1, 3], vals=[2, 4], refs=[20, 21, 22]))
    pond = _field_bytes(3, _way(12, keys=[5], vals=[6], refs=[30, 31, 32, 33, 30]))
    extra_way = (
        _field_bytes(3, _way(13, keys=[1, 3], vals=[2, 7], refs=[40, 41]))
        if extra_named_way
        else b""
    )
    relation = _field_bytes(4, _relation_msg(100, keys=[1, 3], vals=[2, 4], member_way_ids=[10]))
    block = (
        _field_bytes(1, stringtable)
        + _field_bytes(2, nodes + way + pond + extra_way + relation)
        + _field_varint(17, 100)
        + _field_varint(19, 0)
        + _field_varint(20, 0)
    )
    body = _field_varint(2, len(block)) + _field_bytes(3, zlib.compress(block))
    header = _field_bytes(1, b"OSMData") + _field_varint(3, len(body))
    path.write_bytes(struct.pack(">I", len(header)) + header + body)


def _relation(
    relation_id: int,
    member_way_ids: tuple[int, ...],
    member_roles: tuple[str, ...],
) -> WaterwayRelation:
    return WaterwayRelation(
        relation_id=relation_id,
        name="Test",
        waterway="stream",
        tags={"name": "Test", "waterway": "stream"},
        member_way_ids=member_way_ids,
        member_roles=member_roles,
    )


def test_build_candidates_publishes_high_confidence_source():
    relation = WaterwayRelation(
        relation_id=100,
        name="Test",
        waterway="stream",
        tags={"name": "Test", "waterway": "stream"},
        member_way_ids=(10,),
        member_roles=("main_stream",),
    )
    ways = [NetworkWay(10, "Test", (1, 2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    confluences = [ConfluenceAnchor(7, "Soutok Test a Other", 12.5201, 49.5001, ("Test", "Other"))]

    candidates, stats = build_candidates(
        [relation], ways, coords, [], confluences, [], {10: (1, 2, 3)}, "test"
    )

    assert len(candidates) == 1
    assert candidates[0]["source_id"] == "osm:relation:100"
    assert candidates[0]["relation_id"] == 100
    assert candidates[0]["node_id"] == 1
    assert candidates[0]["source_confidence"] == "high"
    assert candidates[0]["anchor_confluence_id"] == 7
    assert stats["skipped_no_anchor"] == 0


def test_build_candidates_skips_source_at_published_spring():
    relation = WaterwayRelation(
        relation_id=101,
        name="Test",
        waterway="stream",
        tags={"name": "Test", "waterway": "stream"},
        member_way_ids=(10,),
        member_roles=("main_stream",),
    )
    ways = [NetworkWay(10, "Test", (1, 2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    confluences = [ConfluenceAnchor(7, "Soutok Test a Other", 12.5201, 49.5001, ("Test", "Other"))]
    springs = [SpringAnchor(99, "Prameň Testu", 12.5001, 49.5001)]

    candidates, stats = build_candidates(
        [relation], ways, coords, [], confluences, springs, {10: (1, 2, 3)}, "test"
    )

    assert candidates == []
    assert stats["skipped_spring_endpoint"] == 1


def test_build_candidates_emits_head_node_in_fixture_shape():
    relation = _relation(102, (10,), ("main_stream",))
    ways = [NetworkWay(10, "Test", (1, 2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    confluences = [ConfluenceAnchor(7, "Soutok Test a Other", 12.5201, 49.5001, ("Test", "Other"))]

    candidates, _stats = build_candidates(
        [relation], ways, coords, [], confluences, [], {10: (1, 2, 3)}, "test-version"
    )

    candidate = candidates[0]
    assert candidate["node_id"] == 1
    assert candidate["lon"] == 12.50
    assert candidate["lat"] == 49.50
    assert candidate["way_id"] == 10
    assert candidate["member_role"] == "main_stream"
    assert candidate["tags"] == {"name": "Test", "waterway": "stream"}
    assert candidate["source_version"] == "test-version"
    assert candidate["gap_snapped_m"] == 0.0
    assert candidate["lake_bridge_m"] == 0.0
    assert candidate["branch_count"] == 0


def test_build_candidates_falls_back_to_relation_mouth():
    relation = _relation(103, (10,), ("main_stream",))
    ways = [NetworkWay(10, "Test", (1, 2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}

    candidates, stats = build_candidates(
        [relation], ways, coords, [], [], [], {10: (1, 2, 3)}, "test"
    )

    assert len(candidates) == 1
    assert candidates[0]["node_id"] == 1
    assert candidates[0]["source_confidence"] == "medium"
    assert candidates[0]["anchor_confluence_id"] is None
    assert stats["skipped_no_anchor"] == 0


def test_build_candidates_skips_relation_without_anchor():
    relation = _relation(104, (10,), ("main_stream",))
    ways = [NetworkWay(10, "Test", (1, 2, 3))]

    candidates, stats = build_candidates([relation], ways, {}, [], [], [], {}, "test")

    assert candidates == []
    assert stats["skipped_no_anchor"] == 1


def test_build_candidates_records_gap_bridge_and_endpoint_way():
    relation = _relation(105, (10, 11), ("main_stream", "main_stream"))
    ways = [
        NetworkWay(10, "Test", (1, 2)),
        NetworkWay(11, "Test", (3, 4)),
    ]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.5102, 49.50), 4: (12.53, 49.50)}
    confluences = [ConfluenceAnchor(7, "Soutok Test a Other", 12.5301, 49.50, ("Test", "Other"))]

    candidates, _stats = build_candidates(
        [relation], ways, coords, [], confluences, [], {10: (1, 2), 11: (3, 4)}, "test"
    )

    candidate = candidates[0]
    assert candidate["node_id"] == 1
    assert candidate["way_id"] == 10
    assert candidate["gap_snapped_m"] > 0
    assert candidate["source_confidence"] == "medium"


def test_cli_writes_candidates_json(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    out = tmp_path / "nested" / "candidates.json"
    _tiny_pbf(pbf)

    async def _no_anchors(_url: str) -> tuple[list[ConfluenceAnchor], list[SpringAnchor]]:
        return [], []

    monkeypatch.setattr(build_connected_stream_sources, "_load_anchor_rows", _no_anchors)

    code = main(
        [
            "--pbf",
            str(pbf),
            "--database-url",
            "postgresql+asyncpg://unused",
            "--out",
            str(out),
            "--source-version",
            "test-version",
        ]
    )

    assert code == 0
    payload = json.loads(out.read_text(encoding="utf-8"))
    assert payload["source_version"] == "test-version"
    assert len(payload["candidates"]) == 1
    candidate = payload["candidates"][0]
    assert candidate["relation_id"] == 100
    assert candidate["name"] == "Test"
    assert candidate["node_id"] == 20
    assert candidate["way_id"] == 10
    assert candidate["member_role"] == ""
    assert candidate["source_confidence"] == "medium"


def test_read_pbf_inputs_default_skips_water_polygons(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    _tiny_pbf(pbf)

    def _unexpected(_path: Path) -> None:
        raise AssertionError("read_bank_inputs must not run without lake bridges")

    monkeypatch.setattr(build_connected_stream_sources, "read_bank_inputs", _unexpected)

    relations, ways, coords, polygons, _refs = build_connected_stream_sources._read_pbf_inputs(
        [pbf]
    )

    assert polygons == []
    assert [way.way_id for way in ways] == [10]
    assert 30 not in coords
    assert len(relations) == 1


def test_read_pbf_inputs_keeps_named_ways_without_relation(
    tmp_path: Path,
) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    _tiny_pbf(pbf, extra_named_way=True)

    _relations, ways, coords, _polygons, _refs = build_connected_stream_sources._read_pbf_inputs(
        [pbf]
    )

    assert [way.way_id for way in ways] == [10, 13]
    assert [way.name for way in ways] == ["Test", "Lonely"]
    assert coords[40][0] == pytest.approx(12.70)
    assert coords[40][1] == pytest.approx(49.50)


def test_read_pbf_inputs_lake_bridges_reads_water_polygons(tmp_path: Path) -> None:
    pbf = tmp_path / "tiny.osm.pbf"
    _tiny_pbf(pbf)

    _relations, _ways, coords, polygons, _refs = build_connected_stream_sources._read_pbf_inputs(
        [pbf], lake_bridges=True
    )

    assert [polygon.osm_id for polygon in polygons] == [12]
    assert {30, 31, 32, 33} <= coords.keys()


def test_endpoint_way_uses_normalized_name_index() -> None:
    ways = [
        NetworkWay(10, "Moštenica", (1, 2)),
        NetworkWay(11, "Moštenica", (3, 4)),
    ]
    index = ways_by_name_index(ways)

    assert endpoint_way(index, "MOSTENICA", 4) == ways[1]
    assert endpoint_way(index, "mostenica", 99) == ways[0]
    assert endpoint_way(index, "Other", 4) is None


def test_anchor_names_accepts_names_list() -> None:
    assert _anchor_names(["Lohbach", "Schwarzbach"], "Soutok Lohbach a Schwarzbach") == (
        "Lohbach",
        "Schwarzbach",
    )
    assert _anchor_names({"names": ["Lohbach", "Schwarzbach"]}, "fallback") == (
        "Lohbach",
        "Schwarzbach",
    )
    assert _anchor_names(None, "fallback") == ("fallback",)


def test_read_confluences_list_payload_anchors_candidate() -> None:
    class _Result:
        def all(self) -> list[tuple[int, str, float, float, list[str]]]:
            return [
                (7, "Soutok Lohbach a Schwarzbach", 12.5001, 49.5001, ["Lohbach", "Schwarzbach"])
            ]

    class _Session:
        async def execute(self, _statement: object) -> _Result:
            return _Result()

    anchors = asyncio.run(_read_confluences(_Session()))  # type: ignore[arg-type]

    assert [anchor.names for anchor in anchors] == [("Lohbach", "Schwarzbach")]

    relation = WaterwayRelation(
        relation_id=110,
        name="Lohbach",
        waterway="stream",
        tags={"name": "Lohbach", "waterway": "stream"},
        member_way_ids=(10,),
        member_roles=("main_stream",),
    )
    ways = [NetworkWay(10, "Lohbach", (1, 2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}

    candidates, _stats = build_candidates(
        [relation], ways, coords, [], anchors, [], {10: (1, 2, 3)}, "test"
    )

    assert candidates[0]["anchor_confluence_id"] == 7


def test_build_candidates_marks_interior_mouth_low():
    relation = _relation(106, (10, 11), ("main_stream", "main_stream"))
    ways = [
        NetworkWay(10, "Test", (1, 2, 3)),
        NetworkWay(11, "Test", (3, 4, 5)),
    ]
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        4: (12.53, 49.50),
        5: (12.54, 49.50),
    }

    candidates, _stats = build_candidates(
        [relation], ways, coords, [], [], [], {10: (1, 2, 3), 11: (3, 4, 5)}, "test"
    )

    assert len(candidates) == 1
    assert candidates[0]["source_confidence"] == "low"
    assert candidates[0]["anchor_confluence_id"] is None


def test_build_candidates_includes_relation_member_tunnel_way():
    relation = _relation(107, (10, 11), ("main_stream", "main_stream"))
    ways = [NetworkWay(10, "Test", (1, 2))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    confluences = [ConfluenceAnchor(7, "Soutok Test a Other", 12.5001, 49.5001, ("Test", "Other"))]

    candidates, _stats = build_candidates(
        [relation],
        ways,
        coords,
        [],
        confluences,
        [],
        {10: (1, 2), 11: (2, 3)},
        "test",
    )

    assert len(candidates) == 1
    assert candidates[0]["node_id"] == 3
    assert candidates[0]["way_id"] == 11


def test_anchor_names_falls_back_to_river_pair() -> None:
    assert _anchor_names(
        {"river_a": "Lohbach", "river_b": "Schwarzbach"},
        "Soutok Lohbach a Schwarzbach",
    ) == ("Lohbach", "Schwarzbach")
    assert _anchor_names(
        {"names": [], "river_a": "Lohbach", "river_b": "Schwarzbach"},
        "fallback",
    ) == ("Lohbach", "Schwarzbach")


def test_read_confluences_river_pair_metadata_anchors_candidate() -> None:
    class _Result:
        def all(self) -> list[tuple[int, str, float, float, dict[str, str]]]:
            return [
                (
                    7,
                    "Soutok Lohbach a Schwarzbach",
                    12.5201,
                    49.5001,
                    {"river_a": "Lohbach", "river_b": "Schwarzbach"},
                )
            ]

    class _Session:
        async def execute(self, _statement: object) -> _Result:
            return _Result()

    anchors = asyncio.run(_read_confluences(_Session()))  # type: ignore[arg-type]

    assert [anchor.names for anchor in anchors] == [("Lohbach", "Schwarzbach")]


def test_build_candidates_continues_into_unnamed_ways():
    relation = _relation(108, (10,), ("main_stream",))
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "", (2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    confluences = [ConfluenceAnchor(7, "Soutok Test a Other", 12.5001, 49.5001, ("Test", "Other"))]

    candidates, _stats = build_candidates(
        [relation], ways, coords, [], confluences, [], {10: (1, 2)}, "test"
    )

    assert len(candidates) == 1
    assert candidates[0]["node_id"] == 3
    assert candidates[0]["way_id"] == 11
    assert candidates[0]["source_confidence"] == "medium"
    assert candidates[0]["unnamed_continuation"] is True


def test_build_candidates_keeps_unnamed_relation_member_in_named_graph():
    relation = _relation(109, (10, 11), ("main_stream", "main_stream"))
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "", (2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    confluences = [ConfluenceAnchor(7, "Soutok Test a Other", 12.5001, 49.5001, ("Test", "Other"))]

    candidates, _stats = build_candidates(
        [relation], ways, coords, [], confluences, [], {10: (1, 2), 11: (2, 3)}, "test"
    )

    assert len(candidates) == 1
    assert candidates[0]["node_id"] == 3
    assert candidates[0]["way_id"] == 11


def test_build_candidates_emits_relationless_way_component():
    ways = [NetworkWay(10, "Test", (1, 2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    confluences = [
        ConfluenceAnchor(7, "Soutok Test a Other", 12.5201, 49.5001, ("Test", "Other"))
    ]

    candidates, stats = build_candidates(
        [], ways, coords, [], confluences, [], {}, "test-version"
    )

    assert len(candidates) == 1
    candidate = candidates[0]
    assert candidate["source_id"] == "osm:way:10"
    assert candidate["relation_id"] is None
    assert candidate["component_way_id"] == 10
    assert candidate["name"] == "Test"
    assert candidate["waterway"] == "stream"
    assert candidate["way_id"] == 10
    assert candidate["member_role"] == ""
    assert candidate["node_id"] == 1
    assert candidate["lon"] == 12.50
    assert candidate["lat"] == 49.50
    assert candidate["tags"] == {"name": "Test", "waterway": "stream"}
    assert candidate["source_version"] == "test-version"
    assert candidate["source_confidence"] == "high"
    assert candidate["anchor_confluence_id"] == 7
    assert candidate["gap_snapped_m"] == 0.0
    assert candidate["lake_bridge_m"] == 0.0
    assert candidate["branch_count"] == 0
    assert stats["way_components"] == 1
    assert stats["way_candidates"] == 1
    assert stats["candidates"] == 1


def test_build_candidates_adds_relationless_basin_of_same_name():
    relation = _relation(100, (10,), ("main_stream",))
    ways = [
        NetworkWay(10, "Test", (1, 2, 3)),
        NetworkWay(20, "Test", (30, 31, 32)),
    ]
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        30: (14.50, 49.50),
        31: (14.51, 49.50),
        32: (14.52, 49.50),
    }
    confluences = [
        ConfluenceAnchor(7, "Soutok Test a Other", 12.5201, 49.5001, ("Test", "Other")),
        ConfluenceAnchor(8, "Soutok Test a Another", 14.5201, 49.5001, ("Test", "Another")),
    ]

    candidates, stats = build_candidates(
        [relation], ways, coords, [], confluences, [], {10: (1, 2, 3)}, "test"
    )

    assert [candidate["source_id"] for candidate in candidates] == [
        "osm:relation:100",
        "osm:way:20",
    ]
    relation_candidate, way_candidate = candidates
    assert relation_candidate["node_id"] == 1
    assert relation_candidate["anchor_confluence_id"] == 7
    assert way_candidate["node_id"] == 30
    assert way_candidate["anchor_confluence_id"] == 8
    assert way_candidate["source_confidence"] == "high"
    assert way_candidate["way_id"] == 20
    assert stats["way_components"] == 1
    assert stats["way_candidates"] == 1


def test_build_candidates_skips_relationless_component_without_confluence():
    ways = [NetworkWay(10, "Test", (1, 2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}

    candidates, stats = build_candidates([], ways, coords, [], [], [], {}, "test")

    assert candidates == []
    assert stats["way_components"] == 1
    assert stats["way_candidates"] == 0
    assert stats["skipped_way_no_anchor"] == 1


def test_build_candidates_skips_relationless_component_at_matching_spring():
    ways = [NetworkWay(10, "Test", (1, 2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    confluences = [
        ConfluenceAnchor(7, "Soutok Test a Other", 12.5201, 49.5001, ("Test", "Other"))
    ]
    springs = [SpringAnchor(99, "Prameň Testu", 12.5001, 49.5001)]

    candidates, stats = build_candidates(
        [], ways, coords, [], confluences, springs, {}, "test"
    )

    assert candidates == []
    assert stats["way_components"] == 1
    assert stats["skipped_way_spring_endpoint"] == 1
    assert stats["skipped_spring_endpoint"] == 0


def test_build_candidates_skips_relation_alias_of_named_way():
    relation = WaterwayRelation(
        relation_id=200,
        name="Alias",
        waterway="stream",
        tags={"name": "Alias", "waterway": "stream"},
        member_way_ids=(10,),
        member_roles=("main_stream",),
    )
    ways = [NetworkWay(10, "Primary", (1, 2, 3))]
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    confluences = [
        ConfluenceAnchor(7, "Soutok Primary a Alias", 12.5101, 49.5001, ("Primary", "Alias"))
    ]

    candidates, stats = build_candidates(
        [relation], ways, coords, [], confluences, [], {10: (1, 2, 3)}, "test"
    )

    assert [candidate["name"] for candidate in candidates] == ["Primary"]
    assert stats["skipped_way_alias"] == 1
    assert stats["way_candidates"] == 1
