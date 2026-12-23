"""Build connected named watercourse source candidates.

The builder joins every named river and stream way into one in-memory graph per
normalized primary name, anchors each relation at a published confluence or its
relation mouth, walks upstream, and scores the result. The CLI reads the CZ and
SK PBF files plus published confluences and springs, then writes one JSON
fixture for the loader.

No database writes happen here. The output keeps
``source_id=osm:relation:<relation_id>`` stable through ``relation_id``.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import sys
from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from etl.pbf_confluences import (
    WaterPolygon,
    read_bank_inputs,
    read_node_coords,
    read_waterway_ways,
    read_way_refs,
)
from etl.pbf_stream_sources import WaterwayRelation, read_waterway_relations, select_mouth_node
from etl.stream_network import (
    Anchor,
    ConfluenceAnchor,
    NetworkWay,
    SpringAnchor,
    SpringIndex,
    StreamGraph,
    UpstreamResult,
    add_gap_bridges,
    add_lake_bridges,
    build_stream_graph,
    choose_component_mouth,
    choose_traversal_mouth,
    classify_confidence,
    connected_components,
    normalize_name,
    snap_to_spring,
    walk_unnamed_continuation,
    walk_upstream,
)

_MOUTH_ROLES = ("main_stream", "")
_ANCHOR_GRID_DEG = 0.05
_ANCHOR_GRID_MIN_CELL_M = 0.05 * 111_320 * math.cos(math.radians(51.1))


class _AnchorGrid:
    """Small exact nearest-neighbor grid over published confluence points."""

    def __init__(self, points: Sequence[tuple[float, float]]) -> None:
        self.points = list(points)
        self.cells: dict[tuple[int, int], list[int]] = defaultdict(list)
        for index, (lon, lat) in enumerate(self.points):
            key = (
                math.floor(lon / _ANCHOR_GRID_DEG),
                math.floor(lat / _ANCHOR_GRID_DEG),
            )
            self.cells[key].append(index)

    @staticmethod
    def _distance(first: tuple[float, float], second: tuple[float, float]) -> float:
        return math.hypot(
            (first[0] - second[0]) * 111_320 * math.cos(math.radians(first[1])),
            (first[1] - second[1]) * 110_540,
        )

    def nearest_distance(self, point: tuple[float, float]) -> float:
        """Return the exact minimum flat distance to any grid point."""
        center = (
            math.floor(point[0] / _ANCHOR_GRID_DEG),
            math.floor(point[1] / _ANCHOR_GRID_DEG),
        )
        best = math.inf
        radius = 0
        while True:
            for dx in range(-radius, radius + 1):
                for dy in range(-radius, radius + 1):
                    if radius > 0 and abs(dx) != radius and abs(dy) != radius:
                        continue
                    for index in self.cells.get(
                        (center[0] + dx, center[1] + dy), ()
                    ):
                        best = min(best, self._distance(point, self.points[index]))
            if radius >= 1 and best <= radius * _ANCHOR_GRID_MIN_CELL_M:
                return best
            radius += 1
            if radius > 10_000:
                return min(self._distance(point, item) for item in self.points)


def ways_by_name_index(ways: Sequence[NetworkWay]) -> dict[str, list[NetworkWay]]:
    """Index named ways by normalized primary name, keeping input order."""
    index: dict[str, list[NetworkWay]] = {}
    for way in ways:
        index.setdefault(normalize_name(way.name), []).append(way)
    return index


def endpoint_way(
    index: Mapping[str, Sequence[NetworkWay]],
    name: str,
    node_id: int,
) -> NetworkWay | None:
    """Return the named way that carries ``node_id``, with a name-group fallback."""
    group = index.get(normalize_name(name), ())
    if not group:
        return None
    for way in group:
        if node_id in way.node_refs:
            return way
    return group[0]


def _candidate(
    relation: WaterwayRelation,
    index: Mapping[str, Sequence[NetworkWay]],
    unnamed_graph: StreamGraph,
    anchor: Anchor,
    confidence: str,
    result: UpstreamResult,
    source_version: str,
    *,
    unnamed_continuation: bool = False,
) -> dict[str, Any]:
    """Map one resolved relation to the fixture candidate shape."""
    group = index.get(normalize_name(relation.name), ())
    way = next((item for item in group if result.node_id in item.node_refs), None)
    if way is None:
        edges = unnamed_graph.adjacency.get("unnamed", {}).get(result.node_id)
        way_id = edges[0].way_id if edges else 0
    else:
        way_id = way.way_id
    roles = dict(zip(relation.member_way_ids, relation.member_roles, strict=False))
    return {
        "source_id": f"osm:relation:{relation.relation_id}",
        "relation_id": relation.relation_id,
        "name": relation.name,
        "waterway": relation.waterway,
        "way_id": way_id,
        "member_role": roles.get(way_id, ""),
        "node_id": result.node_id,
        "lon": result.lon,
        "lat": result.lat,
        "tags": dict(sorted(relation.tags.items())),
        "source_version": source_version,
        "source_confidence": confidence,
        "anchor_confluence_id": anchor.confluence_id,
        "gap_snapped_m": result.max_gap_m,
        "lake_bridge_m": result.max_lake_bridge_m,
        "branch_count": result.branch_count,
        "unnamed_continuation": unnamed_continuation,
        "unnamed_length_m": result.network_distance_m if unnamed_continuation else 0.0,
    }


def _way_candidate(
    component_way: NetworkWay,
    index: Mapping[str, Sequence[NetworkWay]],
    unnamed_graph: StreamGraph,
    anchor: Anchor,
    confidence: str,
    result: UpstreamResult,
    source_version: str,
    *,
    unnamed_continuation: bool = False,
) -> dict[str, Any]:
    """Map one relationless component to the fixture candidate shape."""
    key = normalize_name(component_way.name)
    group = index.get(key, ())
    way = next((item for item in group if result.node_id in item.node_refs), None)
    if way is None:
        edges = unnamed_graph.adjacency.get("unnamed", {}).get(result.node_id)
        way_id = edges[0].way_id if edges else 0
    else:
        way_id = way.way_id
    tags = {"name": component_way.name, "waterway": component_way.waterway}
    return {
        "source_id": f"osm:way:{component_way.way_id}",
        "relation_id": None,
        "component_way_id": component_way.way_id,
        "name": component_way.name,
        "waterway": component_way.waterway,
        "way_id": way_id,
        "member_role": "",
        "node_id": result.node_id,
        "lon": result.lon,
        "lat": result.lat,
        "tags": dict(sorted(tags.items())),
        "source_version": source_version,
        "source_confidence": confidence,
        "anchor_confluence_id": anchor.confluence_id,
        "gap_snapped_m": result.max_gap_m,
        "lake_bridge_m": result.max_lake_bridge_m,
        "branch_count": result.branch_count,
        "unnamed_continuation": unnamed_continuation,
        "unnamed_length_m": result.network_distance_m if unnamed_continuation else 0.0,
    }


def build_candidates(
    relations: Sequence[WaterwayRelation],
    ways: Sequence[NetworkWay],
    coords: Mapping[int, tuple[float, float]],
    polygons: Sequence[WaterPolygon],
    confluences: Sequence[ConfluenceAnchor],
    springs: Sequence[SpringAnchor],
    refs_by_way: Mapping[int, tuple[int, ...]],
    source_version: str,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Resolve one upstream candidate per relation and relationless component.

    A relation without a mouth leaf or without a graph anchor is counted in
    ``skipped_no_anchor``. A relation whose endpoint snaps to a published
    spring is counted in ``skipped_spring_endpoint`` because the spring stays
    the visible pin.

    Every connected named-way component not anchored by a relation gets one
    candidate keyed by its lowest member way id when a published confluence
    anchors a leaf. Without such a confluence it is counted in
    ``skipped_way_no_anchor``; a matching spring endpoint is counted in
    ``skipped_way_spring_endpoint``.
    """
    named_ways = [way for way in ways if normalize_name(way.name)]
    unnamed_ways = [way for way in ways if not normalize_name(way.name)]
    named_way_ids = {way.way_id for way in named_ways}
    relation_names = {normalize_name(relation.name) for relation in relations}
    relation_names.discard("")
    known_named_way_ids = {
        way.way_id for way in named_ways if normalize_name(way.name) in relation_names
    }
    extra_ways: list[NetworkWay] = []
    extra_component_keys: set[tuple[str, int]] = set()
    for relation in relations:
        relation_key = normalize_name(relation.name)
        for way_id, role in zip(relation.member_way_ids, relation.member_roles, strict=False):
            if role not in _MOUTH_ROLES or way_id in known_named_way_ids:
                continue
            refs = refs_by_way.get(way_id)
            if not refs:
                continue
            extra_ways.append(NetworkWay(way_id, relation.name, refs))
            extra_component_keys.add((relation_key, way_id))
            known_named_way_ids.add(way_id)
    all_ways = [*named_ways, *extra_ways]
    graph = build_stream_graph(all_ways, coords, polygons)
    add_gap_bridges(graph)
    add_lake_bridges(graph)
    unnamed_graph = build_stream_graph(
        [
            NetworkWay(way.way_id, "unnamed", way.node_refs, way.waterway)
            for way in unnamed_ways
            if way.way_id not in known_named_way_ids
        ],
        coords,
    )

    index = ways_by_name_index(all_ways)
    confluence_points = [(item.lon, item.lat) for item in confluences]
    anchor_grid = _AnchorGrid(confluence_points) if confluence_points else None
    anchor_score = anchor_grid.nearest_distance if anchor_grid is not None else None
    spring_index = SpringIndex(springs)
    confluences_by_key: dict[str, list[ConfluenceAnchor]] = {}
    for confluence in confluences:
        seen_keys: set[str] = set()
        for name in confluence.names:
            name_key = normalize_name(name)
            if not name_key or name_key in seen_keys:
                continue
            seen_keys.add(name_key)
            confluences_by_key.setdefault(name_key, []).append(confluence)
    candidates: list[dict[str, Any]] = []
    stats = {
        "relations": len(relations),
        "relation_candidates": 0,
        "way_components": 0,
        "way_candidates": 0,
        "candidates": 0,
        "skipped_no_anchor": 0,
        "skipped_way_no_anchor": 0,
        "skipped_way_alias": 0,
        "skipped_spring_endpoint": 0,
        "skipped_way_spring_endpoint": 0,
    }
    anchored_nodes: dict[str, list[int]] = defaultdict(list)
    for relation in relations:
        relation_key = normalize_name(relation.name)
        if not relation_key or not relation.member_way_ids:
            stats["skipped_no_anchor"] += 1
            continue
        mouth = select_mouth_node(
            relation,
            refs_by_way,
            coords,
            confluence_points,
            anchor_score=anchor_score,
        )
        if mouth is None:
            stats["skipped_no_anchor"] += 1
            continue
        mouth_lon, mouth_lat = coords[mouth]
        relation_confluences = confluences_by_key.get(relation_key, ())
        traversal = choose_traversal_mouth(
            graph, relation.name, mouth_lon, mouth_lat, relation_confluences
        )
        if traversal is None:
            stats["skipped_no_anchor"] += 1
            continue
        anchored_nodes[relation_key].append(traversal.node_id)
        anchor = Anchor(
            traversal.node_id,
            traversal.kind,
            traversal.confluence_id,
            traversal.distance_m,
        )
        result = walk_upstream(graph, relation.name, traversal.node_id)
        unnamed = walk_unnamed_continuation(unnamed_graph, result.node_id)
        used_unnamed = unnamed is not None and unnamed.network_distance_m > 0.0
        if unnamed is not None and used_unnamed:
            result = unnamed
        if snap_to_spring(graph, result, relation.name, spring_index) is not None:
            stats["skipped_spring_endpoint"] += 1
            continue
        confidence = classify_confidence(
            anchor, result, None, relation_confluences, relation.name
        )
        if not traversal.is_leaf:
            confidence = "low"
        if used_unnamed and confidence == "high":
            confidence = "medium"
        if used_unnamed and result.branch_count > 0:
            confidence = "low"
        candidates.append(
            _candidate(
                relation,
                index,
                unnamed_graph,
                anchor,
                confidence,
                result,
                source_version,
                unnamed_continuation=used_unnamed,
            )
        )
        stats["relation_candidates"] += 1

    ways_by_key_and_id: dict[tuple[str, int], NetworkWay] = {}
    for way in all_ways:
        ways_by_key_and_id.setdefault((normalize_name(way.name), way.way_id), way)
    for key in sorted(graph.adjacency):
        components = connected_components(graph, key)
        if not components:
            continue
        key_confluences = confluences_by_key.get(key, ())
        node_components = {
            node: component_index
            for component_index, component in enumerate(components)
            for node in component
        }
        covered = {
            node_components[node]
            for node in anchored_nodes.get(key, ())
            if node in node_components
        }
        for component_index, component in enumerate(components):
            if component_index in covered:
                continue
            stats["way_components"] += 1
            way_ids = sorted(
                {
                    edge.way_id
                    for node in component
                    for edge in graph.adjacency[key][node]
                    if edge.way_id
                    and (key, edge.way_id) in ways_by_key_and_id
                }
            )
            if not way_ids:
                stats["skipped_way_no_anchor"] += 1
                continue
            component_way = ways_by_key_and_id[(key, way_ids[0])]
            if (
                component_way.way_id in named_way_ids
                and (key, component_way.way_id) in extra_component_keys
            ):
                stats["skipped_way_alias"] += 1
                continue
            traversal = choose_component_mouth(graph, key, component, key_confluences)
            if traversal is None:
                stats["skipped_way_no_anchor"] += 1
                continue
            anchor = Anchor(
                traversal.node_id,
                traversal.kind,
                traversal.confluence_id,
                traversal.distance_m,
            )
            result = walk_upstream(graph, key, traversal.node_id)
            unnamed = walk_unnamed_continuation(unnamed_graph, result.node_id)
            used_unnamed = unnamed is not None and unnamed.network_distance_m > 0.0
            if unnamed is not None and used_unnamed:
                result = unnamed
            if snap_to_spring(graph, result, key, spring_index) is not None:
                stats["skipped_way_spring_endpoint"] += 1
                continue
            confidence = classify_confidence(anchor, result, None, key_confluences, key)
            if not traversal.is_leaf:
                confidence = "low"
            if used_unnamed and confidence == "high":
                confidence = "medium"
            if used_unnamed and result.branch_count > 0:
                confidence = "low"
            candidates.append(
                _way_candidate(
                    component_way,
                    index,
                    unnamed_graph,
                    anchor,
                    confidence,
                    result,
                    source_version,
                    unnamed_continuation=used_unnamed,
                )
            )
            stats["way_candidates"] += 1
    stats["candidates"] = len(candidates)
    return candidates, stats


