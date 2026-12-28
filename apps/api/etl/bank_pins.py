"""A-B wedge bank pin selection.

At a confluence, the desired pin is the nearest water-land boundary
point inside the upstream wedge between river A and river B. No inland
offset is applied: the configurable collection radius covers standing on
the bank.
"""

from __future__ import annotations

import argparse
import json
import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from etl.pbf_confluences import (
    ConfluenceCandidate,
    WayRecord,
    read_bank_inputs,
    read_node_coords,
)

_M_PER_DEG_LAT = 110_540.0
_M_PER_DEG_LON = 111_320.0
_GRID_DEG = 0.01
LAKE_MIN_AREA_M2 = 10000.0
RIVER_MOUTH_MAX_M = 3000.0


def _norm_angle(value: float) -> float:
    while value > math.pi:
        value -= 2 * math.pi
    while value < -math.pi:
        value += 2 * math.pi
    return value


def _point_on_segment(
    point: tuple[float, float],
    start: tuple[float, float],
    end: tuple[float, float],
) -> bool:
    x, y = point
    x1, y1 = start
    x2, y2 = end
    cross = (x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)
    if abs(cross) > 1e-12:
        return False
    dot = (x - x1) * (x2 - x1) + (y - y1) * (y2 - y1)
    if dot < -1e-12:
        return False
    length_squared = (x2 - x1) ** 2 + (y2 - y1) ** 2
    return dot <= length_squared + 1e-12


def point_in_polygon(
    point: tuple[float, float],
    ring: Sequence[tuple[float, float]],
) -> bool:
    """Return True when the point is inside the ring or on its boundary."""
    coords = list(ring)
    if len(coords) > 1 and coords[0] == coords[-1]:
        coords = coords[:-1]
    if len(coords) < 3:
        return False
    inside = False
    count = len(coords)
    for index in range(count):
        start = coords[index]
        end = coords[(index + 1) % count]
        if _point_on_segment(point, start, end):
            return True
        y1 = start[1]
        y2 = end[1]
        if (y1 > point[1]) != (y2 > point[1]):
            crossing_x = start[0] + (point[1] - y1) * (end[0] - start[0]) / (y2 - y1)
            if point[0] < crossing_x:
                inside = not inside
    return inside


def containing_polygons(
    polygons: Iterable[Sequence[tuple[float, float]]],
    point: tuple[float, float],
) -> list[Sequence[tuple[float, float]]]:
    """Keep only water areas that contain the crossing point."""
    return [polygon for polygon in polygons if point_in_polygon(point, polygon)]


def _local_vector(
    crossing: tuple[float, float],
    point: tuple[float, float],
) -> tuple[float, float, float]:
    lon, lat = crossing
    x, y = point
    dx = (x - lon) * _M_PER_DEG_LON * math.cos(math.radians(lat))
    dy = (y - lat) * _M_PER_DEG_LAT
    return dx, dy, math.hypot(dx, dy)


def _clip_segment_to_wedge(
    start: tuple[float, float],
    end: tuple[float, float],
    low: tuple[float, float],
    high: tuple[float, float],
) -> tuple[float, float] | None:
    """Return the parameter interval where a segment lies inside a wedge."""
    dx = end[0] - start[0]
    dy = end[1] - start[1]
    lo, hi = 0.0, 1.0
    for value, slope in (
        (_cross2(low, start), _cross2(low, (dx, dy))),
        (_cross2(start, high), _cross2((dx, dy), high)),
    ):
        if abs(slope) < 1e-15:
            if value < -1e-9:
                return None
            continue
        bound = -value / slope
        if slope > 0:
            lo = max(lo, bound)
        else:
            hi = min(hi, bound)
        if lo > hi:
            if lo - hi > 1e-12:
                return None
            lo = hi = (lo + hi) / 2
    return max(0.0, lo), min(1.0, hi)


