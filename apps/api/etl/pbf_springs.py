"""Local OSM spring extraction from a Geofabrik PBF.

This module streams node records, keeps nodes tagged ``natural=spring`` or
``man_made=spring``, and writes a reusable fixture with coordinates and tags.
It does not write to the database.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from etl.pbf_confluences import (
    _append_signed_deltas,
    _iter_fields,
    _iter_packed,
    _iter_primitive_groups,
    _zz_decode,
    iter_pbf_blobs,
)


@dataclass(frozen=True)
class SpringNode:
    """One OSM node tagged as a spring."""

    node_id: int
    lon: float
    lat: float
    tags: dict[str, str]


def is_spring(tags: Mapping[str, str]) -> bool:
    """Return True for natural or built springs."""
    return tags.get("natural") == "spring" or tags.get("man_made") == "spring"


def spring_name(tags: Mapping[str, str]) -> str:
    """Return the primary name, falling back to the Czech name."""
    return str(tags.get("name") or "").strip() or str(tags.get("name:cs") or "").strip()


def _tags_from_indexes(
    strings: list[str],
    keys: Sequence[int],
    vals: Sequence[int],
) -> dict[str, str]:
    tags: dict[str, str] = {}
    for key, val in zip(keys, vals, strict=False):
        if key < len(strings) and val < len(strings):
            tags[strings[key]] = strings[val]
    return tags


def _parse_plain_node(
    data: bytes,
    strings: list[str],
    granularity: int,
    lat_offset: int,
    lon_offset: int,
) -> SpringNode | None:
    node_id: int | None = None
    keys: list[int] = []
    vals: list[int] = []
    lat: int | None = None
    lon: int | None = None
    for field, wire, value in _iter_fields(data):
        if field == 1 and wire == 0:
            node_id = _zz_decode(value)
        elif field == 2 and wire == 2:
            keys = list(_iter_packed(value))
        elif field == 3 and wire == 2:
            vals = list(_iter_packed(value))
        elif field == 8 and wire == 0:
            lat = _zz_decode(value)
        elif field == 9 and wire == 0:
            lon = _zz_decode(value)
    if node_id is None or lat is None or lon is None:
        return None
    tags = _tags_from_indexes(strings, keys, vals)
    if not is_spring(tags):
        return None
    return SpringNode(
        node_id=node_id,
        lon=1e-9 * (lon_offset + granularity * lon),
        lat=1e-9 * (lat_offset + granularity * lat),
        tags=tags,
    )


def _parse_dense_nodes(
    data: bytes,
    strings: list[str],
    granularity: int,
    lat_offset: int,
    lon_offset: int,
) -> list[SpringNode]:
    ids: list[int] = []
    lats: list[int] = []
    lons: list[int] = []
    keys_vals: list[int] = []
    for field, wire, value in _iter_fields(data):
        if field == 1 and wire == 2:
            _append_signed_deltas(value, ids)
        elif field == 8 and wire == 2:
            _append_signed_deltas(value, lats)
        elif field == 9 and wire == 2:
            _append_signed_deltas(value, lons)
        elif field == 10 and wire == 2:
            keys_vals = list(_iter_packed(value))

    nodes: list[SpringNode] = []
    position = 0
    for node_id, lat, lon in zip(ids, lats, lons, strict=False):
        tags: dict[str, str] = {}
        if keys_vals:
            keys: list[int] = []
            vals: list[int] = []
            while position < len(keys_vals) and keys_vals[position] != 0:
                if position + 1 >= len(keys_vals) or keys_vals[position + 1] == 0:
                    position += 1
                    break
                keys.append(keys_vals[position])
                vals.append(keys_vals[position + 1])
                position += 2
            position += 1
            tags = _tags_from_indexes(strings, keys, vals)
        if not is_spring(tags):
            continue
        nodes.append(
            SpringNode(
                node_id=node_id,
                lon=1e-9 * (lon_offset + granularity * lon),
                lat=1e-9 * (lat_offset + granularity * lat),
                tags=tags,
            )
        )
    return nodes


def read_spring_nodes(path: Path) -> list[SpringNode]:
    """Read all spring-tagged nodes from a PBF in file order."""
    nodes: list[SpringNode] = []
    for blob_type, payload in iter_pbf_blobs(path):
        if blob_type != "OSMData":
            continue
        for group, strings, granularity, lat_offset, lon_offset in _iter_primitive_groups(payload):
            for field, wire, value in _iter_fields(group):
                if field == 1 and wire == 2:
                    node = _parse_plain_node(
                        value,
                        strings,
                        granularity,
                        lat_offset,
                        lon_offset,
                    )
                    if node is not None:
                        nodes.append(node)
                elif field == 2 and wire == 2:
                    nodes.extend(
                        _parse_dense_nodes(
                            value,
                            strings,
                            granularity,
                            lat_offset,
                            lon_offset,
                        )
                    )
    return nodes


def spring_to_dict(node: SpringNode) -> dict[str, Any]:
    """Map one spring node to the fixture candidate shape."""
    return {
        "node_id": node.node_id,
        "lon": node.lon,
        "lat": node.lat,
        "name": spring_name(node.tags),
        "tags": dict(sorted(node.tags.items())),
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract OSM spring nodes from a PBF")
    parser.add_argument("--pbf", required=True, help="Path to the .osm.pbf file")
    parser.add_argument("--out", help="Write JSON to this path instead of stdout")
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

    nodes = read_spring_nodes(pbf_path)
    named = sum(1 for node in nodes if spring_name(node.tags))
    stats = {
        "count": len(nodes),
        "named": named,
        "unnamed": len(nodes) - named,
    }
    payload: dict[str, Any] = {
        "source": "geofabrik-czechia-osm-pbf",
        "pbf": str(pbf_path),
        "generated_at": datetime.now(UTC).isoformat(),
        **stats,
    }
    if not args.stats_only:
        payload["candidates"] = [spring_to_dict(node) for node in nodes]

    text = json.dumps(payload, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
        print(json.dumps(stats, ensure_ascii=False))
    else:
        print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
