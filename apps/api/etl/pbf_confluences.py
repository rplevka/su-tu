"""Local named-waterway confluence extraction from a Geofabrik OSM PBF.

This module is a local, streaming equivalent of the Overpass QL candidate
query. It does not write to the database. It finds open named river and
stream ways, groups their shared endpoint nodes, and keeps nodes touched
by at least two distinct valid waterway names.
"""

from __future__ import annotations

import lzma
import re
import struct
import sys
import zlib
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_NUMERIC_NAME_RE = re.compile(r"^[0-9][0-9-]*$")
_WIDTH_NUMBER_RE = re.compile(r"[0-9]+(?:[.,][0-9]+)?")
_WATERWAY_VALUES = {"river", "stream"}
_INFRA_TUNNEL_VALUES = {"yes", "culvert", "flooded"}
_DEFAULT_WIDTH_M = {"river": 10.0, "stream": 3.0}


def is_real_name(name: str) -> bool:
    """Return True for a human-readable waterway name, not a numeric ID."""
    value = name.strip()
    if not value or value == "*" or len(value) < 2:
        return False
    return _NUMERIC_NAME_RE.fullmatch(value) is None


def parse_width_m(value: str | None) -> float | None:
    """Parse an OSM width tag into meters, or None when unusable."""
    if not value:
        return None
    match = _WIDTH_NUMBER_RE.search(value)
    if match is None:
        return None
    try:
        width = float(match.group(0).replace(",", "."))
    except ValueError:
        return None
    if not 0.5 <= width <= 1000.0:
        return None
    return width


def waterway_width_m(waterway: str, width_tag: str | None) -> float:
    """Return tagged width or a class default for a river or stream."""
    tagged = parse_width_m(width_tag)
    if tagged is not None:
        return tagged
    return _DEFAULT_WIDTH_M.get(waterway, _DEFAULT_WIDTH_M["stream"])


@dataclass(frozen=True)
class WayRecord:
    """One open named river or stream way."""

    way_id: int
    name: str
    node_refs: tuple[int, ...]
    waterway: str = "stream"
    width_m: float = 3.0


@dataclass(frozen=True)
class WaterPolygon:
    """One closed OSM water area used for bank pin placement."""

    osm_type: str
    osm_id: int
    name: str | None
    node_refs: tuple[int, ...]


@dataclass(frozen=True)
class ConfluenceCandidate:
    """A shared node with at least two distinct named waterways."""

    node_id: int
    lon: float
    lat: float
    names: tuple[str, ...]
    way_ids: tuple[int, ...]


def _read_varint(data: bytes, pos: int) -> tuple[int, int]:
    value = 0
    shift = 0
    while True:
        if pos >= len(data):
            raise ValueError("truncated varint")
        byte = data[pos]
        pos += 1
        value |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return value, pos
        shift += 7
        if shift > 70:
            raise ValueError("varint is too long")


def _zz_decode(value: int) -> int:
    return (value >> 1) ^ -(value & 1)


def _iter_fields(data: bytes) -> Iterator[tuple[int, int, Any]]:
    pos = 0
    while pos < len(data):
        key, pos = _read_varint(data, pos)
        field = key >> 3
        wire = key & 7
        if field == 0:
            raise ValueError("field number 0 is invalid")
        if wire == 0:
            value, pos = _read_varint(data, pos)
        elif wire == 1:
            value = data[pos : pos + 8]
            pos += 8
        elif wire == 2:
            length, pos = _read_varint(data, pos)
            value = data[pos : pos + length]
            pos += length
        elif wire == 5:
            value = data[pos : pos + 4]
            pos += 4
        else:
            raise ValueError(f"unsupported protobuf wire type {wire}")
        if pos > len(data):
            raise ValueError("truncated protobuf field")
        yield field, wire, value


def _iter_packed(data: bytes, *, signed: bool = False) -> Iterator[int]:
    pos = 0
    while pos < len(data):
        value, pos = _read_varint(data, pos)
        yield _zz_decode(value) if signed else value