def find_wedge_boundary_point(
    polygons: Iterable[Sequence[tuple[float, float]]],
    *,
    crossing: tuple[float, float],
    upstream_a: tuple[float, float],
    upstream_b: tuple[float, float],
    max_distance_m: float = 300.0,
) -> tuple[float, float, float] | None:
    """Return the nearest boundary point in the upstream A-B wedge.

    ``upstream_a`` and ``upstream_b`` are local east/north direction
    vectors pointing away from the crossing along each incoming river.
    Boundary edges are clipped to the wedge, so a near bank edge that has
    no vertex inside the wedge still supplies the closest bank point.
    """
    ax, ay = upstream_a
    bx, by = upstream_b
    an = math.hypot(ax, ay)
    bn = math.hypot(bx, by)
    if an <= 0 or bn <= 0:
        return None
    ax, ay = ax / an, ay / an
    bx, by = bx / bn, by / bn

    sx, sy = ax + bx, ay + by
    if math.hypot(sx, sy) <= 0.01:
        return None
    amid = math.atan2(sy, sx)
    aa = math.atan2(ay, ax)
    ab = math.atan2(by, bx)
    half = abs(_norm_angle(aa - ab)) / 2
    if half <= 0:
        return None
    low = (math.cos(amid - half), math.sin(amid - half))
    high = (math.cos(amid + half), math.sin(amid + half))

    best: tuple[float, float, float] | None = None
    for polygon in polygons:
        coords = list(polygon)
        if len(coords) > 1 and coords[0] == coords[-1]:
            coords = coords[:-1]
        if len(coords) < 2:
            continue
        for start, end in zip(coords, coords[1:] + coords[:1], strict=True):
            if start == end:
                continue
            start_x, start_y, _ = _local_vector(crossing, start)
            end_x, end_y, _ = _local_vector(crossing, end)
            interval = _clip_segment_to_wedge(
                (start_x, start_y),
                (end_x, end_y),
                low,
                high,
            )
            if interval is None:
                continue
            lo, hi = interval
            dx = end_x - start_x
            dy = end_y - start_y
            length_squared = dx * dx + dy * dy
            if length_squared <= 0:
                continue
            t = -(start_x * dx + start_y * dy) / length_squared
            t = min(hi, max(lo, t))
            local_x = start_x + t * dx
            local_y = start_y + t * dy
            distance = math.hypot(local_x, local_y)
            if distance <= 0 or distance > max_distance_m:
                continue
            lon, lat = _to_lon_lat(crossing, (local_x, local_y))
            if best is None or distance < best[2]:
                best = (lon, lat, distance)
    return best


def _cross2(
    left: tuple[float, float],
    right: tuple[float, float],
) -> float:
    return left[0] * right[1] - left[1] * right[0]


def _unit(vector: tuple[float, float]) -> tuple[float, float] | None:
    length = math.hypot(vector[0], vector[1])
    if length <= 0:
        return None
    return vector[0] / length, vector[1] / length


def _to_lon_lat(
    crossing: tuple[float, float],
    local: tuple[float, float],
) -> tuple[float, float]:
    lon, lat = crossing
    dx, dy = local
    scale = _M_PER_DEG_LON * math.cos(math.radians(lat))
    return lon + dx / scale, lat + dy / _M_PER_DEG_LAT


def polygon_area_m2(
    polygon: Sequence[tuple[float, float]],
    origin: tuple[float, float],
) -> float:
    """Return the planar area of a lon/lat ring in square metres."""
    points = list(polygon)
    if len(points) > 1 and points[0] == points[-1]:
        points = points[:-1]
    if len(points) < 3:
        return 0.0
    local = [_local_vector(origin, point)[:2] for point in points]
    doubled = 0.0
    for index, point in enumerate(local):
        nxt = local[(index + 1) % len(local)]
        doubled += point[0] * nxt[1] - nxt[0] * point[1]
    return abs(doubled) / 2.0


def _segment_intersection(
    p0: tuple[float, float],
    p1: tuple[float, float],
    q0: tuple[float, float],
    q1: tuple[float, float],
) -> tuple[float, float, float] | None:
    """Return (t, lon, lat) where segment p0-p1 crosses q0-q1, or None."""
    r = (p1[0] - p0[0], p1[1] - p0[1])
    s = (q1[0] - q0[0], q1[1] - q0[1])
    denom = _cross2(r, s)
    if abs(denom) < 1e-15:
        return None
    qp = (q0[0] - p0[0], q0[1] - p0[1])
    t = _cross2(qp, s) / denom
    u = _cross2(qp, r) / denom
    if -1e-12 <= t <= 1.0 + 1e-12 and -1e-12 <= u <= 1.0 + 1e-12:
        return t, p0[0] + t * r[0], p0[1] + t * r[1]
    return None


