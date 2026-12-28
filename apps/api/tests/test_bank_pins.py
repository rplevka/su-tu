"""Tests for the A-B wedge bank pin pass."""

from __future__ import annotations

import pytest

from etl.bank_pins import (
    build_bank_pins,
    containing_polygons,
    find_river_mouth,
    find_synthetic_bank_vertex,
    find_wedge_boundary_point,
    neighbor_nodes,
    point_in_polygon,
    upstream_branches,
    upstream_vectors,
)
from etl.pbf_confluences import (
    ConfluenceCandidate,
    WaterPolygon,
    WayRecord,
    parse_width_m,
    waterway_width_m,
)


def test_wedge_picks_nearest_boundary_point_between_upstream_branches() -> None:
    # Small square water polygon around the crossing. Nearest wedge point is
    # where the north side crosses the wedge edge about 111 m away.
    polygon = [
        (-0.001, -0.001),
        (-0.001, 0.001),
        (0.001, 0.001),
        (0.001, -0.001),
        (-0.001, -0.001),
    ]

    result = find_wedge_boundary_point(
        [polygon],
        crossing=(0.0, 0.0),
        upstream_a=(0.0, 1.0),
        upstream_b=(1.0, 0.0),
        max_distance_m=300.0,
    )

    assert result is not None
    lon, lat, distance = result
    assert lon == pytest.approx(0.0, abs=1e-12)
    assert lat == pytest.approx(0.001, rel=1e-9)
    assert distance == pytest.approx(0.001 * 110_540.0, rel=1e-6)


def test_wedge_picks_near_boundary_segment_instead_of_far_vertex() -> None:
    # The closest point inside the upstream wedge lies on the segment from
    # the near west-bank vertex to the far north-east bank vertex.
    polygon = [
        (-0.001, -0.001),
        (-0.0001, 0.00005),
        (0.0008, 0.0008),
        (0.001, -0.001),
        (-0.001, -0.001),
    ]

    result = find_wedge_boundary_point(
        [polygon],
        crossing=(0.0, 0.0),
        upstream_a=(0.0, 1.0),
        upstream_b=(1.0, 0.0),
        max_distance_m=300.0,
    )

    assert result is not None
    lon, lat, distance = result
    assert lon == pytest.approx(0.0, abs=1e-9)
    assert lat == pytest.approx(0.0001333333333, rel=1e-6)
    assert distance == pytest.approx(0.0001333333333 * 110_540.0, rel=1e-3)


def test_wedge_picks_boundary_point_for_north_and_west_branches() -> None:
    polygon = [
        (-0.001, -0.001),
        (-0.001, 0.001),
        (0.001, 0.001),
        (0.001, -0.001),
        (-0.001, -0.001),
    ]

    result = find_wedge_boundary_point(
        [polygon],
        crossing=(0.0, 0.0),
        upstream_a=(0.0, 1.0),
        upstream_b=(-1.0, 0.0),
        max_distance_m=300.0,
    )

    assert result is not None
    assert result[0] == pytest.approx(0.0, abs=1e-12)
    assert result[1] == pytest.approx(0.001, rel=1e-9)


def test_wedge_returns_none_beyond_radius() -> None:
    polygon = [
        (-0.001, -0.001),
        (-0.001, 0.001),
        (0.001, 0.001),
        (0.001, -0.001),
        (-0.001, -0.001),
    ]

    result = find_wedge_boundary_point(
        [polygon],
        crossing=(0.0, 0.0),
        upstream_a=(0.0, 1.0),
        upstream_b=(1.0, 0.0),
        max_distance_m=100.0,
    )

    assert result is None


def test_upstream_vectors_use_two_distinct_endpoint_ways() -> None:
    ways = {
        1: WayRecord(1, "A", (10, 20)),
        2: WayRecord(2, "B", (30, 20)),
        3: WayRecord(3, "A", (20, 40)),
        4: WayRecord(4, "C", (50, 20, 60)),
    }
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("A", "B"),
        way_ids=(1, 2, 3, 4),
    )
    coords = {
        10: (0.0, 0.001),
        20: (0.0, 0.0),
        30: (0.001, 0.0),
        40: (0.0, 0.001),
    }

    result = upstream_vectors(candidate, ways, coords)

    assert result is not None
    north, east = result
    assert north == pytest.approx((0.0, 110.54))
    assert east == pytest.approx((111.32, 0.0))


