# Connected Stream Sources Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the suspended inferred stream-source layer with a connected named watercourse extractor that publishes only high and medium confidence sources, stages low confidence candidates, and hides stale pins.

**Architecture:** A new pure graph module resolves named waterways across the whole CZ/SK PBF, anchors at a published same-name confluence, walks upstream, bridges small gaps and lakes, and scores confidence. A CLI writes the fixture. The existing loader is extended to stage low-confidence rows and hide stale published rows.

**Tech Stack:** Python 3.12, existing PBF reader in `etl/pbf_confluences.py`, Shapely 2, asyncpg, pytest, Postgres/PostGIS.

**Spec:** `docs/superpowers/specs/2026-12-12-connected-stream-sources-design.md`

## Global Constraints

- CZ and SK only.
- Named ways only. No unnamed-branch tracing in v1.
- Exact normalized primary `name` only. No alias graph joins in v1.
- No DEM in v1.
- Keep `source_id=osm:relation:<id>` stable.
- Publish `source_confidence=high|medium`. Stage `low` in `staging_pois`.
- Do not add a POI category or change the client contract.
- Do not add dependencies. `shapely` and `asyncpg` already exist.
- Never use em dashes in code or docs. Use hyphens.
- Use the test DB `su_tu_test_fix` for DB tests.

## Review Focus

- Same name in two basins: the anchor must select one component, not join both.
- Gap and lake bridges must not connect unrelated branches.
- An endpoint at or below a same-name confluence must be low confidence and hidden.
- A published spring must win over a duplicate stream row.
- Stale published stream rows must be hidden when absent from the new fixture.

---

### Task 1: Stream Graph Core and Upstream Walk

**Files:**
- Create: `apps/api/etl/stream_network.py`
- Create: `apps/api/tests/test_stream_network.py`

**Interfaces:**
- Consumes: `WaterPolygon` from `etl.pbf_confluences`.
- Produces:
  - `NetworkWay(way_id: int, name: str, node_refs: tuple[int, ...], waterway: str = "stream")`
  - `GraphEdge(other: int, way_id: int, distance_m: float, gap_m: float = 0.0, bridge: str = "")`
  - `StreamGraph(coords: dict[int, tuple[float, float]], adjacency: dict[str, dict[int, list[GraphEdge]]], endpoints: dict[str, list[int]], polygons: list[WaterPolygon])`
  - `UpstreamResult(node_id: int, lon: float, lat: float, network_distance_m: float, max_gap_m: float, max_lake_bridge_m: float, branch_count: int, at_confluence: bool)`
  - `normalize_name(name: str) -> str`
  - `build_stream_graph(ways: Sequence[NetworkWay], coords: Mapping[int, tuple[float, float]], polygons: Sequence[WaterPolygon] = ()) -> StreamGraph`
  - `walk_upstream(graph: StreamGraph, name: str, anchor_node: int) -> UpstreamResult`
  - `nearest_node(graph: StreamGraph, name: str, lon: float, lat: float, max_m: float = 100.0) -> int | None`

- [ ] **Step 1: Write the failing tests**

```python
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_stream_network.py -q`
Expected: FAIL with `ModuleNotFoundError: No module named 'etl.stream_network'`.

- [ ] **Step 3: Implement the graph module**

Add the dataclasses and functions. Use a `dict` keyed by normalized name, then node id, then a list of `GraphEdge`. Compute edge distance with the same flat approximation used by the loader:

```python
dx = (lon2 - lon1) * 111_320 * cos(radians((lat1 + lat2) / 2))
dy = (lat2 - lat1) * 110_540
distance = hypot(dx, dy)
```