def _first_boundary_crossing(
    previous: tuple[float, float],
    point: tuple[float, float],
    polygon: Sequence[tuple[float, float]],
) -> tuple[float, float] | None:
    ring = list(polygon)
    if len(ring) < 2:
        return None
    best: tuple[float, float, float] | None = None
    for start, end in zip(ring, ring[1:] + ring[:1], strict=True):
        hit = _segment_intersection(previous, point, start, end)
        if hit is None:
            continue
        if best is None or hit[0] < best[0]:
            best = hit
    if best is None:
        return None
    return best[1], best[2]


def _point_on_polygon_boundary(
    point: tuple[float, float],
    polygon: Sequence[tuple[float, float]],
) -> bool:
    ring = list(polygon)
    if len(ring) < 2:
        return False
    for start, end in zip(ring, ring[1:] + ring[:1], strict=True):
        if start == end:
            continue
        if _point_on_segment(point, start, end):
            return True
    return False


def _upstream_way_continuation(
    way: WayRecord,
    endpoint: int,
    downstream_point: tuple[float, float],
    endpoint_point: tuple[float, float],
    coords: Mapping[int, tuple[float, float]],
    ways_by_name_node: Mapping[tuple[str, int], Sequence[WayRecord]],
    visited: set[int],
) -> tuple[WayRecord, list[int]] | None:
    """Pick the connected same-name way that continues upstream."""
    travel_x, travel_y, travel_m = _local_vector(downstream_point, endpoint_point)
    if travel_m <= 0:
        return None
    best: tuple[float, int, WayRecord, list[int]] | None = None
    for candidate in ways_by_name_node.get((way.name, endpoint), ()):
        if candidate.way_id in visited or len(candidate.node_refs) < 2:
            continue
        refs = candidate.node_refs
        options: list[tuple[int, list[int]]] = []
        for index, ref in enumerate(refs):
            if ref != endpoint:
                continue
            if index == len(refs) - 1:
                options.append((refs[-2], list(reversed(refs[:-1]))))
            elif index == 0:
                options.append((refs[1], list(refs[1:])))
            else:
                options.append((refs[index - 1], list(reversed(refs[:index]))))
                options.append((refs[index + 1], list(refs[index + 1:])))
        for neighbor, sequence in options:
            if not sequence:
                continue
            neighbor_point = coords.get(neighbor)
            if neighbor_point is None:
                continue
            dx, dy, distance = _local_vector(endpoint_point, neighbor_point)
            if distance <= 0:
                continue
            dot = dx * travel_x + dy * travel_y
            if dot <= 0:
                continue
            cosine = dot / (distance * travel_m)
            rank = (cosine, -candidate.way_id)
            if best is None or rank > (best[0], best[1]):
                best = (cosine, -candidate.way_id, candidate, sequence)
    if best is None:
        return None
    return best[2], best[3]