def _decode_blob(data: bytes) -> bytes:
    raw: bytes | None = None
    compressed: bytes | None = None
    compression = ""
    for field, _wire, value in _iter_fields(data):
        if field == 1:
            raw = value
        elif field == 3:
            compressed = value
            compression = "zlib"
        elif field == 4:
            compressed = value
            compression = "lzma"
        elif field in (5, 6, 7):
            raise ValueError("unsupported PBF blob compression")
    if raw is not None:
        return raw
    if compressed is None:
        raise ValueError("PBF blob has no payload")
    if compression == "zlib":
        return zlib.decompress(compressed)
    return lzma.decompress(compressed)


def iter_pbf_blobs(path: Path) -> Iterator[tuple[str, bytes]]:
    """Yield decompressed PBF blobs from an .osm.pbf file."""
    with path.open("rb") as handle:
        while True:
            header_size_raw = handle.read(4)
            if not header_size_raw:
                return
            if len(header_size_raw) != 4:
                raise ValueError("truncated PBF blob header size")
            header_size = struct.unpack(">I", header_size_raw)[0]
            header_data = handle.read(header_size)
            blob_type = ""
            blob_size = 0
            for field, _wire, value in _iter_fields(header_data):
                if field == 1:
                    blob_type = value.decode("utf-8")
                elif field == 3:
                    blob_size = value
            if not blob_type or blob_size <= 0:
                raise ValueError("invalid PBF blob header")
            blob_data = handle.read(blob_size)
            if len(blob_data) != blob_size:
                raise ValueError("truncated PBF blob")
            yield blob_type, _decode_blob(blob_data)


def _parse_stringtable(data: bytes) -> list[str]:
    return [value.decode("utf-8") for field, _wire, value in _iter_fields(data) if field == 1]


def _decode_refs(data: bytes | None) -> tuple[int, ...]:
    if not data:
        return ()
    refs: list[int] = []
    node_id = 0
    for delta in _iter_packed(data, signed=True):
        node_id += delta
        refs.append(node_id)
    return tuple(refs)


def _parse_way_candidate(
    data: bytes,
    strings: list[str],
    relevant_key_indexes: set[int],
) -> tuple[int, dict[str, str], bytes | None]:
    """Parse only ways that may be waterways or infrastructure."""
    way_id = 0
    keys: list[int] = []
    vals_data: bytes | None = None
    refs_data: bytes | None = None
    for field, wire, value in _iter_fields(data):
        if field == 1 and wire == 0:
            way_id = value
        elif field == 2 and wire == 2:
            keys = list(_iter_packed(value))
        elif field == 3 and wire == 2:
            vals_data = value
        elif field == 8 and wire == 2:
            refs_data = value
    if not relevant_key_indexes.intersection(keys):
        return way_id, {}, None
    vals = list(_iter_packed(vals_data)) if vals_data is not None else []
    tags = {
        strings[key]: strings[val]
        for key, val in zip(keys, vals, strict=False)
        if key < len(strings) and val < len(strings)
    }
    return way_id, tags, refs_data


def _parse_relation_candidate(
    data: bytes,
    strings: list[str],
    relevant_key_indexes: set[int],
) -> tuple[int, dict[str, str], tuple[int, ...]]:
    """Parse a water relation and return its outer way member IDs."""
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
    if not relevant_key_indexes.intersection(keys):
        return relation_id, {}, ()
    vals = list(_iter_packed(vals_data)) if vals_data is not None else []
    tags = {
        strings[key]: strings[val]
        for key, val in zip(keys, vals, strict=False)
        if key < len(strings) and val < len(strings)
    }
    roles = list(_iter_packed(roles_data)) if roles_data is not None else []
    member_deltas = list(_iter_packed(memids_data, signed=True)) if memids_data else []
    member_types = list(_iter_packed(types_data)) if types_data is not None else []

    member_way_ids: list[int] = []
    member_id = 0
    for index, delta in enumerate(member_deltas):
        member_id += delta
        # MemberType.WAY is 1. Nodes and nested relations are skipped.
        if index >= len(member_types) or member_types[index] != 1:
            continue
        role = strings[roles[index]] if index < len(roles) and roles[index] < len(strings) else ""
        if role == "inner":
            continue
        member_way_ids.append(member_id)
    return relation_id, tags, tuple(member_way_ids)