def test_upstream_vectors_handle_interior_way_with_previous_node() -> None:
    ways = {
        1: WayRecord(1, "A", (10, 20)),
        5: WayRecord(5, "B", (30, 20, 40)),
    }
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("A", "B"),
        way_ids=(1, 5),
    )
    coords = {
        10: (0.0, 0.001),
        20: (0.0, 0.0),
        30: (0.001, 0.0),
        40: (0.002, 0.0),
    }

    result = upstream_vectors(candidate, ways, coords)

    assert result is not None
    north, east = result
    assert north == pytest.approx((0.0, 110.54))
    assert east == pytest.approx((111.32, 0.0))


def test_upstream_vectors_skip_way_starting_at_node() -> None:
    ways = {6: WayRecord(6, "B", (20, 30))}
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("A", "B"),
        way_ids=(6,),
    )

    assert upstream_vectors(candidate, ways, {20: (0.0, 0.0), 30: (0.001, 0.0)}) is None


def test_neighbor_nodes_include_interior_previous_node() -> None:
    ways = {5: WayRecord(5, "B", (30, 20, 40))}
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("A", "B"),
        way_ids=(5,),
    )

    assert neighbor_nodes([candidate], ways) == {30}


def test_point_in_polygon_accepts_inside_and_boundary() -> None:
    square = [(0.0, 0.0), (0.0, 1.0), (1.0, 1.0), (1.0, 0.0), (0.0, 0.0)]

    assert point_in_polygon((0.5, 0.5), square) is True
    assert point_in_polygon((0.0, 0.5), square) is True
    assert point_in_polygon((0.0, 0.0), square) is True
    assert point_in_polygon((1.5, 0.5), square) is False


def test_containing_polygons_excludes_nearby_water_without_crossing() -> None:
    containing = [(0.0, 0.0), (0.0, 0.002), (0.002, 0.002), (0.002, 0.0), (0.0, 0.0)]
    unrelated = [
        (0.01, 0.01),
        (0.01, 0.012),
        (0.012, 0.012),
        (0.012, 0.01),
        (0.01, 0.01),
    ]

    result = containing_polygons([unrelated, containing], (0.001, 0.001))

    assert result == [containing]


def test_containment_gate_blocks_wedge_from_unrelated_polygon() -> None:
    crossing = (0.0, 0.0)
    unrelated = [
        (0.002, 0.002),
        (0.002, 0.004),
        (0.004, 0.004),
        (0.004, 0.002),
        (0.002, 0.002),
    ]

    nearby = containing_polygons([unrelated], crossing)

    assert nearby == []
    assert (
        find_wedge_boundary_point(
            nearby,
            crossing=crossing,
            upstream_a=(0.0, 1.0),
            upstream_b=(1.0, 0.0),
        )
        is None
    )


def test_build_bank_pins_keeps_shared_centerline_boundary_point(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path,
) -> None:
    coords = {
        20: (0.0, 0.0),
        10: (0.0, 0.001),
        30: (0.0001, 0.0),
        40: (0.0008, 0.0008),
        50: (-0.001, 0.001),
        60: (-0.001, -0.001),
    }
    ways = [
        WayRecord(1, "A", (10, 20)),
        WayRecord(2, "B", (30, 20)),
    ]
    polygons = [
        WaterPolygon("way", 14, "river", (30, 40, 50, 60, 30)),
    ]
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("A", "B"),
        way_ids=(1, 2),
    )
    monkeypatch.setattr(
        "etl.bank_pins.read_bank_inputs",
        lambda _path: (ways, set(), polygons),
    )
    monkeypatch.setattr(
        "etl.bank_pins.read_node_coords",
        lambda _path, _requested: coords,
    )

    rows, _stats = build_bank_pins(tmp_path / "unused.osm.pbf", [candidate])

    assert len(rows) == 1
    row = rows[0]
    assert row["pin_rule"] == "wedge_tip"
    assert row["pin_lon"] == pytest.approx(0.0001, abs=1e-12)
    assert row["pin_lat"] == pytest.approx(0.0, abs=1e-12)
    assert row["moved_m"] == pytest.approx(11.1, abs=0.1)