def _anchor_names(metadata: object, fallback: str) -> tuple[str, ...]:
    """Read confluence member names from metadata, names list, or river pair."""
    payload: object = metadata
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except json.JSONDecodeError:
            payload = None
    if isinstance(payload, Mapping):
        names: object = payload.get("names")
        if not names:
            names = (payload.get("river_a"), payload.get("river_b"))
        payload = names
    if isinstance(payload, (list, tuple)):
        names = tuple(str(item).strip() for item in payload if str(item or "").strip())
        if names:
            return names
    return (fallback,) if fallback else ()


async def _read_confluences(session: AsyncSession) -> list[ConfluenceAnchor]:
    """Read published ``soutok`` rows as confluence anchors."""
    result = await session.execute(
        text(
            "SELECT id, name, ST_X(geom::geometry), ST_Y(geom::geometry), metadata "
            "FROM pois "
            "WHERE category_id = (SELECT id FROM categories WHERE slug='soutok') "
            "AND status='published'"
        )
    )
    anchors: list[ConfluenceAnchor] = []
    for row in result.all():
        name = str(row[1] or "").strip()
        anchors.append(
            ConfluenceAnchor(
                id=int(row[0]),
                name=name,
                lon=float(row[2]),
                lat=float(row[3]),
                names=_anchor_names(row[4], name),
            )
        )
    return anchors


