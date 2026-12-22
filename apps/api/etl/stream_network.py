"""Connected named watercourse graph and upstream source walk.

The graph is a pure in-memory structure keyed by normalized primary name.
Each name group can hold several disconnected components; the caller selects
one component by anchor node. This module does no database work; lake bridges
use Shapely on the in-memory water polygon coordinates.
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import deque
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field

from shapely import STRtree
from shapely.geometry import LineString, Polygon

from etl.pbf_confluences import WaterPolygon

_M_PER_DEG_LAT = 110_540.0
_M_PER_DEG_LON = 111_320.0
_NON_WORD_RE = re.compile(r"[^a-z0-9]+")
_NEARBY_CELL_DEG = 0.05


@dataclass(frozen=True)
class NetworkWay:
    """One named river or stream way in the graph."""

    way_id: int
    name: str
    node_refs: tuple[int, ...]
    waterway: str = "stream"


@dataclass(frozen=True)
class GraphEdge:
    """One undirected edge inside a normalized name group."""

    other: int
    way_id: int
    distance_m: float
    gap_m: float = 0.0
    bridge: str = ""


@dataclass
class StreamGraph:
    """Named watercourse graph grouped by normalized primary name."""

    coords: dict[int, tuple[float, float]]
    adjacency: dict[str, dict[int, list[GraphEdge]]]
    endpoints: dict[str, list[int]]
    polygons: list[WaterPolygon]
    node_grids: dict[str, dict[tuple[int, int], list[int]]] = field(default_factory=dict)


@dataclass(frozen=True)
class UpstreamResult:
    """Farthest node reached by an upstream walk from an anchor."""

    node_id: int
    lon: float
    lat: float
    network_distance_m: float
    max_gap_m: float
    max_lake_bridge_m: float
    branch_count: int
    at_confluence: bool
    unvisited_nearby: bool = False


@dataclass(frozen=True)
class ConfluenceAnchor:
    """A confluence candidate that mentions the target stream name."""

    id: int
    name: str
    lon: float
    lat: float
    names: tuple[str, ...]


@dataclass(frozen=True)
class SpringAnchor:
    """A spring candidate that may mark the head of a stream."""

    id: int
    name: str
    lon: float
    lat: float


class SpringIndex:
    """Pre-indexed spring names for repeated matching along stream walks."""

    def __init__(self, springs: Sequence[SpringAnchor]) -> None:
        self._by_stem: dict[
            str, list[tuple[SpringAnchor, frozenset[str], frozenset[str]]]
        ] = {}
        for spring in springs:
            stems, types = _significant_stems(spring.name)
            signature = (spring, frozenset(stems), frozenset(types))
            for stem in set(stems):
                self._by_stem.setdefault(stem, []).append(signature)

    def matches(self, name: str) -> list[SpringAnchor]:
        """Return springs matching the same rules as ``_spring_matches``."""
        stream_stems, stream_types = _significant_stems(name)
        if not stream_stems:
            return []
        required = set(stream_stems)
        buckets = [self._by_stem.get(stem, ()) for stem in required]
        bucket = min(buckets, key=len)
        if not bucket:
            return []
        matches: list[SpringAnchor] = []
        for spring, spring_stems, spring_types in bucket:
            if stream_types and spring_types and not (stream_types & spring_types):
                continue
            if required.issubset(spring_stems):
                matches.append(spring)
        return matches


@dataclass(frozen=True)
class Anchor:
    """Chosen upstream anchor for one stream name group."""

    node_id: int
    kind: str
    confluence_id: int | None
    distance_m: float


@dataclass(frozen=True)
class TraversalMouth:
    """Leaf where the upstream walk starts, kept apart from anchor metadata."""

    node_id: int
    is_leaf: bool
    confluence_id: int | None
    distance_m: float
    kind: str


def normalize_name(name: str) -> str:
    """Lowercase, strip diacritics and collapse punctuation to single spaces."""
    value = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    return _NON_WORD_RE.sub(" ", value.lower()).strip()


def _distance_m(
    first: tuple[float, float],
    second: tuple[float, float],
) -> float:
    """Return the flat approximation used by the loader, in meters."""
    lon1, lat1 = first
    lon2, lat2 = second
    dx = (lon2 - lon1) * _M_PER_DEG_LON * math.cos(math.radians((lat1 + lat2) / 2))
    dy = (lat2 - lat1) * _M_PER_DEG_LAT
    return math.hypot(dx, dy)


def _degree(edges: Sequence[GraphEdge]) -> int:
    """Return the number of distinct neighbors, ignoring parallel edges."""
    return len({edge.other for edge in edges})


def _find_root(roots: dict[int, int], node: int) -> int:
    """Return the component root of ``node`` with path compression."""
    root = node
    while roots[root] != root:
        root = roots[root]
    while roots[node] != root:
        parent = roots[node]
        roots[node] = root
        node = parent
    return root


def _merge(roots: dict[int, int], first: int, second: int) -> bool:
    """Merge two components and report whether they were separate."""
    first_root = _find_root(roots, first)
    second_root = _find_root(roots, second)
    if first_root == second_root:
        return False
    roots[second_root] = first_root
    return True


def _component_roots(nodes: dict[int, list[GraphEdge]]) -> dict[int, int]:
    """Return union-find roots seeded from every existing edge in a group."""
    roots = {node_id: node_id for node_id in nodes}
    for node_id, edges in nodes.items():
        for edge in edges:
            _merge(roots, node_id, edge.other)
    return roots


def _add_bridge_edge(
    graph: StreamGraph,
    key: str,
    first: int,
    second: int,
    distance_m: float,
    bridge: str,
) -> None:
    """Add one synthetic undirected bridge edge to a name group.

    The bridge is not part of any OSM way, so its ``way_id`` is zero.
    """
    nodes = graph.adjacency[key]
    nodes[first].append(GraphEdge(second, 0, distance_m, distance_m, bridge))
    nodes[second].append(GraphEdge(first, 0, distance_m, distance_m, bridge))


def _bridge_endpoints(graph: StreamGraph, key: str) -> list[int]:
    """Return endpoints of a name group that have coordinates."""
    return [node_id for node_id in graph.endpoints.get(key, ()) if node_id in graph.coords]


def _water_shapes(graph: StreamGraph) -> list[Polygon]:
    """Return valid polygons built from known water area node coordinates."""
    shapes: list[Polygon] = []
    for water in graph.polygons:
        ring = [graph.coords[node] for node in water.node_refs if node in graph.coords]
        if len(ring) < 3:
            continue
        shape = Polygon(ring)
        if shape.is_empty or not shape.is_valid:
            continue
        shapes.append(shape)
    return shapes


def build_stream_graph(
    ways: Sequence[NetworkWay],
    coords: Mapping[int, tuple[float, float]],
    polygons: Sequence[WaterPolygon] = (),
) -> StreamGraph:
    """Build one undirected graph per normalized primary name.

    Segments whose endpoints lack coordinates are skipped. Nodes that only
    appear in way refs are still registered so callers can anchor on them.
    """
    adjacency: dict[str, dict[int, list[GraphEdge]]] = {}
    for way in ways:
        key = normalize_name(way.name)
        if not key:
            continue
        nodes = adjacency.setdefault(key, {})
        refs = way.node_refs
        for node_id in refs:
            nodes.setdefault(node_id, [])
        for first, second in zip(refs, refs[1:], strict=False):
            if first == second:
                continue
            first_coord = coords.get(first)
            second_coord = coords.get(second)
            if first_coord is None or second_coord is None:
                continue
            distance = _distance_m(first_coord, second_coord)
            nodes[first].append(GraphEdge(second, way.way_id, distance))
            nodes[second].append(GraphEdge(first, way.way_id, distance))

    endpoints = {
        key: sorted(node_id for node_id, edges in nodes.items() if _degree(edges) <= 1)
        for key, nodes in adjacency.items()
    }
    return StreamGraph(
        coords=dict(coords),
        adjacency=adjacency,
        endpoints=endpoints,
        polygons=list(polygons),
    )


def add_gap_bridges(graph: StreamGraph, max_gap_m: float = 30.0) -> None:
    """Join same-name endpoints that sit within ``max_gap_m`` of each other.

    Candidates are tried shortest first, so a long bridge never blocks a
    shorter one. Endpoints without coordinates are skipped.
    """
    for key, nodes in graph.adjacency.items():
        endpoints = _bridge_endpoints(graph, key)
        candidates: list[tuple[float, int, int]] = []
        for index, first in enumerate(endpoints):
            first_coord = graph.coords[first]
            for second in endpoints[index + 1 :]:
                distance = _distance_m(first_coord, graph.coords[second])
                if distance <= max_gap_m:
                    candidates.append((distance, first, second))
        roots = _component_roots(nodes)
        for distance, first, second in sorted(candidates):
            if _merge(roots, first, second):
                _add_bridge_edge(graph, key, first, second, distance, "gap")


def add_lake_bridges(graph: StreamGraph, max_bridge_m: float = 2000.0) -> None:
    """Join same-name endpoints across a water polygon within ``max_bridge_m``.

    Polygons are built from the water area node coordinates already present in
    ``graph.coords``. A bridge needs a water polygon on the straight line
    between the two endpoints, so unrelated branches stay unconnected.
    """
    shapes = _water_shapes(graph)
    if not shapes:
        return
    index = STRtree(shapes)
    for key, nodes in graph.adjacency.items():
        endpoints = _bridge_endpoints(graph, key)
        candidates: list[tuple[float, int, int]] = []
        for position, first in enumerate(endpoints):
            first_coord = graph.coords[first]
            for second in endpoints[position + 1 :]:
                second_coord = graph.coords[second]
                distance = _distance_m(first_coord, second_coord)
                if distance > max_bridge_m:
                    continue
                line = LineString([first_coord, second_coord])
                if len(index.query(line, predicate="intersects")) > 0:
                    candidates.append((distance, first, second))
        roots = _component_roots(nodes)
        for distance, first, second in sorted(candidates):
            if _merge(roots, first, second):
                _add_bridge_edge(graph, key, first, second, distance, "lake")


def walk_unnamed_continuation(
    graph: StreamGraph,
    start_node: int,
) -> UpstreamResult | None:
    """Walk unnamed waterway ways upstream from a named endpoint.

    The unnamed graph is built once by the caller and keyed as ``unnamed``, so
    the walk cannot enter a named watercourse with a different name. Returns
    ``None`` when the start node has no unnamed continuation.
    """
    group = graph.adjacency.get("unnamed")
    if not group or start_node not in group or start_node not in graph.coords:
        return None
    return walk_upstream(graph, "unnamed", start_node, check_unvisited=False)


def walk_upstream(
    graph: StreamGraph,
    name: str,
    anchor_node: int,
    *,
    check_unvisited: bool = True,
) -> UpstreamResult:
    """Walk the named graph undirected from the anchor and keep the farthest node.

    Distance is accumulated along the traversed path. Gap and lake maxima are
    carried per path, so the result describes the path to the chosen endpoint.
    ``check_unvisited`` is disabled for the global unnamed graph, where
    unrelated unnamed components are not a name-group break.
    """
    key = normalize_name(name)
    group = graph.adjacency.get(key)
    if group is None or anchor_node not in group:
        raise ValueError(f"anchor node {anchor_node} not in stream group {key!r}")
    if anchor_node not in graph.coords:
        raise ValueError(f"anchor node {anchor_node} has no coordinates")

    farthest_node = anchor_node
    farthest_distance = 0.0
    farthest_gap = 0.0
    farthest_lake = 0.0
    distances = {anchor_node: 0.0}
    gaps = {anchor_node: 0.0}
    lakes = {anchor_node: 0.0}
    visited = {anchor_node}
    queue = deque([anchor_node])

    while queue:
        node = queue.popleft()
        for edge in group[node]:
            other = edge.other
            if other in visited:
                continue
            visited.add(other)
            distances[other] = distances[node] + edge.distance_m
            gaps[other] = max(gaps[node], edge.gap_m if edge.bridge == "gap" else 0.0)
            lakes[other] = max(lakes[node], edge.gap_m if edge.bridge == "lake" else 0.0)
            queue.append(other)
            if distances[other] > farthest_distance:
                farthest_node = other
                farthest_distance = distances[other]
                farthest_gap = gaps[other]
                farthest_lake = lakes[other]

    branch_count = sum(1 for node in visited if _degree(group[node]) > 2)
    lon, lat = graph.coords[farthest_node]
    unvisited_nearby = False
    if check_unvisited and farthest_gap == 0.0 and farthest_lake == 0.0:
        grid = graph.node_grids.get(key)
        if grid is None:
            grid = {}
            for node_id in group:
                coord = graph.coords.get(node_id)
                if coord is None:
                    continue
                cell = (
                    math.floor(coord[0] / _NEARBY_CELL_DEG),
                    math.floor(coord[1] / _NEARBY_CELL_DEG),
                )
                grid.setdefault(cell, []).append(node_id)
            graph.node_grids[key] = grid
        center = (
            math.floor(lon / _NEARBY_CELL_DEG),
            math.floor(lat / _NEARBY_CELL_DEG),
        )
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for node_id in grid.get((center[0] + dx, center[1] + dy), ()):
                    if node_id in visited:
                        continue
                    if _distance_m((lon, lat), graph.coords[node_id]) <= 2000.0:
                        unvisited_nearby = True
                        break
                if unvisited_nearby:
                    break
            if unvisited_nearby:
                break
    return UpstreamResult(
        node_id=farthest_node,
        lon=lon,
        lat=lat,
        network_distance_m=farthest_distance,
        max_gap_m=farthest_gap,
        max_lake_bridge_m=farthest_lake,
        branch_count=branch_count,
        at_confluence=_degree(group[farthest_node]) > 2,
        unvisited_nearby=unvisited_nearby,
    )


def nearest_node(
    graph: StreamGraph,
    name: str,
    lon: float,
    lat: float,
    max_m: float = 100.0,
) -> int | None:
    """Return the nearest node in the name group within ``max_m`` meters."""
    group = graph.adjacency.get(normalize_name(name), {})
    best_node: int | None = None
    best_distance = max_m
    for node_id in group:
        coord = graph.coords.get(node_id)
        if coord is None:
            continue
        distance = _distance_m((lon, lat), coord)
        if best_node is None:
            if distance <= best_distance:
                best_node = node_id
                best_distance = distance
        elif distance < best_distance or (distance == best_distance and node_id < best_node):
            best_node = node_id
            best_distance = distance
    return best_node


def _mentions_name(names: Sequence[str], key: str) -> bool:
    """Return whether any normalized confluence name equals ``key``."""
    return any(normalize_name(item) == key for item in names)


def _different_watercourse(names: Sequence[str], key: str) -> bool:
    """Return whether a confluence names ``key`` plus another watercourse."""
    normalized = {normalize_name(item) for item in names}
    normalized.discard("")
    return key in normalized and bool(normalized - {key})


def component_nodes(graph: StreamGraph, name: str, anchor_node: int) -> set[int]:
    """Return every node reachable from ``anchor_node`` in the name group."""
    group = graph.adjacency.get(normalize_name(name))
    if group is None or anchor_node not in group:
        return set()
    seen = {anchor_node}
    queue = deque([anchor_node])
    while queue:
        node = queue.popleft()
        for edge in group[node]:
            if edge.other not in seen:
                seen.add(edge.other)
                queue.append(edge.other)
    return seen


def connected_components(graph: StreamGraph, name: str) -> list[set[int]]:
    """Return disconnected node sets for one name group, ordered by lowest node id."""
    group = graph.adjacency.get(normalize_name(name))
    if group is None:
        return []
    seen: set[int] = set()
    components: list[set[int]] = []
    for start in sorted(group):
        if start in seen:
            continue
        component = {start}
        seen.add(start)
        queue = deque([start])
        while queue:
            node = queue.popleft()
            for edge in group[node]:
                if edge.other not in seen:
                    seen.add(edge.other)
                    component.add(edge.other)
                    queue.append(edge.other)
        components.append(component)
    return components


def _confluence_leaf(
    graph: StreamGraph,
    name: str,
    component: set[int],
    confluences: Sequence[ConfluenceAnchor],
    max_confluence_m: float,
) -> tuple[int, ConfluenceAnchor, float] | None:
    """Return the leaf nearest a qualifying published confluence within range."""
    key = normalize_name(name)
    group = graph.adjacency.get(key)
    if not key or group is None or not component:
        return None
    leaves = sorted(
        node_id
        for node_id in component
        if node_id in graph.coords and _degree(group[node_id]) <= 1
    )
    qualifying = [
        confluence for confluence in confluences if _different_watercourse(confluence.names, key)
    ]
    if not leaves or not qualifying:
        return None
    best: tuple[float, int, int] | None = None
    best_confluence: ConfluenceAnchor | None = None
    for leaf in leaves:
        leaf_coord = graph.coords[leaf]
        for confluence in qualifying:
            distance = _distance_m(leaf_coord, (confluence.lon, confluence.lat))
            if distance > max_confluence_m:
                continue
            candidate = (distance, confluence.id, leaf)
            if best is None or candidate < best:
                best = candidate
                best_confluence = confluence
    if best is None or best_confluence is None:
        return None
    return best[2], best_confluence, best[0]


def choose_component_mouth(
    graph: StreamGraph,
    name: str,
    component: set[int],
    confluences: Sequence[ConfluenceAnchor],
    max_confluence_m: float = 500.0,
) -> TraversalMouth | None:
    """Choose the leaf of one component nearest a qualifying confluence."""
    selected = _confluence_leaf(
        graph, name, component, confluences, max_confluence_m
    )
    if selected is None:
        return None
    leaf, confluence, distance = selected
    return TraversalMouth(
        node_id=leaf,
        is_leaf=True,
        confluence_id=confluence.id,
        distance_m=distance,
        kind="confluence",
    )


def choose_anchor(
    graph: StreamGraph,
    name: str,
    mouth_lon: float,
    mouth_lat: float,
    confluences: Sequence[ConfluenceAnchor],
    max_m: float = 100.0,
) -> Anchor | None:
    """Choose the graph anchor nearest the mouth among matching confluences.

    A confluence matches when one of its normalized names equals the normalized
    stream name. Without a matching confluence, fall back to the graph node
    nearest the mouth with kind ``relation_mouth``.
    """
    key = normalize_name(name)
    if not key:
        return None

    best: Anchor | None = None
    best_mouth = math.inf
    for confluence in confluences:
        if not _mentions_name(confluence.names, key):
            continue
        node_id = nearest_node(graph, name, confluence.lon, confluence.lat, max_m)
        if node_id is None:
            continue
        mouth_distance = _distance_m((mouth_lon, mouth_lat), graph.coords[node_id])
        if best is None:
            best = Anchor(node_id, "confluence", confluence.id, mouth_distance)
            best_mouth = mouth_distance
        elif mouth_distance < best_mouth or (
            mouth_distance == best_mouth and node_id < best.node_id
        ):
            best = Anchor(node_id, "confluence", confluence.id, mouth_distance)
            best_mouth = mouth_distance
    if best is not None:
        return best

    node_id = nearest_node(graph, name, mouth_lon, mouth_lat, max_m)
    if node_id is None:
        return None
    distance = _distance_m((mouth_lon, mouth_lat), graph.coords[node_id])
    return Anchor(node_id, "relation_mouth", None, distance)


def choose_traversal_mouth(
    graph: StreamGraph,
    name: str,
    mouth_lon: float,
    mouth_lat: float,
    confluences: Sequence[ConfluenceAnchor],
    max_m: float = 100.0,
    max_confluence_m: float = 500.0,
) -> TraversalMouth | None:
    """Choose the leaf where the upstream walk starts.

    OSM way direction is arbitrary, so every leaf of the relation mouth
    component is considered. The leaf nearest a published confluence with a
    different watercourse wins when it is within ``max_confluence_m``, so the
    walk starts at the mouth and cannot run further downstream. Without such a
    leaf the relation mouth node is kept; the caller marks the result low when
    it is not a leaf.
    """
    key = normalize_name(name)
    group = graph.adjacency.get(key)
    if not key or group is None:
        return None
    mouth_node = nearest_node(graph, name, mouth_lon, mouth_lat, max_m)
    if mouth_node is None:
        return None
    component = component_nodes(graph, name, mouth_node)
    selected = _confluence_leaf(
        graph, name, component, confluences, max_confluence_m
    )
    if selected is not None:
        leaf, confluence, distance = selected
        return TraversalMouth(
            node_id=leaf,
            is_leaf=True,
            confluence_id=confluence.id,
            distance_m=distance,
            kind="confluence",
        )
    group = graph.adjacency[key]
    is_leaf = _degree(group[mouth_node]) <= 1
    return TraversalMouth(
        node_id=mouth_node,
        is_leaf=is_leaf,
        confluence_id=None,
        distance_m=_distance_m((mouth_lon, mouth_lat), graph.coords[mouth_node]),
        kind="relation_mouth",
    )


_STEM_SUFFIXES = (
    "eho",
    "emu",
    "ymi",
    "imi",
    "ych",
    "ich",
    "ou",
    "ov",
    "om",
    "em",
    "ym",
    "im",
    "ej",
    "ho",
    "ia",
    "ie",
    "iu",
    "a",
    "o",
    "e",
    "u",
    "y",
    "i",
)
_SPRING_WORDS = frozenset(
    {"pramen", "studanka", "studnicka", "studna", "zdroj", "vyver", "zriedlo"}
)
_STREAM_TYPE_WORDS = frozenset(
    {
        "potok",
        "potucek",
        "potocek",
        "potocik",
        "jarok",
        "rieka",
        "reka",
        "ricka",
        "riecka",
        "bystrina",
        "strouha",
        "tok",
    }
)
_GENERIC_WORDS = _SPRING_WORDS | _STREAM_TYPE_WORDS


def _stem(token: str) -> str:
    """Strip a common Czech or Slovak case ending from one token."""
    for suffix in _STEM_SUFFIXES:
        if token.endswith(suffix) and len(token) - len(suffix) >= 3:
            return token[: -len(suffix)]
    return token


_GENERIC_STEMS = frozenset(_stem(word) for word in _GENERIC_WORDS)
_TYPE_STEMS = frozenset(_stem(word) for word in _STREAM_TYPE_WORDS)


def _significant_stems(name: str) -> tuple[list[str], set[str]]:
    """Return name stems without generic words and the stream type stems."""
    stems: list[str] = []
    types: set[str] = set()
    for token in normalize_name(name).split():
        stem = _stem(token)
        if stem in _TYPE_STEMS:
            types.add(stem)
            continue
        if stem in _GENERIC_STEMS:
            continue
        stems.append(stem)
    return stems, types


def _spring_matches(spring_name: str, stream_name: str) -> bool:
    """Return whether a spring name carries every significant stream stem.

    Generic spring and stream words are ignored, but a stream and spring that
    both name a stream type must share at least one type stem.
    """
    stream_stems, stream_types = _significant_stems(stream_name)
    if not stream_stems:
        return False
    spring_stems, spring_types = _significant_stems(spring_name)
    if stream_types and spring_types and not stream_types & spring_types:
        return False
    return set(stream_stems).issubset(spring_stems)


def snap_to_spring(
    graph: StreamGraph,
    result: UpstreamResult,
    name: str,
    springs: Sequence[SpringAnchor] | SpringIndex,
    max_m: float = 200.0,
) -> SpringAnchor | None:
    """Return the nearest matching spring within ``max_m`` of the result point."""
    key = normalize_name(name)
    if not key:
        return None
    point = (result.lon, result.lat)
    if isinstance(springs, SpringIndex):
        candidates: Sequence[SpringAnchor] = springs.matches(name)
    else:
        candidates = [spring for spring in springs if _spring_matches(spring.name, name)]
    best: SpringAnchor | None = None
    best_distance = max_m
    for spring in candidates:
        distance = _distance_m(point, (spring.lon, spring.lat))
        if distance > max_m:
            continue
        if best is None:
            best = spring
            best_distance = distance
        elif distance < best_distance or (distance == best_distance and spring.id < best.id):
            best = spring
            best_distance = distance
    return best


def classify_confidence(
    anchor: Anchor,
    result: UpstreamResult,
    spring: SpringAnchor | None,
    confluences: Sequence[ConfluenceAnchor],
    name: str,
) -> str:
    """Classify source confidence with the spec rule order, first match wins."""
    key = normalize_name(name)
    point = (result.lon, result.lat)
    same_name = [item for item in confluences if _mentions_name(item.names, key)]
    nearest_same = min(
        (_distance_m(point, (item.lon, item.lat)) for item in same_name),
        default=None,
    )

    if spring is None and nearest_same is not None and nearest_same <= 100.0:
        return "low"
    if result.unvisited_nearby:
        return "low"
    if result.at_confluence:
        return "low"
    if anchor.kind == "relation_mouth" and spring is None:
        return "medium"
    if result.max_gap_m > 0 or result.max_lake_bridge_m > 0 or result.branch_count > 0:
        return "medium"
    if nearest_same is not None and nearest_same <= 1000.0:
        return "medium"
    # Both remaining rules end in high confidence.
    return "high"
