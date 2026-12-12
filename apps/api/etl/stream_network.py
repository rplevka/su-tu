"""Connected named watercourse graph and upstream source walk.

The graph is a pure in-memory structure keyed by normalized primary name.
Each name group can hold several disconnected components; the caller selects
one component by anchor node. This module does no database or geometry work.
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import deque
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from etl.pbf_confluences import WaterPolygon

_M_PER_DEG_LAT = 110_540.0
_M_PER_DEG_LON = 111_320.0
_NON_WORD_RE = re.compile(r"[^a-z0-9]+")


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


def walk_upstream(graph: StreamGraph, name: str, anchor_node: int) -> UpstreamResult:
    """Walk the named graph undirected from the anchor and keep the farthest node.

    Distance is accumulated along the traversed path. Gap and lake maxima are
    carried per path, so the result describes the path to the chosen endpoint.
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
            gaps[other] = max(gaps[node], edge.gap_m)
            lakes[other] = max(lakes[node], edge.gap_m if edge.bridge == "lake" else 0.0)
            queue.append(other)
            if distances[other] > farthest_distance:
                farthest_node = other
                farthest_distance = distances[other]
                farthest_gap = gaps[other]
                farthest_lake = lakes[other]

    branch_count = sum(1 for node in visited if _degree(group[node]) > 2)
    lon, lat = graph.coords[farthest_node]
    return UpstreamResult(
        node_id=farthest_node,
        lon=lon,
        lat=lat,
        network_distance_m=farthest_distance,
        max_gap_m=farthest_gap,
        max_lake_bridge_m=farthest_lake,
        branch_count=branch_count,
        at_confluence=_degree(group[farthest_node]) > 2,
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