def test_river_mouth_pins_where_stream_leaves_large_lake() -> None:
    lake = [
        (-0.005, -0.005),
        (-0.005, 0.005),
        (0.005, 0.005),
        (0.005, -0.005),
        (-0.005, -0.005),
    ]
    ways = {
        2: WayRecord(2, "A", (10, 20), waterway="river", width_m=10.0),
        1: WayRecord(1, "B", (40, 30, 20), waterway="stream", width_m=3.0),
    }
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("A", "B"),
        way_ids=(2, 1),
    )
    coords = {
        10: (-0.002, 0.0),
        20: (0.0, 0.0),
        30: (0.0, 0.002),
        40: (0.0, 0.008),
    }

    result = find_river_mouth(
        [lake],
        candidate=candidate,
        ways_by_id=ways,
        coords=coords,
        crossing=(0.0, 0.0),
    )

    assert result is not None
    lon, lat, distance = result
    assert lon == pytest.approx(0.0, abs=1e-9)
    assert lat == pytest.approx(0.005, abs=1e-9)
    assert distance == pytest.approx(0.005 * 110_540.0, rel=1e-3)


def test_river_mouth_pins_at_boundary_node_without_continuation() -> None:
    lake = [
        (-0.005, -0.005),
        (-0.005, 0.005),
        (0.005, 0.005),
        (0.005, -0.005),
        (-0.005, -0.005),
    ]
    ways = {1: WayRecord(1, "B", (30, 20), waterway="stream", width_m=3.0)}
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("B",),
        way_ids=(1,),
    )
    coords = {20: (0.0, 0.0), 30: (0.0, 0.005)}

    result = find_river_mouth(
        [lake],
        candidate=candidate,
        ways_by_id=ways,
        coords=coords,
        crossing=(0.0, 0.0),
    )

    assert result is not None
    lon, lat, distance = result
    assert lon == pytest.approx(0.0, abs=1e-9)
    assert lat == pytest.approx(0.005, abs=1e-9)
    assert distance == pytest.approx(0.005 * 110_540.0, rel=1e-3)


def test_river_mouth_follows_connected_same_name_way_upstream() -> None:
    lake = [
        (-0.005, -0.005),
        (-0.005, 0.005),
        (0.005, 0.005),
        (0.005, -0.005),
        (-0.005, -0.005),
    ]
    ways = {
        1: WayRecord(1, "B", (30, 20), waterway="stream", width_m=3.0),
        2: WayRecord(2, "B", (40, 30), waterway="stream", width_m=3.0),
    }
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("B",),
        way_ids=(1,),
    )
    coords = {20: (0.0, 0.0), 30: (0.0, 0.002), 40: (0.0, 0.008)}
    by_name_node: dict[tuple[str, int], list[WayRecord]] = {}
    for way in ways.values():
        for node_id in way.node_refs:
            by_name_node.setdefault((way.name, node_id), []).append(way)

    result = find_river_mouth(
        [lake],
        candidate=candidate,
        ways_by_id=ways,
        coords=coords,
        crossing=(0.0, 0.0),
        ways_by_name_node=by_name_node,
    )

    assert result is not None
    lon, lat, distance = result
    assert lon == pytest.approx(0.0, abs=1e-9)
    assert lat == pytest.approx(0.005, abs=1e-9)
    assert distance == pytest.approx(0.005 * 110_540.0, rel=1e-3)


def test_river_mouth_ignores_small_ponds() -> None:
    pond = [
        (-0.0001, -0.0001),
        (-0.0001, 0.0001),
        (0.0001, 0.0001),
        (0.0001, -0.0001),
        (-0.0001, -0.0001),
    ]
    ways = {1: WayRecord(1, "B", (40, 30, 20), waterway="stream", width_m=3.0)}
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("B",),
        way_ids=(1,),
    )
    coords = {20: (0.0, 0.0), 30: (0.0, 0.00005), 40: (0.0, 0.0002)}

    result = find_river_mouth(
        [pond],
        candidate=candidate,
        ways_by_id=ways,
        coords=coords,
        crossing=(0.0, 0.0),
    )

    assert result is None


