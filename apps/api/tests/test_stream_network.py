from etl.pbf_confluences import WaterPolygon
from etl.stream_network import (
    Anchor,
    ConfluenceAnchor,
    NetworkWay,
    SpringAnchor,
    SpringIndex,
    UpstreamResult,
    add_gap_bridges,
    add_lake_bridges,
    build_stream_graph,
    choose_anchor,
    choose_component_mouth,
    choose_traversal_mouth,
    classify_confidence,
    connected_components,
    nearest_node,
    normalize_name,
    snap_to_spring,
    walk_unnamed_continuation,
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
    assert result.unvisited_nearby is False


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


def test_choose_anchor_prefers_named_confluence():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2, 3))], coords)
    confluences = [
        ConfluenceAnchor(7, "Soutok Test a Other", 12.5001, 49.5001, ("Test", "Other")),
    ]

    anchor = choose_anchor(graph, "test", 12.52, 49.50, confluences)

    assert anchor is not None
    assert anchor.kind == "confluence"
    assert anchor.confluence_id == 7
    assert anchor.node_id == 1


def test_choose_anchor_picks_confluence_nearest_mouth():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2, 3))], coords)
    confluences = [
        ConfluenceAnchor(7, "Soutok Test a First", 12.5001, 49.5001, ("Test", "First")),
        ConfluenceAnchor(8, "Soutok Test a Second", 12.5199, 49.5001, ("Test", "Second")),
    ]

    anchor = choose_anchor(graph, "test", 12.52, 49.50, confluences)

    assert anchor is not None
    assert anchor.kind == "confluence"
    assert anchor.confluence_id == 8
    assert anchor.node_id == 3


def test_choose_anchor_falls_back_to_node_nearest_mouth():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2))], coords)
    confluences = [
        ConfluenceAnchor(7, "Soutok Other and Third", 12.5001, 49.5001, ("Other", "Third")),
    ]

    anchor = choose_anchor(graph, "test", 12.51, 49.50, confluences)

    assert anchor is not None
    assert anchor.kind == "relation_mouth"
    assert anchor.confluence_id is None
    assert anchor.node_id == 2
    assert anchor.distance_m == 0.0


def test_choose_anchor_returns_none_without_near_node():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2))], coords)

    assert choose_anchor(graph, "test", 12.60, 49.50, []) is None


def test_relation_mouth_fallback_is_medium_confidence():
    anchor = Anchor(2, "relation_mouth", None, 0.0)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, False)

    assert classify_confidence(anchor, result, None, [], "test") == "medium"


def test_spring_at_head_is_high_confidence():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2))], coords)
    anchor = Anchor(2, "confluence", 7, 0.0)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, False)
    spring = SpringAnchor(99, "Prameň Testu", 12.5001, 49.5001)

    assert snap_to_spring(graph, result, "test", [spring]) is not None
    assert classify_confidence(anchor, result, spring, [], "test") == "high"


def test_endpoint_at_same_name_confluence_is_low():
    anchor = Anchor(2, "confluence", 7, 0.0)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, True)
    confluences = [
        ConfluenceAnchor(8, "Soutok Test a Other", 12.5001, 49.5001, ("Test", "Other")),
    ]

    assert classify_confidence(anchor, result, None, confluences, "test") == "low"


def test_snap_to_spring_prefers_nearest_match():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2))], coords)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, False)
    springs = [
        SpringAnchor(99, "Prameň Testu", 12.5010, 49.5010),
        SpringAnchor(98, "Prameň Testu", 12.5002, 49.5002),
    ]

    snapped = snap_to_spring(graph, result, "test", springs)

    assert snapped is not None
    assert snapped.id == 98


def test_spring_index_matches_expected_names():
    springs = [
        SpringAnchor(1, "Prameň rieky Nitra", 12.50, 49.50),
        SpringAnchor(2, "Prameň Moštenického potoka", 12.50, 49.50),
        SpringAnchor(3, "Suchý jarok", 12.50, 49.50),
        SpringAnchor(4, "Prameň Testu", 12.50, 49.50),
    ]
    index = SpringIndex(springs)

    assert [spring.id for spring in index.matches("Nitra")] == [1]
    assert [spring.id for spring in index.matches("Moštenický potok")] == [2]
    assert [spring.id for spring in index.matches("Suchý potok")] == []
    assert [spring.id for spring in index.matches("Test")] == [4]