def _is_water_tags(tags: Mapping[str, str]) -> bool:
    return tags.get("natural") == "water" or "water" in tags or tags.get("waterway") == "riverbank"


def read_way_refs(path: Path, requested: set[int]) -> dict[int, tuple[int, ...]]:
    """Read node refs only for the requested way IDs."""
    if not requested:
        return {}
    refs_by_id: dict[int, tuple[int, ...]] = {}
    for blob_type, payload in iter_pbf_blobs(path):
        if blob_type != "OSMData":
            continue
        for group, _strings, _granularity, _lat_offset, _lon_offset in _iter_primitive_groups(
            payload
        ):
            for field, wire, value in _iter_fields(group):
                if field != 3 or wire != 2:
                    continue
                way_id = 0
                refs_data: bytes | None = None
                for way_field, way_wire, way_value in _iter_fields(value):
                    if way_field == 1 and way_wire == 0:
                        way_id = way_value
                    elif way_field == 8 and way_wire == 2:
                        refs_data = way_value
                if way_id in requested and refs_data is not None:
                    refs_by_id[way_id] = _decode_refs(refs_data)
    return refs_by_id


def assemble_rings(way_refs: Sequence[tuple[int, ...]]) -> list[tuple[int, ...]]:
    """Stitch multipolygon member ways into closed outer rings."""
    segments = [list(refs) for refs in way_refs if len(refs) >= 2]
    rings: list[tuple[int, ...]] = []
    while segments:
        ring = segments.pop(0)
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for index, segment in enumerate(segments):
                if segment[0] == ring[-1]:
                    ring.extend(segment[1:])
                elif segment[-1] == ring[-1]:
                    ring.extend(reversed(segment[:-1]))
                elif segment[-1] == ring[0]:
                    ring[:0] = segment[:-1]
                elif segment[0] == ring[0]:
                    ring[:0] = list(reversed(segment[1:]))
                else:
                    continue
                segments.pop(index)
                changed = True
                break
        if len(ring) >= 4 and ring[0] == ring[-1]:
            rings.append(tuple(ring))
    return rings


def _parse_node_coord(
    data: bytes,
    granularity: int,
    lat_offset: int,
    lon_offset: int,
) -> tuple[int, float, float] | None:
    node_id: int | None = None
    lat: int | None = None
    lon: int | None = None
    for field, wire, value in _iter_fields(data):
        if field == 1 and wire == 0:
            node_id = _zz_decode(value)
        elif field == 8 and wire == 0:
            lat = _zz_decode(value)
        elif field == 9 and wire == 0:
            lon = _zz_decode(value)
    if node_id is None or lat is None or lon is None:
        return None
    return (
        node_id,
        1e-9 * (lon_offset + granularity * lon),
        1e-9 * (lat_offset + granularity * lat),
    )


def _append_signed_deltas(data: bytes, out: list[int]) -> None:
    """Decode a packed sint64 array into cumulative values."""
    pos = 0
    current = 0
    size = len(data)
    while pos < size:
        result = 0
        shift = 0
        while True:
            byte = data[pos]
            pos += 1
            result |= (byte & 0x7F) << shift
            if not byte & 0x80:
                break
            shift += 7
        current += (result >> 1) ^ -(result & 1)
        out.append(current)


