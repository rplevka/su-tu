"""Named OSM waterway relation source extraction.

Each named river or stream relation becomes one inferred source point at the
first node of its first main-stream way. The import is low confidence because
relation member order is an OSM convention, not a guarantee.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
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
    """Resolve the first main-stream node for each relation inside Czechia."""
    country = boundary or load_country_boundary()
    selected: list[tuple[WaterwayRelation, int, str]] = []
    for relation in relations:
        member = first_main_stream_member(relation)
        if member is not None:
            selected.append((relation, member[0], member[1]))
    if not selected:
        return []

    refs_by_way = read_way_refs(path, {way_id for _relation, way_id, _role in selected})
    requested_nodes = {
        refs[0] for _relation, way_id, _role in selected if (refs := refs_by_way.get(way_id))
    }
    coords = read_node_coords(path, requested_nodes)

    sources: list[StreamSource] = []
    for relation, way_id, role in selected:
        refs = refs_by_way.get(way_id)
        if not refs:
            continue
        node_id = refs[0]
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
