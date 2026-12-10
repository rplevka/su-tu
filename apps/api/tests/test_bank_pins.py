"""Tests for the A-B wedge bank pin pass."""

from __future__ import annotations

import pytest

from etl.bank_pins import (
    containing_polygons,
    find_wedge_vertex,
    neighbor_nodes,
    point_in_polygon,
    upstream_vectors,
)
from etl.pbf_confluences import ConfluenceCandidate, WayRecord


def test_wedge_picks_nearest_boundary_vertex_between_upstream_branches() -> None:
    # Small square water polygon around the crossing. Corners are about 157 m away.
    polygon = [
        (-0.001, -0.001),
        (-0.001, 0.001),
        (0.001, 0.001),
        (0.001, -0.001),
        (-0.001, -0.001),
    ]

    result = find_wedge_vertex(
        [polygon],
        crossing=(0.0, 0.0),
        upstream_a=(0.0, 1.0),
        upstream_b=(1.0, 0.0),
        max_distance_m=300.0,
    )

    assert result is not None
    lon, lat, distance = result
    assert lon == 0.001
    assert lat == 0.001
    assert 150 < distance < 165


def test_wedge_picks_northwest_vertex_for_north_and_west_branches() -> None:
    polygon = [
        (-0.001, -0.001),
        (-0.001, 0.001),
        (0.001, 0.001),
        (0.001, -0.001),
        (-0.001, -0.001),
    ]

    result = find_wedge_vertex(
        [polygon],
        crossing=(0.0, 0.0),
        upstream_a=(0.0, 1.0),
        upstream_b=(-1.0, 0.0),
        max_distance_m=300.0,
    )

    assert result is not None
    assert result[0] == -0.001
    assert result[1] == 0.001


def test_wedge_returns_none_beyond_radius() -> None:
    polygon = [
        (-0.001, -0.001),
        (-0.001, 0.001),
        (0.001, 0.001),
        (0.001, -0.001),
        (-0.001, -0.001),
    ]

    result = find_wedge_vertex(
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
        find_wedge_vertex(
            nearby,
            crossing=crossing,
            upstream_a=(0.0, 1.0),
            upstream_b=(1.0, 0.0),
        )
        is None
    )


def test_wedge_skips_waterway_centerline_vertices() -> None:
    polygon = [
        (-0.001, -0.001),
        (-0.001, 0.001),
        (0.0008, 0.0008),
        (0.001, 0.001),
        (0.001, -0.001),
        (-0.001, -0.001),
    ]

    result = find_wedge_vertex(
        [polygon],
        crossing=(0.0, 0.0),
        upstream_a=(0.0, 1.0),
        upstream_b=(1.0, 0.0),
        excluded_points={(0.0008, 0.0008)},
    )

    assert result is not None
    assert result[0] == 0.001
    assert result[1] == 0.001