def _parse_dense_coords(
    data: bytes,
    granularity: int,
    lat_offset: int,
    lon_offset: int,
    requested: set[int],
) -> dict[int, tuple[float, float]]:
    ids: list[int] = []
    lat_data: bytes | None = None
    lon_data: bytes | None = None
    for field, wire, value in _iter_fields(data):
        if field == 1 and wire == 2:
            _append_signed_deltas(value, ids)
        elif field == 8 and wire == 2:
            lat_data = value
        elif field == 9 and wire == 2:
            lon_data = value
    if lat_data is None or lon_data is None:
        return {}
    if not any(node_id in requested for node_id in ids):
        return {}

    lats: list[int] = []
    lons: list[int] = []
    _append_signed_deltas(lat_data, lats)
    _append_signed_deltas(lon_data, lons)
    coords: dict[int, tuple[float, float]] = {}
    for node_id, lat, lon in zip(ids, lats, lons, strict=False):
        if node_id in requested:
            coords[node_id] = (
                1e-9 * (lon_offset + granularity * lon),
                1e-9 * (lat_offset + granularity * lat),
            )
    return coords


def _iter_primitive_groups(
    payload: bytes,
) -> Iterator[tuple[bytes, list[str], int, int, int]]:
    strings: list[str] = []
    groups: list[bytes] = []
    granularity = 100
    lat_offset = 0
    lon_offset = 0
    for field, wire, value in _iter_fields(payload):
        if field == 1 and wire == 2:
            strings = _parse_stringtable(value)
        elif field == 2 and wire == 2:
            groups.append(value)
        elif field == 17 and wire == 0:
            granularity = value
        elif field == 19 and wire == 0:
            lat_offset = value
        elif field == 20 and wire == 0:
            lon_offset = value
    for group in groups:
        yield group, strings, granularity, lat_offset, lon_offset


def read_waterway_ways(
    path: Path,
    *,
    include_unnamed: bool = False,
) -> tuple[list[WayRecord], set[int]]:
    """Read open waterway ways and node IDs touched by infrastructure.

    Named ways only by default. ``include_unnamed`` keeps unnamed ways and
    tunnel/culvert ways so a downstream builder can trace an unnamed upstream
    continuation.
    """
    ways: list[WayRecord] = []
    infra_nodes: set[int] = set()
    for blob_type, payload in iter_pbf_blobs(path):
        if blob_type != "OSMData":
            continue
        for group, strings, _granularity, _lat_offset, _lon_offset in _iter_primitive_groups(
            payload
        ):
            relevant_key_indexes = {
                index
                for index, value in enumerate(strings)
                if value in ("waterway", "tunnel", "covered", "width")
            }
            for field, wire, value in _iter_fields(group):
                if field != 3 or wire != 2:
                    continue
                way_id, tags, refs_data = _parse_way_candidate(
                    value,
                    strings,
                    relevant_key_indexes,
                )
                if not tags:
                    continue
                is_infra = (
                    tags.get("tunnel") in _INFRA_TUNNEL_VALUES or tags.get("covered") == "yes"
                )
                if is_infra and not include_unnamed:
                    infra_nodes.update(_decode_refs(refs_data))
                    continue
                if tags.get("waterway") not in _WATERWAY_VALUES:
                    continue
                name = tags.get("name", "")
                if include_unnamed or is_real_name(name):
                    refs = _decode_refs(refs_data)
                    if refs:
                        waterway = tags["waterway"]
                        width_m = waterway_width_m(waterway, tags.get("width"))
                        ways.append(
                            WayRecord(
                                way_id, name.strip(), refs, waterway=waterway, width_m=width_m
                            )
                        )
    return ways, infra_nodes


def read_water_polygons(path: Path) -> list[WaterPolygon]:
    """Read closed and multipolygon water areas for bank pin placement."""
    return read_bank_inputs(path)[2]