def find_river_mouth(
    polygons: Iterable[Sequence[tuple[float, float]]],
    *,
    candidate: ConfluenceCandidate,
    ways_by_id: Mapping[int, WayRecord],
    coords: Mapping[int, tuple[float, float]],
    crossing: tuple[float, float],
    max_distance_m: float = RIVER_MOUTH_MAX_M,
    min_area_m2: float = LAKE_MIN_AREA_M2,
    ways_by_name_node: Mapping[tuple[str, int], Sequence[WayRecord]] | None = None,
) -> tuple[float, float, float] | None:
    """Pin where the tributary first leaves a lake or reservoir.

    The largest-priority tributary way ending at the confluence node is walked
    upstream, following connected same-name ways while still inside the water.
    The first intersection with the boundary of a containing water area of at
    least ``min_area_m2`` becomes the pin. This keeps submerged confluences on
    the visitable bank at the tributary mouth instead of the middle of the
    water.
    """
    lakes = [
        list(polygon)
        for polygon in polygons
        if polygon_area_m2(polygon, crossing) >= min_area_m2
    ]
    if not lakes:
        return None

    ranked: list[tuple[tuple[int, int, float, int], WayRecord, list[int]]] = []
    for way_id in sorted(candidate.way_ids):
        way = ways_by_id.get(way_id)
        if way is None or way.name not in candidate.names or len(way.node_refs) < 2:
            continue
        refs = way.node_refs
        if refs[-1] == candidate.node_id:
            upstream_refs = list(reversed(refs[:-1]))
            endpoint_rank = 0
        else:
            try:
                index = refs.index(candidate.node_id)
            except ValueError:
                continue
            if index <= 0 or index >= len(refs) - 1:
                continue
            upstream_refs = list(reversed(refs[:index]))
            endpoint_rank = 1
        kind_rank = 0 if way.waterway == "stream" else 1 if way.waterway == "river" else 2
        ranked.append(((kind_rank, endpoint_rank, way.width_m, way.way_id), way, upstream_refs))
    if not ranked:
        return None
    ranked.sort(key=lambda item: item[0])
    _, current_way, sequence = ranked[0]
    visited = {current_way.way_id}
    previous = coords.get(candidate.node_id, crossing)
    endpoint = candidate.node_id
    downstream_point = previous
    walked = 0
    while sequence:
        if len(visited) > 64:
            return None
        for node_ref in sequence:
            point = coords.get(node_ref)
            if point is None:
                return None
            walked += 1
            if walked > 5000:
                return None
            inside_any = False
            strictly_inside_any = False
            on_boundary = False
            for lake in lakes:
                on_edge = _point_on_polygon_boundary(point, lake)
                inside = point_in_polygon(point, lake)
                if on_edge:
                    on_boundary = True
                if inside:
                    inside_any = True
                    if not on_edge:
                        strictly_inside_any = True
            if on_boundary and not strictly_inside_any:
                distance = _local_vector(crossing, point)[2]
                if 0 < distance <= max_distance_m:
                    return point[0], point[1], distance
                return None
            if not inside_any:
                crossings: list[tuple[float, float]] = []
                for lake in lakes:
                    if not point_in_polygon(previous, lake):
                        continue
                    hit = _first_boundary_crossing(previous, point, lake)
                    if hit is not None:
                        crossings.append(hit)
                if not crossings:
                    return None
                lon, lat = min(
                    crossings,
                    key=lambda hit: _local_vector(crossing, hit)[2],
                )
                distance = _local_vector(crossing, (lon, lat))[2]
                if 0 < distance <= max_distance_m:
                    return lon, lat, distance
                return None
            downstream_point = previous
            previous = point
            endpoint = node_ref
        if ways_by_name_node is None:
            return None
        continuation = _upstream_way_continuation(
            current_way,
            endpoint,
            downstream_point,
            previous,
            coords,
            ways_by_name_node,
            visited,
        )
        if continuation is None:
            return None
        current_way, sequence = continuation
        visited.add(current_way.way_id)
    return None


def find_synthetic_bank_vertex(
    *,
    crossing: tuple[float, float],
    upstream_a: tuple[float, float],
    upstream_b: tuple[float, float],
    width_a_m: float,
    width_b_m: float,
    max_distance_m: float = 300.0,
) -> tuple[float, float, float] | None:
    """Estimate a bank tip from two centerline rays and river widths.

    The bank of each river is approximated by a line offset half a river
    width toward the other branch. The intersection of those two offset
    lines is the estimated land wedge tip. No mapped water polygon is
    required.
    """
    unit_a = _unit(upstream_a)
    unit_b = _unit(upstream_b)
    if unit_a is None or unit_b is None:
        return None
    ax, ay = unit_a
    bx, by = unit_b
    denom = _cross2(unit_a, unit_b)
    if abs(denom) < 1e-6:
        return None

    sign = 1.0 if denom > 0 else -1.0
    normal_a = (-ay * sign, ax * sign)
    normal_b = (by * sign, -bx * sign)
    point_a = (width_a_m * normal_a[0], width_a_m * normal_a[1])
    point_b = (width_b_m * normal_b[0], width_b_m * normal_b[1])
    delta = (point_b[0] - point_a[0], point_b[1] - point_a[1])
    t_a = _cross2(delta, unit_b) / denom
    t_b = _cross2(delta, unit_a) / denom

    if t_a > 0 and t_b > 0:
        local = (point_a[0] + t_a * ax, point_a[1] + t_a * ay)
    else:
        bisector = _unit((ax + bx, ay + by))
        if bisector is None:
            return None
        half = abs(_norm_angle(math.atan2(ay, ax) - math.atan2(by, bx))) / 2
        sine = math.sin(half)
        if sine <= 0:
            return None
        distance = max(width_a_m, width_b_m) / sine
        local = (bisector[0] * distance, bisector[1] * distance)

    distance = math.hypot(local[0], local[1])
    if distance <= 0 or distance > max_distance_m:
        return None
    lon, lat = _to_lon_lat(crossing, local)
    return lon, lat, distance