`walk_upstream` is an undirected BFS from `anchor_node`. Track the farthest node by cumulative network distance. Track `max_gap_m` and `max_lake_bridge_m` on the path to each node. Compute `branch_count` as the number of visited nodes with degree greater than 2. Set `at_confluence` when the farthest node has degree greater than 2.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_stream_network.py -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/stream_network.py apps/api/tests/test_stream_network.py
git commit -m "feat(etl): add connected stream graph"
```

---

### Task 2: Gap and Lake Bridges

**Files:**
- Modify: `apps/api/etl/stream_network.py`
- Modify: `apps/api/tests/test_stream_network.py`

**Interfaces:**
- Consumes: `StreamGraph` from Task 1, `WaterPolygon` from `etl.pbf_confluences`.
- Produces:
  - `add_gap_bridges(graph: StreamGraph, max_gap_m: float = 30.0) -> None`
  - `add_lake_bridges(graph: StreamGraph, max_bridge_m: float = 2000.0) -> None`

- [ ] **Step 1: Write the failing tests**

```python
from etl.pbf_confluences import WaterPolygon
from etl.stream_network import (
    NetworkWay,
    add_gap_bridges,
    add_lake_bridges,
    build_stream_graph,
    walk_upstream,
)


def test_gap_bridge_connects_near_endpoints():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50), 3: (12.5103, 49.50), 4: (12.52, 49.50)}
    ways = [NetworkWay(10, "Test", (1, 2)), NetworkWay(11, "Test", (3, 4))]
    graph = build_stream_graph(ways, coords)
    add_gap_bridges(graph, max_gap_m=50.0)

    result = walk_upstream(graph, "test", 1)

    assert result.node_id == 4
    assert result.max_gap_m > 0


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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_stream_network.py -q`
Expected: FAIL with `ImportError: cannot import name 'add_gap_bridges'`.

- [ ] **Step 3: Implement the bridge functions**

`add_gap_bridges` iterates the endpoints of each name group. It adds an undirected edge when the two endpoints are within `max_gap_m` and are not already in the same connected component. Set `gap_m` to the distance and `bridge="gap"`.

`add_lake_bridges` uses Shapely `Polygon` and `LineString` from the water polygon node coordinates. It adds an edge only when the straight line between same-name endpoints intersects a water polygon, both endpoints are not already connected, and the distance is at most `max_bridge_m`. Set `gap_m` to the distance, `bridge="lake"`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_stream_network.py -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/stream_network.py apps/api/tests/test_stream_network.py
git commit -m "feat(etl): bridge stream gaps and lakes"
```

---

### Task 3: Anchor Choice, Spring Snap, Confidence

**Files:**
- Modify: `apps/api/etl/stream_network.py`
- Modify: `apps/api/tests/test_stream_network.py`

**Interfaces:**
- Consumes: Task 1 graph and Task 2 bridges.
- Produces:
  - `ConfluenceAnchor(id: int, name: str, lon: float, lat: float, names: tuple[str, ...])`
  - `SpringAnchor(id: int, name: str, lon: float, lat: float)`
  - `Anchor(node_id: int, kind: str, confluence_id: int | None, distance_m: float)`
  - `choose_anchor(graph: StreamGraph, name: str, mouth_lon: float, mouth_lat: float, confluences: Sequence[ConfluenceAnchor], max_m: float = 100.0) -> Anchor | None`
  - `snap_to_spring(graph: StreamGraph, result: UpstreamResult, name: str, springs: Sequence[SpringAnchor], max_m: float = 200.0) -> SpringAnchor | None`
  - `classify_confidence(anchor: Anchor, result: UpstreamResult, spring: SpringAnchor | None, confluences: Sequence[ConfluenceAnchor], name: str) -> str`

- [ ] **Step 1: Write the failing tests**

```python
from etl.stream_network import (
    Anchor,
    ConfluenceAnchor,
    NetworkWay,
    SpringAnchor,
    UpstreamResult,
    build_stream_graph,
    choose_anchor,
    classify_confidence,
    nearest_node,
    snap_to_spring,
)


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


def test_relation_mouth_fallback_is_medium_confidence():
    coords = {1: (12.50, 49.50), 2: (12.51, 49.50)}
    graph = build_stream_graph([NetworkWay(10, "Test", (1, 2))], coords)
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_stream_network.py -q`
Expected: FAIL with missing names.