def read_bank_inputs(path: Path) -> tuple[list[WayRecord], set[int], list[WaterPolygon]]:
    """Read named waterways, infrastructure nodes, and water areas in one pass."""
    ways: list[WayRecord] = []
    infra_nodes: set[int] = set()
    polygons: list[WaterPolygon] = []
    relations: list[tuple[int, str | None, tuple[int, ...]]] = []
    relation_way_ids: set[int] = set()
    for blob_type, payload in iter_pbf_blobs(path):
        if blob_type != "OSMData":
            continue
        for group, strings, _granularity, _lat_offset, _lon_offset in _iter_primitive_groups(
            payload
        ):
            relevant_key_indexes = {
                index
                for index, value in enumerate(strings)
                if value in ("waterway", "tunnel", "covered", "natural", "water", "width")
            }
            for field, wire, value in _iter_fields(group):
                if field == 4 and wire == 2:
                    relation_id, tags, member_way_ids = _parse_relation_candidate(
                        value,
                        strings,
                        relevant_key_indexes,
                    )
                    if tags and _is_water_tags(tags):
                        relations.append((relation_id, tags.get("name"), member_way_ids))
                        relation_way_ids.update(member_way_ids)
                    continue
                if field != 3 or wire != 2:
                    continue
                way_id, tags, refs_data = _parse_way_candidate(
                    value,
                    strings,
                    relevant_key_indexes,
                )
                if not tags:
                    continue
                is_infra = (
                    tags.get("tunnel") in _INFRA_TUNNEL_VALUES or tags.get("covered") == "yes"
                )
                if is_infra:
                    infra_nodes.update(_decode_refs(refs_data))
                    continue
                if tags.get("waterway") in _WATERWAY_VALUES:
                    name = tags.get("name", "")
                    if is_real_name(name):
                        refs = _decode_refs(refs_data)
                        if refs:
                            waterway = tags["waterway"]
                            width_m = waterway_width_m(waterway, tags.get("width"))
                            ways.append(
                                WayRecord(
                                    way_id,
                                    name.strip(),
                                    refs,
                                    waterway=waterway,
                                    width_m=width_m,
                                )
                            )
                if _is_water_tags(tags):
                    refs = _decode_refs(refs_data)
                    if len(refs) >= 4 and refs[0] == refs[-1]:
                        polygons.append(WaterPolygon("way", way_id, tags.get("name"), refs))

    member_refs = read_way_refs(path, relation_way_ids)
    for relation_id, name, member_way_ids in relations:
        refs = [member_refs[way_id] for way_id in member_way_ids if way_id in member_refs]
        for ring in assemble_rings(refs):
            polygons.append(WaterPolygon("relation", relation_id, name, ring))
    return ways, infra_nodes, polygons


def read_node_coords(path: Path, requested: set[int]) -> dict[int, tuple[float, float]]:
    """Read coordinates only for the requested node IDs."""
    if not requested:
        return {}
    coords: dict[int, tuple[float, float]] = {}
    for blob_type, payload in iter_pbf_blobs(path):
        if blob_type != "OSMData":
            continue
        for group, _strings, granularity, lat_offset, lon_offset in _iter_primitive_groups(payload):
            for field, wire, value in _iter_fields(group):
                if field == 1 and wire == 2:
                    parsed = _parse_node_coord(value, granularity, lat_offset, lon_offset)
                    if parsed is not None and parsed[0] in requested:
                        node_id, lon, lat = parsed
                        coords[node_id] = (lon, lat)
                elif field == 2 and wire == 2:
                    coords.update(
                        _parse_dense_coords(
                            value,
                            granularity,
                            lat_offset,
                            lon_offset,
                            requested,
                        )
                    )
    return coords


def extract_candidates(path: Path) -> list[ConfluenceCandidate]:
    """Run the local PBF equivalent of the named-waterway Overpass query."""
    ways, infra_nodes = read_waterway_ways(path)
    endpoints = {way.node_refs[-1] for way in ways if way.node_refs}
    coords = read_node_coords(path, endpoints - infra_nodes)
    return find_confluence_candidates(ways, infra_nodes, coords)


def _candidate_to_dict(candidate: ConfluenceCandidate) -> dict[str, Any]:
    return {
        "source_key": f"osm:node:{candidate.node_id}",
        "node_id": candidate.node_id,
        "lon": candidate.lon,
        "lat": candidate.lat,
        "names": list(candidate.names),
        "way_ids": list(candidate.way_ids),
    }


