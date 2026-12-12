from etl.stream_network import (
    NetworkWay,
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