async def _read_springs(session: AsyncSession) -> list[SpringAnchor]:
    """Read published ``pramen`` rows, excluding inferred stream sources."""
    result = await session.execute(
        text(
            "SELECT id, name, ST_X(geom::geometry), ST_Y(geom::geometry) "
            "FROM pois "
            "WHERE category_id = (SELECT id FROM categories WHERE slug='pramen') "
            "AND status='published' "
            "AND COALESCE(metadata->>'point_type', 'spring') <> 'stream_source'"
        )
    )
    return [
        SpringAnchor(id=int(row[0]), name=str(row[1] or ""), lon=float(row[2]), lat=float(row[3]))
        for row in result.all()
    ]


async def _load_anchor_rows(
    database_url: str,
) -> tuple[list[ConfluenceAnchor], list[SpringAnchor]]:
    """Open one async session and read the anchor rows the builder needs."""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    engine = create_async_engine(database_url, future=True)
    try:
        factory = async_sessionmaker(engine, expire_on_commit=False)
        async with factory() as session:
            return await _read_confluences(session), await _read_springs(session)
    finally:
        await engine.dispose()


def _database_url(explicit: str | None) -> str:
    """Return the explicit URL, the ``DATABASE_URL`` env value, or app settings."""
    if explicit:
        return explicit
    url = os.getenv("DATABASE_URL", "")
    if url:
        return url
    from app.core.config import settings

    return settings.database_url