@dataclass(frozen=True)
class UpstreamBranch:
    """One upstream river branch at a confluence node."""

    name: str
    dx: float
    dy: float
    waterway: str
    width_m: float


def upstream_branches(
    candidate: ConfluenceCandidate,
    ways_by_id: Mapping[int, WayRecord],
    coords: Mapping[int, tuple[float, float]],
) -> tuple[UpstreamBranch, UpstreamBranch] | None:
    """Return the two named upstream branches with width metadata."""
    node_id = candidate.node_id
    by_name: dict[str, UpstreamBranch] = {}
    for way_id in sorted(candidate.way_ids):
        way = ways_by_id.get(way_id)
        if way is None or way.name not in candidate.names or way.name in by_name:
            continue
        if len(way.node_refs) < 2:
            continue
        if way.node_refs[-1] == node_id:
            neighbor = way.node_refs[-2]
        elif way.node_refs[0] == node_id:
            # A way starting at the node is normally the downstream combined
            # river, not an upstream branch.
            continue
        else:
            try:
                index = way.node_refs.index(node_id)
            except ValueError:
                continue
            if index == 0 or index == len(way.node_refs) - 1:
                continue
            # Waterways are normally drawn downstream, so the previous node
            # is the upstream side of an interior confluence node.
            neighbor = way.node_refs[index - 1]
        neighbor_coord = coords.get(neighbor)
        if neighbor_coord is None:
            continue
        dx, dy, _distance = _local_vector((candidate.lon, candidate.lat), neighbor_coord)
        if dx == 0 and dy == 0:
            continue
        by_name[way.name] = UpstreamBranch(
            name=way.name,
            dx=dx,
            dy=dy,
            waterway=way.waterway,
            width_m=way.width_m,
        )

    if len(by_name) < 2:
        return None
    names = sorted(by_name)[:2]
    return by_name[names[0]], by_name[names[1]]


def upstream_vectors(
    candidate: ConfluenceCandidate,
    ways_by_id: Mapping[int, WayRecord],
    coords: Mapping[int, tuple[float, float]],
) -> tuple[tuple[float, float], tuple[float, float]] | None:
    """Return upstream vectors for the two named endpoint ways at a node."""
    branches = upstream_branches(candidate, ways_by_id, coords)
    if branches is None:
        return None
    return (branches[0].dx, branches[0].dy), (branches[1].dx, branches[1].dy)


def _cell(lon: float, lat: float) -> tuple[int, int]:
    return math.floor(lon / _GRID_DEG), math.floor(lat / _GRID_DEG)


def _build_grid(
    polygons: Sequence[list[tuple[float, float]]],
) -> dict[tuple[int, int], list[int]]:
    grid: dict[tuple[int, int], list[int]] = {}
    for index, coords in enumerate(polygons):
        lons = [point[0] for point in coords]
        lats = [point[1] for point in coords]
        min_cell_x, min_cell_y = _cell(min(lons), min(lats))
        max_cell_x, max_cell_y = _cell(max(lons), max(lats))
        for cell_x in range(min_cell_x, max_cell_x + 1):
            for cell_y in range(min_cell_y, max_cell_y + 1):
                grid.setdefault((cell_x, cell_y), []).append(index)
    return grid