def test_snap_to_spring_accepts_prebuilt_index():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2))], coords)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, False)
    springs = [
        SpringAnchor(99, "Prameň Testu", 12.5010, 49.5010),
        SpringAnchor(98, "Prameň Testu", 12.5002, 49.5002),
        SpringAnchor(97, "Prameň Iný", 12.5001, 49.5001),
    ]

    assert snap_to_spring(graph, result, "test", SpringIndex(springs)) == snap_to_spring(
        graph, result, "test", springs
    )


def test_snap_to_spring_rejects_partial_stem():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2))], coords)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, False)
    spring = SpringAnchor(99, "Prameň Testu", 12.5001, 49.5001)

    assert snap_to_spring(graph, result, "tes", [spring]) is None


def _snap_named(name: str, spring_name: str) -> SpringAnchor | None:
    coords = {1: (12.50, 49.50)}
    graph = build_stream_graph([NetworkWay(10, name, (1,))], coords)
    result = UpstreamResult(1, 12.50, 49.50, 0.0, 0.0, 0.0, 0, False)
    spring = SpringAnchor(99, spring_name, 12.5001, 49.5001)
    return snap_to_spring(graph, result, name, [spring])


def test_snap_to_spring_matches_single_word_across_inflection():
    assert _snap_named("Nitra", "Prameň rieky Nitra") is not None


def test_snap_to_spring_matches_multiword_inflected_name():
    assert _snap_named("Moštenický potok", "Prameň Moštenického potoka") is not None


def test_snap_to_spring_matches_diminutive_inflected_name():
    assert _snap_named("Handlovka", "Prameň Handlovky") is not None


def test_snap_to_spring_rejects_missing_qualifier():
    assert _snap_named("Malá Svinka", "Prameň Svinka") is None


def test_snap_to_spring_rejects_different_stream_type():
    assert _snap_named("Suchý potok", "Suchý jarok") is None


def test_snap_to_spring_respects_radius():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2))], coords)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, False)
    spring = SpringAnchor(99, "Prameň Testu", 12.51, 49.50)

    assert snap_to_spring(graph, result, "test", [spring]) is None


def test_gap_bridge_limits_confidence_to_medium():
    anchor = Anchor(2, "confluence", 7, 0.0)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 5.0, 0.0, 0, False)

    assert classify_confidence(anchor, result, None, [], "test") == "medium"


def test_branch_point_limits_confidence_to_medium():
    anchor = Anchor(2, "confluence", 7, 0.0)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 1, False)

    assert classify_confidence(anchor, result, None, [], "test") == "medium"


def test_nearby_confluence_limits_confidence_to_medium():
    anchor = Anchor(2, "confluence", 7, 0.0)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, False)
    confluences = [
        ConfluenceAnchor(8, "Soutok Test a Other", 12.505, 49.50, ("Test", "Other")),
    ]

    assert classify_confidence(anchor, result, None, confluences, "test") == "medium"


def test_nearby_other_name_confluence_does_not_lower_confidence():
    anchor = Anchor(2, "confluence", 7, 0.0)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, False)
    confluences = [
        ConfluenceAnchor(8, "Soutok Other and Third", 12.5001, 49.5001, ("Other", "Third")),
    ]

    assert classify_confidence(anchor, result, None, confluences, "test") == "high"


def test_spring_beats_relation_mouth_fallback():
    anchor = Anchor(2, "relation_mouth", None, 0.0)
    result = UpstreamResult(1, 12.50, 49.50, 100.0, 0.0, 0.0, 0, False)
    spring = SpringAnchor(99, "Prameň Testu", 12.5001, 49.5001)

    assert classify_confidence(anchor, result, spring, [], "test") == "high"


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


def test_choose_traversal_mouth_starts_at_upstream_end_with_longer_tail():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        4: (12.53, 49.50),
        5: (12.54, 49.50),
        6: (12.55, 49.50),
        7: (12.56, 49.50),
    }
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2, 3, 4, 5, 6, 7))], coords)
    confluences = [
        ConfluenceAnchor(7, "Soutok Test a Other", 12.56, 49.50, ("Test", "Other")),
    ]

    mouth = choose_traversal_mouth(graph, "test", 12.56, 49.50, confluences)

    assert mouth is not None
    assert mouth.node_id == 7
    assert mouth.is_leaf is True
    assert mouth.confluence_id == 7
    assert mouth.kind == "confluence"
    # An interior start would walk into the longer downstream tail.
    assert walk_upstream(graph, "test", 3).node_id == 7
    assert walk_upstream(graph, "test", mouth.node_id).node_id == 1