def _read_pbf_inputs(
    pbf_paths: Sequence[Path],
    *,
    lake_bridges: bool = False,
) -> tuple[
    list[WaterwayRelation],
    list[NetworkWay],
    dict[int, tuple[float, float]],
    list[WaterPolygon],
    dict[int, tuple[int, ...]],
]:
    """Read relations, named ways, coordinates, and way refs.

    Water polygons and their ring coordinates are read only when
    ``lake_bridges`` is set, because the full CZ+SK ring set is large.
    """
    relations: list[WaterwayRelation] = []
    for path in pbf_paths:
        relations.extend(read_waterway_relations(path))

    ways_by_id: dict[int, NetworkWay] = {}
    polygons: list[WaterPolygon] = []
    refs_by_way: dict[int, tuple[int, ...]] = {}
    member_ids = {way_id for relation in relations for way_id in relation.member_way_ids}
    for path in pbf_paths:
        if lake_bridges:
            _named, _infra_nodes, file_polygons = read_bank_inputs(path)
            polygons.extend(file_polygons)
        file_ways, _infra_nodes = read_waterway_ways(path, include_unnamed=True)
        for way in file_ways:
            ways_by_id.setdefault(
                way.way_id,
                NetworkWay(way.way_id, way.name, way.node_refs, way.waterway),
            )
        refs_by_way.update(read_way_refs(path, member_ids))

    requested: set[int] = {ref for way in ways_by_id.values() for ref in way.node_refs}
    for polygon in polygons:
        requested.update(polygon.node_refs)
    for relation in relations:
        for way_id, role in zip(relation.member_way_ids, relation.member_roles, strict=False):
            if role not in _MOUTH_ROLES:
                continue
            refs = refs_by_way.get(way_id)
            if refs:
                requested.update(refs)

    coords: dict[int, tuple[float, float]] = {}
    for path in pbf_paths:
        coords.update(read_node_coords(path, requested))

    return (
        relations,
        [ways_by_id[way_id] for way_id in sorted(ways_by_id)],
        coords,
        polygons,
        refs_by_way,
    )