def _nearby_polygons(
    grid: Mapping[tuple[int, int], list[int]],
    polygons: Sequence[list[tuple[float, float]]],
    lon: float,
    lat: float,
) -> list[list[tuple[float, float]]]:
    cell_x, cell_y = _cell(lon, lat)
    indexes: set[int] = set()
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            indexes.update(grid.get((cell_x + dx, cell_y + dy), ()))
    return [polygons[index] for index in indexes]


def _candidate_from_item(item: Mapping[str, Any]) -> ConfluenceCandidate:
    return ConfluenceCandidate(
        node_id=int(item["node_id"]),
        lon=float(item["lon"]),
        lat=float(item["lat"]),
        names=tuple(item["names"]),
        way_ids=tuple(int(way_id) for way_id in item["way_ids"]),
    )


def neighbor_nodes(
    candidates: Sequence[ConfluenceCandidate],
    ways_by_id: Mapping[int, WayRecord],
) -> set[int]:
    requested: set[int] = set()
    for candidate in candidates:
        for way_id in candidate.way_ids:
            way = ways_by_id.get(way_id)
            if way is None or len(way.node_refs) < 2:
                continue
            if way.node_refs[-1] == candidate.node_id:
                requested.add(way.node_refs[-2])
            elif way.node_refs[0] == candidate.node_id:
                continue
            else:
                try:
                    index = way.node_refs.index(candidate.node_id)
                except ValueError:
                    continue
                if 0 < index < len(way.node_refs) - 1:
                    requested.add(way.node_refs[index - 1])
    return requested