- [ ] **Step 3: Implement anchors and confidence**

`choose_anchor` finds confluences whose normalized `names` contain the normalized stream name. For each, find the nearest graph node within `max_m`. Among candidates, choose the one nearest `(mouth_lon, mouth_lat)`. If none, return an `Anchor` for the nearest node to the mouth with `kind="relation_mouth"`.

`snap_to_spring` finds a spring within `max_m` of the result point whose normalized name contains the normalized stream name as a token, or a token that starts with the stream name when the stream name is at least four characters. Return the nearest.

`classify_confidence` applies the spec rules:

- low if the endpoint is within 100 m of a same-name confluence and no spring
- low if the endpoint is at a confluence with degree greater than 2
- medium if the anchor is `relation_mouth` and no spring
- medium if `max_gap_m > 0`, `max_lake_bridge_m > 0`, or `branch_count > 0`
- medium if a same-name confluence is within 1 km
- high if a spring is present
- high otherwise

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_stream_network.py -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/stream_network.py apps/api/tests/test_stream_network.py
git commit -m "feat(etl): score stream source confidence"
```

---

### Task 4: Relation Mouth Helper

**Files:**
- Modify: `apps/api/etl/pbf_stream_sources.py`
- Modify: `apps/api/tests/test_pbf_stream_sources.py`

**Interfaces:**
- Consumes: `WaterwayRelation`, `read_way_refs`, `read_node_coords`.
- Produces: `select_mouth_node(relation: WaterwayRelation, refs_by_way: Mapping[int, tuple[int, ...]], coords: Mapping[int, tuple[float, float]], anchor_points: Sequence[tuple[float, float]] = ()) -> int | None`

- [ ] **Step 1: Write the failing test**

```python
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_pbf_stream_sources.py::test_select_mouth_node_prefers_leaf_nearest_anchor -q`
Expected: FAIL with `ImportError`.

- [ ] **Step 3: Implement the helper**

Collect the last located node of each main-stream or empty-role member. Empty-role is treated as main stream, consistent with `select_source_node`. If `anchor_points` is non-empty, return the leaf nearest to any anchor point. Otherwise return the last located node of the first main-stream or empty-role member. Return `None` when no member has coordinates.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_pbf_stream_sources.py -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/pbf_stream_sources.py apps/api/tests/test_pbf_stream_sources.py
git commit -m "feat(etl): select relation mouth for stream anchors"
```

---

### Task 5: Build Connected Candidates CLI

**Files:**
- Create: `apps/api/etl/build_connected_stream_sources.py`
- Create: `apps/api/tests/test_build_connected_stream_sources.py`

**Interfaces:**
- Consumes: Tasks 1-4, `read_bank_inputs`, `read_node_coords`, `read_waterway_relations`, `read_way_refs`.
- Produces:
  - `build_candidates(relations, ways, coords, polygons, confluences, springs, refs_by_way, source_version) -> tuple[list[dict], dict[str, int]]`
  - CLI `python -m etl.build_connected_stream_sources --pbf PATH [--pbf PATH] --database-url URL --out PATH [--lake-bridges]`

- [ ] **Step 1: Write the failing test**

```python
from etl.build_connected_stream_sources import build_candidates
from etl.pbf_stream_sources import WaterwayRelation
from etl.stream_network import ConfluenceAnchor, NetworkWay, SpringAnchor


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
    confluences = [ConfluenceAnchor(7, "Soutok Test a Other", 12.5001, 49.5001, ("Test", "Other"))]

    candidates, stats = build_candidates(
        [relation], ways, coords, [], confluences, [], {10: (1, 2, 3)}, "test"
    )

    assert len(candidates) == 1
    assert candidates[0]["relation_id"] == 100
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
    confluences = [ConfluenceAnchor(7, "Soutok Test a Other", 12.5001, 49.5001, ("Test", "Other"))]
    springs = [SpringAnchor(99, "Prameň Testu", 12.5201, 49.5001)]

    candidates, stats = build_candidates(
        [relation], ways, coords, [], confluences, springs, {10: (1, 2, 3)}, "test"
    )

    assert candidates == []
    assert stats["skipped_spring_endpoint"] == 1
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_build_connected_stream_sources.py -q`
Expected: FAIL with `ModuleNotFoundError`.