def main(argv: Sequence[str] | None = None) -> int:
    """Build connected stream source candidates for the given PBF files."""
    parser = argparse.ArgumentParser(
        description="Build connected named watercourse source candidates"
    )
    parser.add_argument(
        "--pbf",
        action="append",
        required=True,
        help="Path to an .osm.pbf file, repeat for several countries",
    )
    parser.add_argument("--database-url", default=None, help="Override DATABASE_URL")
    parser.add_argument("--out", required=True, help="Write JSON to this path")
    parser.add_argument(
        "--source-version",
        default="osm-pbf",
        help="Source version recorded on candidates",
    )
    parser.add_argument(
        "--lake-bridges",
        action="store_true",
        help="Read water polygons and allow lakes up to 2 km to bridge the walk",
    )
    args = parser.parse_args(argv)

    pbf_paths = [Path(value) for value in args.pbf]
    for path in pbf_paths:
        if not path.is_file():
            print(f"PBF not found: {path}", file=sys.stderr)
            return 2

    relations, ways, coords, polygons, refs_by_way = _read_pbf_inputs(
        pbf_paths, lake_bridges=args.lake_bridges
    )
    confluences, springs = asyncio.run(_load_anchor_rows(_database_url(args.database_url)))
    candidates, stats = build_candidates(
        relations,
        ways,
        coords,
        polygons,
        confluences,
        springs,
        refs_by_way,
        args.source_version,
    )

    payload = {
        "generated_at": datetime.now(UTC).isoformat(),
        "source_version": args.source_version,
        "candidates": candidates,
    }
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(stats, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
