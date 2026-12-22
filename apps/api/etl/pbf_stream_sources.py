"""Named OSM waterway relation source extraction.

Each named river or stream relation becomes one inferred source point at its
upstream leaf farthest from the relation mouth leaves. The import is low
confidence because OSM way direction is a convention, not a guarantee.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from shapely.geometry import Point, shape
from shapely.geometry.base import BaseGeometry

from etl.country_boundaries import load_boundary
from etl.pbf_confluences import (
    _iter_fields,
    _iter_packed,
    _iter_primitive_groups,
    iter_pbf_blobs,
    read_node_coords,
    read_way_refs,
)

_WATERWAY_VALUES = {"river", "stream"}
_BOUNDARY_PATH = Path(__file__).resolve().parent / "fixtures" / "czechia_boundary.geojson"


@dataclass(frozen=True)
class WaterwayRelation:
    """One named OSM river or stream relation."""

    relation_id: int
    name: str
    waterway: str
    tags: dict[str, str]
    member_way_ids: tuple[int, ...]
    member_roles: tuple[str, ...]


@dataclass(frozen=True)
class StreamSource:
    """One inferred source node for a named waterway relation."""

    relation_id: int
    name: str
    waterway: str
    tags: dict[str, str]
    way_id: int
    member_role: str
    node_id: int
    lon: float
    lat: float


def _parse_relation(
    data: bytes,
    strings: list[str],
) -> WaterwayRelation | None:
    relation_id = 0
    keys: list[int] = []
    vals_data: bytes | None = None
    roles_data: bytes | None = None
    memids_data: bytes | None = None
    types_data: bytes | None = None
    for field, wire, value in _iter_fields(data):
        if field == 1 and wire == 0:
            relation_id = value
        elif field == 2 and wire == 2:
            keys = list(_iter_packed(value))
        elif field == 3 and wire == 2:
            vals_data = value
        elif field == 8 and wire == 2:
            roles_data = value
        elif field == 9 and wire == 2:
            memids_data = value
        elif field == 10 and wire == 2:
            types_data = value

    vals = list(_iter_packed(vals_data)) if vals_data is not None else []
    tags = {
        strings[key]: strings[val]
        for key, val in zip(keys, vals, strict=False)
        if key < len(strings) and val < len(strings)
    }
    waterway = tags.get("waterway", "")
    if waterway not in _WATERWAY_VALUES:
        return None
    name = str(tags.get("name:cs") or "").strip() or str(tags.get("name") or "").strip()
    if not name:
        return None

    roles = list(_iter_packed(roles_data)) if roles_data is not None else []
    types = list(_iter_packed(types_data)) if types_data is not None else []
    member_ids: list[int] = []
    member_roles: list[str] = []
    current_id = 0
    for index, delta in enumerate(_iter_packed(memids_data, signed=True) if memids_data else []):
        current_id += delta
        if index >= len(types) or types[index] != 1:
            continue
        role = strings[roles[index]] if index < len(roles) and roles[index] < len(strings) else ""
        member_ids.append(current_id)
        member_roles.append(role)
    if not member_ids:
        return None
    return WaterwayRelation(
        relation_id=relation_id,
        name=name,
        waterway=waterway,
        tags=tags,
        member_way_ids=tuple(member_ids),
        member_roles=tuple(member_roles),
    )


def read_waterway_relations(path: Path) -> list[WaterwayRelation]:
    """Read named river and stream relations in file order."""
    relations: list[WaterwayRelation] = []
    for blob_type, payload in iter_pbf_blobs(path):
        if blob_type != "OSMData":
            continue
        for group, strings, _granularity, _lat_offset, _lon_offset in _iter_primitive_groups(
            payload
        ):
            for field, wire, value in _iter_fields(group):
                if field != 4 or wire != 2:
                    continue
                relation = _parse_relation(value, strings)
                if relation is not None:
                    relations.append(relation)
    return relations


def first_main_stream_member(
    relation: WaterwayRelation,
) -> tuple[int, str] | None:
    """Return the first main-stream or empty-role way member."""
    for way_id, role in zip(relation.member_way_ids, relation.member_roles, strict=False):
        if role in ("main_stream", ""):
            return way_id, role
    return None


def _distance_m(
    first: tuple[float, float],
    second: tuple[float, float],
) -> float:
    return math.hypot(
        (first[0] - second[0]) * 111_320 * math.cos(math.radians(first[1])),
        (first[1] - second[1]) * 110_540,
    )


def select_mouth_node(
    relation: WaterwayRelation,
    refs_by_way: Mapping[int, tuple[int, ...]],
    coords: Mapping[int, tuple[float, float]],
    anchor_points: Sequence[tuple[float, float]] = (),
    anchor_score: Callable[[tuple[float, float]], float] | None = None,
) -> int | None:
    """Pick the downstream leaf nearest an anchor point.

    Every main-stream or empty-role member contributes its last node. Without
    anchor points the leaf of the first such member wins, which keeps the
    choice stable. Return None when no candidate leaf has coordinates.
    ``anchor_score`` may supply a pre-indexed nearest-anchor distance for the
    same point metric.
    """
    leaves: list[int] = []
    for way_id, role in zip(relation.member_way_ids, relation.member_roles, strict=False):
        if role not in ("main_stream", ""):
            continue
        refs = refs_by_way.get(way_id)
        if not refs or refs[-1] not in coords:
            continue
        leaves.append(refs[-1])
    if not leaves:
        return None
    if (not anchor_points and anchor_score is None) or len(leaves) == 1:
        return leaves[0]

    def score(node_id: int) -> float:
        point = coords[node_id]
        if anchor_score is not None:
            return anchor_score(point)
        return min(_distance_m(point, anchor) for anchor in anchor_points)

    return min(leaves, key=score)


def select_source_node(
    relation: WaterwayRelation,
    refs_by_way: Mapping[int, tuple[int, ...]],
    coords: Mapping[int, tuple[float, float]],
) -> tuple[int, int, str] | None:
    """Pick the upstream leaf farthest from the relation mouth leaves.

    Way direction is assumed downstream. A leaf that is the first node of its
    way is a source candidate; a leaf that is the last node is a mouth
    candidate. The farthest source from every mouth wins, which handles
    relations with side branches and reversed member order.
    """
    degrees: Counter[int] = Counter()
    source_candidates: list[tuple[int, int, str]] = []
    mouth_candidates: list[int] = []
    for way_id, role in zip(relation.member_way_ids, relation.member_roles, strict=False):
        if role not in ("main_stream", ""):
            continue
        refs = refs_by_way.get(way_id)
        if not refs:
            continue
        degrees[refs[0]] += 1
        degrees[refs[-1]] += 1
        if degrees[refs[0]] == 1:
            source_candidates.append((refs[0], way_id, role))
        if len(refs) > 1 and degrees[refs[-1]] == 1:
            mouth_candidates.append(refs[-1])

    source_candidates = [
        (node_id, way_id, role)
        for node_id, way_id, role in source_candidates
        if degrees[node_id] == 1
    ]
    mouth_candidates = [node_id for node_id in set(mouth_candidates) if degrees[node_id] == 1]
    located_sources = [candidate for candidate in source_candidates if candidate[0] in coords]
    located_mouths = [node_id for node_id in mouth_candidates if node_id in coords]
    if located_sources and located_mouths:

        def score(candidate: tuple[int, int, str]) -> float:
            point = coords[candidate[0]]
            return min(_distance_m(point, coords[node_id]) for node_id in located_mouths)

        return max(located_sources, key=score)
    if located_sources:
        return located_sources[0]
    member = first_main_stream_member(relation)
    if member is None:
        return None
    refs = refs_by_way.get(member[0])
    if not refs:
        return None
    return refs[0], member[0], member[1]


def load_country_boundary(path: Path | None = None) -> BaseGeometry:
    """Load the committed Czech boundary polygon."""
    boundary_path = path or _BOUNDARY_PATH
    payload = json.loads(boundary_path.read_text(encoding="utf-8"))
    return shape(payload["features"][0]["geometry"])


def build_stream_sources(
    path: Path,
    relations: Sequence[WaterwayRelation],
    *,
    boundary: BaseGeometry | None = None,
) -> list[StreamSource]:
    """Resolve the upstream source node for each relation inside Czechia."""
    country = boundary or load_country_boundary()
    member_ids = {
        way_id
        for relation in relations
        for way_id, role in zip(relation.member_way_ids, relation.member_roles, strict=False)
        if role in ("main_stream", "")
    }
    if not member_ids:
        return []
    refs_by_way = read_way_refs(path, member_ids)
    endpoint_ids = {
        ref
        for way_id in member_ids
        if (refs := refs_by_way.get(way_id))
        for ref in (refs[0], refs[-1])
    }
    coords = read_node_coords(path, endpoint_ids)

    sources: list[StreamSource] = []
    for relation in relations:
        selected = select_source_node(relation, refs_by_way, coords)
        if selected is None:
            continue
        node_id, way_id, role = selected
        coord = coords.get(node_id)
        if coord is None:
            continue
        lon, lat = coord
        if not country.covers(Point(lon, lat)):
            continue
        sources.append(
            StreamSource(
                relation_id=relation.relation_id,
                name=relation.name,
                waterway=relation.waterway,
                tags=relation.tags,
                way_id=way_id,
                member_role=role,
                node_id=node_id,
                lon=lon,
                lat=lat,
            )
        )
    return sources


def source_to_dict(source: StreamSource) -> dict[str, Any]:
    """Map one stream source to the fixture candidate shape."""
    return {
        "relation_id": source.relation_id,
        "name": source.name,
        "waterway": source.waterway,
        "way_id": source.way_id,
        "member_role": source.member_role,
        "node_id": source.node_id,
        "lon": source.lon,
        "lat": source.lat,
        "tags": dict(sorted(source.tags.items())),
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract named stream source nodes from a PBF")
    parser.add_argument("--pbf", required=True, help="Path to the .osm.pbf file")
    parser.add_argument("--out", help="Write JSON to this path instead of stdout")
    parser.add_argument("--boundary", help="GeoJSON country boundary for source filtering")
    parser.add_argument(
        "--stats-only",
        action="store_true",
        help="Write summary counts without the candidate list",
    )
    args = parser.parse_args(argv)

    pbf_path = Path(args.pbf)
    if not pbf_path.is_file():
        print(f"PBF not found: {pbf_path}", file=sys.stderr)
        return 2

    relations = read_waterway_relations(pbf_path)
    boundary = load_boundary(Path(args.boundary)) if args.boundary else None
    sources = build_stream_sources(pbf_path, relations, boundary=boundary)
    stats = {
        "relations": len(relations),
        "sources": len(sources),
    }
    payload: dict[str, Any] = {
        "source": "geofabrik-czechia-osm-pbf",
        "pbf": str(pbf_path),
        "generated_at": datetime.now(UTC).isoformat(),
        **stats,
    }
    if not args.stats_only:
        payload["candidates"] = [source_to_dict(source) for source in sources]

    text = json.dumps(payload, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
        print(json.dumps(stats, ensure_ascii=False))
    else:
        print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
