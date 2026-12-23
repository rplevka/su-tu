"""Build and load country boundary polygons from OSM PBF relations."""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from shapely.geometry import Polygon, mapping, shape
from shapely.geometry.base import BaseGeometry
from shapely.ops import unary_union

from etl.pbf_confluences import (
    _iter_fields,
    _iter_packed,
    _iter_primitive_groups,
    assemble_rings,
    iter_pbf_blobs,
    read_node_coords,
    read_way_refs,
)


def read_boundary_ways(path: Path, relation_id: int) -> tuple[int, ...]:
    """Return outer or empty-role way members for one boundary relation."""
    for blob_type, payload in iter_pbf_blobs(path):
        if blob_type != "OSMData":
            continue
        for group, strings, _granularity, _lat_offset, _lon_offset in _iter_primitive_groups(
            payload
        ):
            for field, wire, value in _iter_fields(group):
                if field != 4 or wire != 2:
                    continue
                current_id = 0
                keys: list[int] = []
                vals_data: bytes | None = None
                roles_data: bytes | None = None
                memids_data: bytes | None = None
                types_data: bytes | None = None
                for rel_field, rel_wire, rel_value in _iter_fields(value):
                    if rel_field == 1 and rel_wire == 0:
                        current_id = rel_value
                    elif rel_field == 2 and rel_wire == 2:
                        keys = list(_iter_packed(rel_value))
                    elif rel_field == 3 and rel_wire == 2:
                        vals_data = rel_value
                    elif rel_field == 8 and rel_wire == 2:
                        roles_data = rel_value
                    elif rel_field == 9 and rel_wire == 2:
                        memids_data = rel_value
                    elif rel_field == 10 and rel_wire == 2:
                        types_data = rel_value
                if current_id != relation_id:
                    continue
                vals = list(_iter_packed(vals_data)) if vals_data is not None else []
                tags = {
                    strings[key]: strings[val]
                    for key, val in zip(keys, vals, strict=False)
                    if key < len(strings) and val < len(strings)
                }
                if not tags:
                    continue
                roles = list(_iter_packed(roles_data)) if roles_data is not None else []
                types = list(_iter_packed(types_data)) if types_data is not None else []
                ways: list[int] = []
                member_id = 0
                for index, delta in enumerate(
                    _iter_packed(memids_data, signed=True) if memids_data else []
                ):
                    member_id += delta
                    if index >= len(types) or types[index] != 1:
                        continue
                    role = (
                        strings[roles[index]]
                        if index < len(roles) and roles[index] < len(strings)
                        else ""
                    )
                    if role != "inner":
                        ways.append(member_id)
                return tuple(ways)
    return ()


def build_boundary(
    path: Path,
    relation_id: int,
    *,
    simplify_deg: float = 0.0001,
) -> BaseGeometry:
    """Assemble one country boundary relation into a polygon."""
    ways = read_boundary_ways(path, relation_id)
    if not ways:
        raise ValueError(f"boundary relation {relation_id} not found or has no way members")
    refs_by_way = read_way_refs(path, set(ways))
    all_refs: set[int] = set()
    for way_id in ways:
        all_refs.update(refs_by_way.get(way_id, ()))
    coords = read_node_coords(path, all_refs)
    segments = [refs_by_way[way_id] for way_id in ways if way_id in refs_by_way]
    rings = assemble_rings(segments)
    polygons: list[Polygon] = []
    for ring in rings:
        points = [coords[node_id] for node_id in ring if node_id in coords]
        if len(points) < 4:
            continue
        polygon = Polygon(points)
        if not polygon.is_valid:
            polygon = polygon.buffer(0)
        if not polygon.is_empty:
            polygons.append(polygon)
    if not polygons:
        raise ValueError(f"boundary relation {relation_id} produced no polygons")
    geometry = unary_union(polygons)
    if simplify_deg > 0:
        geometry = geometry.simplify(simplify_deg, preserve_topology=True)
    return geometry


def load_boundary(path: Path) -> BaseGeometry:
    """Load a one-feature GeoJSON boundary."""
    payload = json.loads(path.read_text(encoding="utf-8"))
    return shape(payload["features"][0]["geometry"])


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build a country boundary GeoJSON from a PBF")
    parser.add_argument("--pbf", required=True, help="Path to the .osm.pbf file")
    parser.add_argument("--relation-id", required=True, type=int, help="OSM boundary relation id")
    parser.add_argument("--out", required=True, help="Output GeoJSON path")
    parser.add_argument(
        "--simplify-deg",
        type=float,
        default=0.0001,
        help="Shapely simplify tolerance in degrees",
    )
    args = parser.parse_args(argv)

    pbf_path = Path(args.pbf)
    if not pbf_path.is_file():
        print(f"PBF not found: {pbf_path}", file=sys.stderr)
        return 2
    geometry = build_boundary(
        pbf_path,
        args.relation_id,
        simplify_deg=args.simplify_deg,
    )
    payload: dict[str, Any] = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "name": f"OSM relation {args.relation_id}",
                    "source": (
                        f"OSM relation {args.relation_id}, simplified {args.simplify_deg} deg"
                    ),
                },
                "geometry": mapping(geometry),
            }
        ],
    }
    Path(args.out).write_text(json.dumps(payload, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"relation_id": args.relation_id, "simplify_deg": args.simplify_deg}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