def candidate_to_row(
    candidate: ConfluenceCandidate,
    *,
    source_version: str = "osm-pbf",
) -> dict[str, Any]:
    """Map one PBF candidate to a published-POI loader row."""
    river_a, river_b = candidate.names[0], candidate.names[1]
    return {
        "category_slug": "soutok",
        "slug": f"soutok-osm-{candidate.node_id}",
        "name": f"Soutok {river_a} a {river_b}",
        "lon": candidate.lon,
        "lat": candidate.lat,
        "source": "osm",
        "source_id": f"osm:node:{candidate.node_id}",
        "source_version": source_version,
        "confidence": "medium",
        "metadata": {
            "river_a": river_a,
            "river_b": river_b,
            "node_id": candidate.node_id,
            "way_ids": list(candidate.way_ids),
            "names": list(candidate.names),
        },
    }


def rows_from_payload(
    payload: Mapping[str, Any],
    *,
    source_version: str = "osm-pbf",
) -> list[dict[str, Any]]:
    """Convert the CLI JSON payload into loader rows."""
    rows: list[dict[str, Any]] = []
    for item in payload.get("candidates", []):
        candidate = ConfluenceCandidate(
            node_id=int(item["node_id"]),
            lon=float(item["lon"]),
            lat=float(item["lat"]),
            names=tuple(item["names"]),
            way_ids=tuple(int(way_id) for way_id in item["way_ids"]),
        )
        rows.append(candidate_to_row(candidate, source_version=source_version))
    return rows


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entry point for local PBF candidate extraction."""
    import argparse
    import json
    from datetime import UTC, datetime

    parser = argparse.ArgumentParser(
        description="Extract named-waterway confluence candidates from an OSM PBF"
    )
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

    ways, infra_nodes = read_waterway_ways(pbf_path)
    endpoints = {way.node_refs[-1] for way in ways if way.node_refs}
    candidate_endpoints = endpoints - infra_nodes
    coords = read_node_coords(pbf_path, candidate_endpoints)
    candidates = find_confluence_candidates(ways, infra_nodes, coords)

    payload: dict[str, Any] = {
        "source": "geofabrik-czechia-osm-pbf",
        "pbf": str(pbf_path),
        "generated_at": datetime.now(UTC).isoformat(),
        "count": len(candidates),
        "named_waterways": len(ways),
        "infrastructure_nodes": len(infra_nodes),
        "candidate_endpoints": len(candidate_endpoints),
    }
    if not args.stats_only:
        payload["candidates"] = [_candidate_to_dict(candidate) for candidate in candidates]

    text = json.dumps(payload, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(text + "\n", encoding="utf-8")
    else:
        print(text)
    return 0


def find_confluence_candidates(
    ways: Sequence[WayRecord],
    infra_nodes: set[int],
    node_coords: Mapping[int, tuple[float, float]],
) -> list[ConfluenceCandidate]:
    """Return endpoint nodes shared by two or more distinct waterway names."""
    endpoints = {
        way.node_refs[-1] for way in ways if way.node_refs and way.node_refs[-1] not in infra_nodes
    }
    ways_at_node: dict[int, list[WayRecord]] = {node_id: [] for node_id in endpoints}
    for way in ways:
        for node_id in way.node_refs:
            if node_id in ways_at_node:
                ways_at_node[node_id].append(way)

    candidates: list[ConfluenceCandidate] = []
    for node_id, node_ways in ways_at_node.items():
        names = tuple(sorted({way.name for way in node_ways}))
        if len(names) < 2:
            continue
        coord = node_coords.get(node_id)
        if coord is None:
            continue
        lon, lat = coord
        candidates.append(
            ConfluenceCandidate(
                node_id=node_id,
                lon=lon,
                lat=lat,
                names=names,
                way_ids=tuple(sorted(way.way_id for way in node_ways)),
            )
        )
    return sorted(candidates, key=lambda candidate: candidate.node_id)


if __name__ == "__main__":
    raise SystemExit(main())