def test_river_mouth_respects_max_distance() -> None:
    lake = [
        (-0.005, -0.005),
        (-0.005, 0.005),
        (0.005, 0.005),
        (0.005, -0.005),
        (-0.005, -0.005),
    ]
    ways = {1: WayRecord(1, "B", (40, 30, 20), waterway="stream", width_m=3.0)}
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("B",),
        way_ids=(1,),
    )
    coords = {20: (0.0, 0.0), 30: (0.0, 0.002), 40: (0.0, 0.008)}

    result = find_river_mouth(
        [lake],
        candidate=candidate,
        ways_by_id=ways,
        coords=coords,
        crossing=(0.0, 0.0),
        max_distance_m=300.0,
    )

    assert result is None


def test_synthetic_bank_intersects_equal_width_banks() -> None:
    result = find_synthetic_bank_vertex(
        crossing=(0.0, 0.0),
        upstream_a=(0.0, 1.0),
        upstream_b=(1.0, 0.0),
        width_a_m=10.0,
        width_b_m=10.0,
    )

    assert result is not None
    lon, lat, distance = result
    assert lon == pytest.approx(10.0 / 111_320.0, rel=1e-3)
    assert lat == pytest.approx(10.0 / 110_540.0, rel=1e-3)
    assert distance == pytest.approx(14.142, rel=1e-3)


def test_synthetic_bank_uses_wider_river_offset() -> None:
    result = find_synthetic_bank_vertex(
        crossing=(0.0, 0.0),
        upstream_a=(0.0, 1.0),
        upstream_b=(1.0, 0.0),
        width_a_m=20.0,
        width_b_m=6.0,
    )

    assert result is not None
    lon, lat, distance = result
    assert lon == pytest.approx(20.0 / 111_320.0, rel=1e-3)
    assert lat == pytest.approx(6.0 / 110_540.0, rel=1e-3)
    assert distance == pytest.approx(20.88, rel=1e-2)


def test_synthetic_bank_rejects_parallel_branches() -> None:
    assert (
        find_synthetic_bank_vertex(
            crossing=(0.0, 0.0),
            upstream_a=(0.0, 1.0),
            upstream_b=(0.0, 1.0),
            width_a_m=10.0,
            width_b_m=10.0,
        )
        is None
    )


def test_synthetic_bank_respects_max_distance() -> None:
    assert (
        find_synthetic_bank_vertex(
            crossing=(0.0, 0.0),
            upstream_a=(0.0, 1.0),
            upstream_b=(1.0, 0.0),
            width_a_m=300.0,
            width_b_m=300.0,
        )
        is None
    )


def test_width_tags_and_waterway_defaults() -> None:
    assert parse_width_m("12.5 m") == 12.5
    assert parse_width_m("7,5") == 7.5
    assert parse_width_m(None) is None
    assert waterway_width_m("river", None) == 10.0
    assert waterway_width_m("stream", None) == 3.0
    assert waterway_width_m("river", "6") == 6.0


def test_upstream_branches_carry_waterway_width() -> None:
    ways = {
        1: WayRecord(1, "A", (10, 20), waterway="river", width_m=12.0),
        2: WayRecord(2, "B", (30, 20), waterway="stream", width_m=3.0),
    }
    candidate = ConfluenceCandidate(
        node_id=20,
        lon=0.0,
        lat=0.0,
        names=("A", "B"),
        way_ids=(1, 2),
    )
    coords = {
        10: (0.0, 0.001),
        20: (0.0, 0.0),
        30: (0.001, 0.0),
    }

    branches = upstream_branches(candidate, ways, coords)

    assert branches is not None
    assert branches[0].name == "A"
    assert branches[0].waterway == "river"
    assert branches[0].width_m == 12.0
    assert branches[1].name == "B"
    assert branches[1].waterway == "stream"
    assert branches[1].width_m == 3.0