def test_choose_traversal_mouth_marks_interior_relation_mouth():
    refs_by_way = {10: (1, 2, 3), 11: (3, 4, 5)}
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        4: (12.53, 49.50),
        5: (12.54, 49.50),
    }
    graph = build_stream_graph(
        [NetworkWay(10, "Test", refs_by_way[10]), NetworkWay(11, "Test", refs_by_way[11])],
        coords,
    )

    mouth = choose_traversal_mouth(graph, "test", 12.52, 49.50, [])

    assert mouth is not None
    assert mouth.node_id == 3
    assert mouth.is_leaf is False
    assert mouth.kind == "relation_mouth"


def test_lake_split_without_bridge_is_low():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        4: (12.53, 49.50),
    }
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "Test", (3, 4))]
    graph = build_stream_graph(ways, coords)
    add_gap_bridges(graph, max_gap_m=30.0)
    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 2
    assert result.unvisited_nearby is True
    assert classify_confidence(Anchor(1, "confluence", 7, 0.0), result, None, [], "test") == "low"


def test_choose_traversal_mouth_ignores_way_direction():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        4: (12.53, 49.50),
        5: (12.54, 49.50),
        6: (12.55, 49.50),
        7: (12.56, 49.50),
    }
    # Reversed way direction: the last node is the upstream leaf.
    graph = build_stream_graph([NetworkWay(10, "Test", (7, 6, 5, 4, 3, 2, 1))], coords)
    confluences = [
        ConfluenceAnchor(7, "Soutok Test a Other", 12.56, 49.50, ("Test", "Other")),
    ]

    mouth = choose_traversal_mouth(graph, "test", 12.56, 49.50, confluences)

    assert mouth is not None
    assert mouth.node_id == 7
    assert mouth.is_leaf is True
    assert walk_upstream(graph, "test", mouth.node_id).node_id == 1


def test_choose_traversal_mouth_caps_confluence_distance():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2, 3))], coords)
    confluences = [
        ConfluenceAnchor(7, "Soutok Test a Other", 12.60, 49.50, ("Test", "Other")),
    ]

    mouth = choose_traversal_mouth(graph, "test", 12.52, 49.50, confluences)

    assert mouth is not None
    assert mouth.kind == "relation_mouth"
    assert mouth.confluence_id is None


def test_walk_unnamed_continuation_reaches_unnamed_leaf():
    ways = [
        NetworkWay(11, "unnamed", (2, 3)),
        NetworkWay(12, "unnamed", (3, 4)),
        NetworkWay(13, "unnamed", (5, 6)),
    ]
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (12.52, 49.50),
        4: (12.53, 49.50),
        5: (12.53, 49.51),
        6: (12.54, 49.51),
    }

    result = walk_unnamed_continuation(build_stream_graph(ways, coords), 2)

    assert result is not None
    assert result.node_id == 4
    assert result.network_distance_m > 0
    assert result.unvisited_nearby is False


def test_connected_components_returns_each_disconnected_basin():
    coords = {
        1: (12.50, 49.50),
        2: (12.51, 49.50),
        3: (13.50, 49.50),
        4: (13.51, 49.50),
    }
    ways = [
        NetworkWay(20, "Test", (3, 4)),
        NetworkWay(10, "Test", (1, 2)),
    ]
    graph = build_stream_graph(ways, coords)

    components = connected_components(graph, "test")

    assert [sorted(component) for component in components] == [[1, 2], [3, 4]]


def test_choose_component_mouth_uses_leaf_near_published_confluence():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.52, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2, 3))], coords)
    confluences = [
        ConfluenceAnchor(7, "Soutok Test a Other", 12.5201, 49.5001, ("Test", "Other")),
    ]

    mouth = choose_component_mouth(graph, "test", {1, 2, 3}, confluences)

    assert mouth is not None
    assert mouth.node_id == 3
    assert mouth.is_leaf is True
    assert mouth.confluence_id == 7
    assert mouth.kind == "confluence"
    assert mouth.distance_m < 50.0


def test_choose_component_mouth_skips_confluence_without_other_watercourse():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2))], coords)
    confluences = [
        ConfluenceAnchor(7, "Soutok Test", 12.5101, 49.5001, ("Test",)),
        ConfluenceAnchor(8, "Soutok Test a Other", 12.5300, 49.5000, ("Test", "Other")),
    ]

    mouth = choose_component_mouth(graph, "test", {1, 2}, confluences)

    assert mouth is None