def build_bank_pins(
    pbf_path: Path,
    candidates: Sequence[ConfluenceCandidate],
    *,
    max_distance_m: float = 300.0,
    river_mouth_max_m: float = RIVER_MOUTH_MAX_M,
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    ways, _infra_nodes, polygons = read_bank_inputs(pbf_path)
    ways_by_id = {way.way_id: way for way in ways}
    ways_by_name_node: dict[tuple[str, int], list[WayRecord]] = {}
    for way in ways:
        for node_id in set(way.node_refs):
            ways_by_name_node.setdefault((way.name, node_id), []).append(way)

    requested = {candidate.node_id for candidate in candidates}
    requested.update(neighbor_nodes(candidates, ways_by_id))
    requested.update(node_id for way in ways for node_id in way.node_refs)
    for polygon in polygons:
        requested.update(polygon.node_refs)
    coords = read_node_coords(pbf_path, requested)

    polygon_coords: list[list[tuple[float, float]]] = []
    for polygon in polygons:
        points = [coords[node_id] for node_id in polygon.node_refs if node_id in coords]
        if len(points) >= 4:
            polygon_coords.append(points)
    grid = _build_grid(polygon_coords)

    rows: list[dict[str, Any]] = []
    stats: dict[str, Any] = {
        "total": len(candidates),
        "wedge_tip": 0,
        "synthetic_bank": 0,
        "river_mouth": 0,
        "crossing": 0,
        "no_upstream": 0,
        "no_water": 0,
        "outside_water": 0,
        "no_wedge": 0,
        "max_moved_m": 0.0,
        "sum_moved_m": 0.0,
    }
    for candidate in candidates:
        original = (candidate.lon, candidate.lat)
        pin = original
        pin_rule = "crossing"
        reason = ""
        moved_m = 0.0
        branches = upstream_branches(candidate, ways_by_id, coords)
        nearby = _nearby_polygons(grid, polygon_coords, candidate.lon, candidate.lat)
        if branches is None:
            reason = "no_upstream"
            stats["no_upstream"] += 1
        else:
            upstream_a = (branches[0].dx, branches[0].dy)
            upstream_b = (branches[1].dx, branches[1].dy)
            containing = containing_polygons(nearby, original) if nearby else []
            if containing:
                result = find_wedge_boundary_point(
                    containing,
                    crossing=original,
                    upstream_a=upstream_a,
                    upstream_b=upstream_b,
                    max_distance_m=max_distance_m,
                )
                if result is None:
                    mouth = find_river_mouth(
                        containing,
                        candidate=candidate,
                        ways_by_id=ways_by_id,
                        coords=coords,
                        crossing=original,
                        max_distance_m=river_mouth_max_m,
                        ways_by_name_node=ways_by_name_node,
                    )
                    if mouth is None:
                        reason = "no_wedge"
                        stats["no_wedge"] += 1
                    else:
                        pin = (mouth[0], mouth[1])
                        moved_m = mouth[2]
                        pin_rule = "river_mouth"
                        reason = "lake_mouth"
                        stats["river_mouth"] += 1
                else:
                    pin = (result[0], result[1])
                    moved_m = result[2]
                    pin_rule = "wedge_tip"
                    stats["wedge_tip"] += 1
            else:
                if nearby:
                    reason = "outside_water"
                    stats["outside_water"] += 1
                else:
                    reason = "no_water"
                    stats["no_water"] += 1
                synthetic = find_synthetic_bank_vertex(
                    crossing=original,
                    upstream_a=upstream_a,
                    upstream_b=upstream_b,
                    width_a_m=branches[0].width_m,
                    width_b_m=branches[1].width_m,
                    max_distance_m=max_distance_m,
                )
                if synthetic is not None:
                    pin = (synthetic[0], synthetic[1])
                    moved_m = synthetic[2]
                    pin_rule = "synthetic_bank"
                    stats["synthetic_bank"] += 1
        if pin_rule in ("wedge_tip", "synthetic_bank", "river_mouth"):
            stats["max_moved_m"] = max(stats["max_moved_m"], moved_m)
            stats["sum_moved_m"] += moved_m
        else:
            stats["crossing"] += 1
        rows.append(
            {
                "source_key": f"osm:node:{candidate.node_id}",
                "node_id": candidate.node_id,
                "names": list(candidate.names),
                "way_ids": list(candidate.way_ids),
                "original_lon": round(candidate.lon, 7),
                "original_lat": round(candidate.lat, 7),
                "pin_lon": round(pin[0], 7),
                "pin_lat": round(pin[1], 7),
                "moved_m": round(moved_m, 1),
                "pin_rule": pin_rule,
                "reason": reason,
            }
        )
    moved = stats["wedge_tip"] + stats["synthetic_bank"] + stats["river_mouth"]
    if moved:
        stats["avg_moved_m"] = round(stats["sum_moved_m"] / moved, 1)
    else:
        stats["avg_moved_m"] = 0.0
    stats["max_moved_m"] = round(stats["max_moved_m"], 1)
    stats["sum_moved_m"] = round(stats["sum_moved_m"], 1)
    stats["polygons"] = len(polygon_coords)
    stats["ways"] = len(ways)
    return rows, stats


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Dry-run A-B wedge bank pins from a Geofabrik PBF")
    parser.add_argument("--pbf", required=True, help="Path to the .osm.pbf file")
    parser.add_argument("--candidates", required=True, help="Candidate JSON from pbf_confluences")
    parser.add_argument("--out", required=True, help="Output JSON path")
    parser.add_argument("--max-distance-m", type=float, default=300.0)
    parser.add_argument("--river-mouth-max-m", type=float, default=RIVER_MOUTH_MAX_M)
    args = parser.parse_args(argv)

    payload = json.loads(Path(args.candidates).read_text(encoding="utf-8"))
    candidates = [_candidate_from_item(item) for item in payload.get("candidates", [])]
    rows, stats = build_bank_pins(
        Path(args.pbf),
        candidates,
        max_distance_m=args.max_distance_m,
        river_mouth_max_m=args.river_mouth_max_m,
    )
    output = {"stats": stats, "candidates": rows}
    Path(args.out).write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(stats, indent=2, ensure_ascii=False))
    printed = 0
    for row in rows:
        if row["pin_rule"] in ("wedge_tip", "synthetic_bank", "river_mouth"):
            print(
                f"{row['source_key']} {row['pin_rule']} {row['names']} "
                f"{row['original_lon']},{row['original_lat']} -> "
                f"{row['pin_lon']},{row['pin_lat']} ({row['moved_m']}m)"
            )
            printed += 1
            if printed >= 10:
                break
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
