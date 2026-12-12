from etl.pbf_confluences import WaterPolygon
from etl.stream_network import (
    NetworkWay,
    add_gap_bridges,
    add_lake_bridges,
    build_stream_graph,
    nearest_node,
    normalize_name,
    walk_upstream,
)


def test_normalize_name_strips_case_and_punctuation():
    assert normalize_name("Prameň rieky Nitra") == "pramen rieky nitra"
    assert normalize_name("  Moštenica  ") == "mostenica"


def test_walk_upstream_reaches_farthest_node():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        4: (12.53, 49.50),
    }
    ways = [NetworkWay(10, "Test", (1, 2, 3, 4))]
    graph = build_stream_graph(ways, coords)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 4
    assert result.network_distance_m > 0
    assert result.at_confluence is False


def test_walk_upstream_counts_branch_points():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        4: (12.53, 49.50),
        5: (12.52, 49.51),
    }
    ways = [
        NetworkWay(10, "Test", (1, 2, 3)),
        NetworkWay(11, "Test", (3, 4)),
        NetworkWay(12, "Test", (3, 5)),
    ]
    graph = build_stream_graph(ways, coords)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id in (4, 5)
    assert result.branch_count == 1


def test_walk_upstream_stays_in_anchored_component():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        10: (14.50, 49.50),
        11: (14.51, 49.50),
        12: (14.52, 49.50),
    }
    ways = [
        NetworkWay(10, "Test", (1, 2, 3)),
        NetworkWay(20, "Test", (10, 11, 12)),
    ]
    graph = build_stream_graph(ways, coords)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 3


def test_nearest_node_uses_name_group_and_radius():
    coords = {1: (12.50, 49.50), 2: (12.60, 49.50)}
    ways = [NetworkWay(10, "Test", (1, 2))]
    graph = build_stream_graph(ways, coords)

    assert nearest_node(graph, "test", 12.5001, 49.5001, max_m=50) == 1
    assert nearest_node(graph, "other", 12.5001, 49.5001, max_m=50) is None


def test_gap_bridge_connects_near_endpoints():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.5103, 49.50), 4: (12.52, 49.50)}
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "Test", (3, 4))]
    graph = build_stream_graph(ways, coords)
    add_gap_bridges(graph, max_gap_m=50.0)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 4
    assert result.max_gap_m > 0
    assert result.max_lake_bridge_m == 0


def test_gap_bridge_rejects_long_gap():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.512, 49.50), 4: (12.52, 49.50)}
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "Test", (3, 4))]
    graph = build_stream_graph(ways, coords)
    add_gap_bridges(graph, max_gap_m=30.0)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 2
    assert result.max_gap_m == 0


def test_gap_bridge_does_not_join_different_names():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.5103, 49.50), 4: (12.52, 49.50)}
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "Other", (3, 4))]
    graph = build_stream_graph(ways, coords)
    add_gap_bridges(graph, max_gap_m=50.0)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 2
    assert result.max_gap_m == 0


def test_gap_bridge_skips_endpoint_without_coords():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 4: (12.52, 49.50)}
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "Test", (3, 4))]
    graph = build_stream_graph(ways, coords)
    add_gap_bridges(graph, max_gap_m=50.0)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 2
    assert result.max_gap_m == 0


def test_lake_bridge_requires_water_polygon():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.53, 49.50),
        4: (12.54, 49.50),
        5: (12.505, 49.495),
        6: (12.535, 49.495),
        7: (12.535, 49.505),
        8: (12.505, 49.505),
    }
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "Test", (3, 4))]
    polygon = WaterPolygon("way", 99, "Lake", (5, 6, 7, 8, 5))
    graph = build_stream_graph(ways, coords, polygons=[polygon])
    add_gap_bridges(graph, max_gap_m=30.0)
    add_lake_bridges(graph, max_bridge_m=3000.0)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 4
    assert result.max_lake_bridge_m > 0
    assert result.max_gap_m == 0


def test_lake_bridge_skips_without_polygon():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.53, 49.50),
        4: (12.54, 49.50),
    }
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "Test", (3, 4))]
    graph = build_stream_graph(ways, coords)
    add_lake_bridges(graph, max_bridge_m=3000.0)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 2
    assert result.max_lake_bridge_m == 0


def test_gap_bridge_skips_endpoints_already_connected():
    coords = {
        1: (12.50, 49.50),
        2: (12.52, 49.50),
        3: (12.52, 49.52),
        4: (12.50, 49.52),
    }
    ways = [NetworkWay(10, "Test", (1, 2, 3, 4))]
    graph = build_stream_graph(ways, coords)
    add_gap_bridges(graph, max_gap_m=3000.0)

    bridges = [edge for edges in graph.adjacency["test"].values() for edge in edges if edge.bridge]
    result = walk_upstream(graph, "test", 1)

    assert bridges == []
    assert result.node_id == 4
    assert result.max_gap_m == 0


def test_lake_bridge_skips_pair_already_gap_bridged():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.5103, 49.50),
        4: (12.52, 49.50),
        5: (12.505, 49.495),
        6: (12.535, 49.495),
        7: (12.535, 49.505),
        8: (12.505, 49.505),
    }
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "Test", (3, 4))]
    polygon = WaterPolygon("way", 99, "Lake", (5, 6, 7, 8, 5))
    graph = build_stream_graph(ways, coords, polygons=[polygon])
    add_gap_bridges(graph, max_gap_m=50.0)
    add_lake_bridges(graph, max_bridge_m=3000.0)

    lake_bridges = [
        edge
        for edges in graph.adjacency["test"].values()
        for edge in edges
        if edge.bridge == "lake"
    ]
    result = walk_upstream(graph, "test", 1)

    assert lake_bridges == []
    assert result.node_id == 4
    assert result.max_gap_m > 0
    assert result.max_lake_bridge_m == 0