- [ ] **Step 3: Implement the builder**

`build_candidates` builds one graph per call, adds gap and lake bridges, selects each relation's mouth with `select_mouth_node(relation, refs_by_way, coords, confluence_points)`, chooses the anchor, walks upstream, snaps to a spring, classifies confidence, and emits a candidate dict in the existing fixture shape plus:

```python
{
    "source_confidence": "high",
    "anchor_confluence_id": 7,
    "gap_snapped_m": 0.0,
    "lake_bridge_m": 0.0,
    "branch_count": 0,
}
```

If the endpoint snaps to a published spring, skip the candidate and increment `skipped_spring_endpoint`. If no anchor, increment `skipped_no_anchor`.

The CLI reads all `--pbf` files, merges ways and coordinates by id, reads relations, reads all relation member way refs with `read_way_refs`, queries published `soutok` and `pramen` rows from the database, calls `build_candidates`, and writes `{"generated_at": ..., "source_version": ..., "candidates": [...]}`. Lake bridges are off by default; `--lake-bridges` opts in and is the only path that loads water-polygon coordinates. Relations with no anchor are counted in `skipped_no_anchor` and are not staged.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd apps/api && .venv/bin/python -m pytest tests/test_build_connected_stream_sources.py -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/build_connected_stream_sources.py apps/api/tests/test_build_connected_stream_sources.py
git commit -m "feat(etl): build connected stream source candidates"
```

---

### Task 6: Loader Staging and Stale Cleanup

**Files:**
- Modify: `apps/api/etl/load_pbf_stream_sources.py`
- Modify: `apps/api/tests/test_load_pbf_stream_sources.py`

**Interfaces:**
- Consumes: candidate dicts from Task 5.
- Produces:
  - `stream_source_metadata` copies `source_confidence`, `anchor_confluence_id`, `gap_snapped_m`, `lake_bridge_m`, and `branch_count`.
  - `load_stream_rows` stages low-confidence rows and hides stale published rows.
  - New stats: `staged_low_confidence`, `hidden_stale`.

- [ ] **Step 1: Write the failing loader tests**

```python
@pytest.mark.asyncio
async def test_load_stream_rows_stages_low_confidence(db_session) -> None:
    source_id = "osm:relation:test-low-confidence"
    row = row_for(source_id, 12.5, 49.5, "Test")
    row.metadata["source_confidence"] = "low"

    try:
        stats = await load_stream_rows(db_session, [row])

        assert stats["inserted"] == 0
        assert stats["staged_low_confidence"] == 1
        status = await db_session.scalar(
            text("SELECT status FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        reason = await db_session.scalar(
            text("SELECT reason FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        assert status == "pending"
        assert reason == "low_confidence_stream_source"
    finally:
        await db_session.execute(
            text("DELETE FROM staging_pois WHERE source_id=:source_id"),
            {"source_id": source_id},
        )
        await _delete_rows(db_session, [source_id])


@pytest.mark.asyncio
async def test_load_stream_rows_hides_stale_connected_row(db_session) -> None:
    stale_id = "osm:relation:test-stale-connected"
    await db_session.execute(
        text(
            "INSERT INTO pois (category_id, slug, name, geom, source, source_id, "
            "source_version, confidence, status, metadata) "
            "VALUES ((SELECT id FROM categories WHERE slug='pramen'), "
            "'test-stale-connected', 'Stale', "
            "ST_GeogFromText('SRID=4326;POINT(12.5 49.5)'), 'osm', :source_id, "
            "'test', 'low', 'published', "
            "'{\"point_type\":\"stream_source\",\"source_method\":\"connected_named_network\"}'::jsonb)"
        ),
        {"source_id": stale_id},
    )
    await db_session.commit()

    try:
        stats = await load_stream_rows(db_session, [])
        assert stats["hidden_stale"] == 1
        status = await db_session.scalar(
            text("SELECT status FROM pois WHERE source_id=:source_id"),
            {"source_id": stale_id},
        )
        assert status == "hidden"
    finally:
        await _delete_rows(db_session, [stale_id])
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && TEST_DATABASE_URL=postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu_test_fix .venv/bin/python -m pytest tests/test_load_pbf_stream_sources.py -q`
Expected: FAIL on missing stats or staging.

- [ ] **Step 3: Implement staging and stale cleanup**

Partition rows before `load_rows`:

```python
low_rows = [row for row in kept if row.metadata.get("source_confidence") == "low"]
publishable = [row for row in kept if row not in low_rows]
```

Stage low rows with a delete-then-insert keyed by `source_id` and `reason='low_confidence_stream_source'`. Insert into `staging_pois` with `status='pending'`, `confidence='low'`, and the same metadata.

After `load_rows`, hide published rows with `metadata->>'source_method'='connected_named_network'` whose `source_id` is not in the publishable ids. Add stats.

Set `LaunchCandidate.confidence` in `stream_source_to_row`:

```python
source_confidence = str(item.get("source_confidence") or "low")
confidence = "medium" if source_confidence == "high" else "low"
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && TEST_DATABASE_URL=postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu_test_fix .venv/bin/python -m pytest tests/test_load_pbf_stream_sources.py -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/load_pbf_stream_sources.py apps/api/tests/test_load_pbf_stream_sources.py
git commit -m "feat(etl): stage low-confidence stream sources"
```

---

### Task 7: Docs and Fixture Generation

**Files:**
- Modify: `apps/api/etl/README.md`
- Create: `apps/api/etl/fixtures/osm_stream_sources_connected.json`

**Interfaces:**
- Consumes: Task 5 CLI.
- Produces: generated fixtures and documented commands.

- [ ] **Step 1: Document the new command and metadata**

Add the command:

```bash
cd apps/api
uv run python -m etl.build_connected_stream_sources \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --database-url postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu \
  --out etl/fixtures/osm_stream_sources_connected.json
```

Document `source_method=connected_named_network`, confidence rules, staging behavior, and stale-row cleanup.

- [ ] **Step 2: Generate the fixtures**

Run the command above. Keep one combined fixture so the loader command stays unchanged. Target: at least one candidate per country and both `high` and `medium` present.

Expected: command exits 0 and writes a JSON file with a `candidates` list.

- [ ] **Step 3: Inspect counts**

```bash
cd apps/api && uv run python - <<'PY'
import json
from collections import Counter
data = json.load(open("etl/fixtures/osm_stream_sources_connected.json"))
print(len(data["candidates"]))
print(Counter(c["source_confidence"] for c in data["candidates"]))
PY
```

Expected: non-zero candidates, with `high` and `medium` counts printed.

- [ ] **Step 4: Commit**

```bash
git add apps/api/etl/README.md apps/api/etl/fixtures/osm_stream_sources_connected.json
git commit -m "docs: add connected stream source workflow"
```

---

### Task 8: Test DB Audit and Live Rollout

**Files:**
- Modify: `docs/superpowers/specs/2026-12-12-connected-stream-sources-design.md` only if the audit changes a rule.
- No product code.

**Interfaces:**
- Consumes: Task 6 loader and Task 7 fixtures.

- [ ] **Step 1: Load into the test DB**

```bash
cd apps/api
TEST_DATABASE_URL=postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu_test_fix \
DATABASE_URL=postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu_test_fix \
uv run python -m etl.load_pbf_stream_sources \
  --json etl/fixtures/osm_stream_sources_connected.json \
  --source-version connected-2026-12-12
```

Expected: loader exits 0. `staged_low_confidence` is non-zero or zero, `hidden_stale` is zero on a fresh test DB.

- [ ] **Step 2: Audit the test DB**

Run the same-name confluence audit with Python, because names need normalization and diacritics:

```python
import asyncio
import json
import math

import asyncpg

from etl.stream_network import normalize_name


async def main():
    conn = await asyncpg.connect(
        "postgresql://su_tu:su_tu_dev_password@nas.lan:15432/su_tu_test_fix"
    )
    streams = await conn.fetch(
        "SELECT id, name, ST_X(geom::geometry) lon, ST_Y(geom::geometry) lat "
        "FROM pois WHERE status='published' "
        "AND metadata->>'source_method'='connected_named_network'"
    )
    confluences = await conn.fetch(
        "SELECT id, name, ST_X(geom::geometry) lon, ST_Y(geom::geometry) lat, metadata "
        "FROM pois WHERE status='published' "
        "AND category_id=(SELECT id FROM categories WHERE slug='soutok')"
    )
    bad = []
    for stream in streams:
        name = normalize_name(stream["name"])
        for confluence in confluences:
            metadata = confluence["metadata"]
            metadata = json.loads(metadata) if isinstance(metadata, str) else metadata
            names = [normalize_name(value) for value in (metadata.get("names") or [])]
            if not any(name == value for value in names):
                continue
            distance = math.hypot(
                (stream["lon"] - confluence["lon"]) * 111_320
                * math.cos(math.radians(stream["lat"])),
                (stream["lat"] - confluence["lat"]) * 110_540,
            )
            if distance <= 100:
                bad.append((stream["id"], stream["name"], confluence["name"]))
    print("same-name confluence hits", len(bad))
    print(bad[:20])
    await conn.close()


asyncio.run(main())
```

Expected: `same-name confluence hits 0`.

Then check low-confidence leakage:

```sql
SELECT count(*) FROM pois
WHERE status='published'
  AND metadata->>'source_method'='connected_named_network'
  AND metadata->>'source_confidence'='low';
```

Expected: `0`.

- [ ] **Step 3: Spot-check named cases**

Check Nitra, Moštenica, Handlovka, Kyjovka, Vltava, and Revuca. Record whether each is published or hidden and why. Nitra must not create a second row next to `Prameň rieky Nitra`. Moštenica must not land at the Hlinky confluence.

- [ ] **Step 4: Run the full suite**

```bash
cd apps/api
TEST_DATABASE_URL=postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu_test_fix \
DATABASE_URL=postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu_test_fix \
REDIS_URL=redis://nas.lan:6379/15 \
.venv/bin/pytest -q
```

Expected: all tests pass.

- [ ] **Step 5: Live rollout**

Only after the test DB audit passes:

1. Refresh the backup of hidden legacy rows.
2. Run the loader against the live DB with `--source-version connected-2026-12-12`.
3. Delete `pois:list:*` keys in the live Redis.
4. Verify `/api/v1/health` returns 200.
5. Check Nitra, Moštenica, Handlovka, and a random sample through the API.
6. Record published, staged, and hidden counts.

- [ ] **Step 6: Commit any audit-driven changes**

```bash
git add docs/superpowers/specs/2026-12-12-connected-stream-sources-design.md
git commit -m "docs: record connected stream source audit"
```

---

## Self-Review Notes

- Spec coverage: graph, gaps, lakes, anchors, confidence, staging, stale cleanup, rollout, and tests each have a task.
- Type consistency: `StreamGraph`, `Anchor`, `UpstreamResult`, `ConfluenceAnchor`, and `SpringAnchor` are defined before use.
- No new dependency is introduced. `shapely` is already present.
- The loader keeps `source_id` stable and never deletes POIs.
- The plan intentionally excludes aliases, unnamed branches, and DEM. Those are marked deferred in the spec.
