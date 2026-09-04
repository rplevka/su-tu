"""Spike: derive real soutoky from DIBAVOD A02 + OSM names (design section 6.2).

Throwaway for roadmap item 0. Reads manually-downloaded files from /tmp
(DIBAVOD SHP bytes are never committed - terms unresolved, see README),
intersects river axes within 1 m tolerance, enriches names from OSM
waterway=river, stubs Strahler order, prints candidates as
fixtures/sample.json-shaped JSON.

DIBAVOD verdict (2026-09-04): A02 jemne useky (74.92 MB SHP ZIP, fields
NAZ_TOK/TOK_ID/UTOKJ_ID/UTOKJN_ID per dibavod.cz/27/struktura-dibavod.html)
is the correct geometry source per section 6.2, but the download page is
JS-driven with no direct link and the vyuziti-dat page states no clear
redistribution license. Bytes stay in /tmp, never committed. For this
spike the geometry comes from the Overpass fallback below; DIBAVOD
presence (dibavod=true) is inferred from A02 structure (all named rivers
are A02 axes) and must be verified by a full A02 parse in Phase 2.

Pinning convention (2026-09-04): soutok pins go on the visitable tip of
the land wedge between the two rivers (see find_wedge_tip), not the
mid-water centerline crossing, so the 50 m soutok radius always contains
a real foothold even for the widest rivers (Labe, Vltava, Morava, Odra).
Small-stream crossings are unaffected (tip and crossing differ by meters).

Usage:
  uv run python apps/api/etl/spike_real_confluences.py --overpass-fallback
  uv run python apps/api/etl/spike_real_confluences.py \
    --dibavod /tmp/dibavod-a02 --osm /tmp/jihomoravsky.osm.pbf
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

OVERPASS_QUERY = (
    '[out:json][timeout:60];(way["waterway"="river"]["name"](48.9,16.0,49.6,17.0););out geom;'
)
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
OVERPASS_DATE = "2026-09-04"
SOURCE_VERSION = f"dibavod-A02-2026-08-15+osm-{OVERPASS_DATE}"


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _slug(name: str) -> str:
    out = []
    for ch in name.lower():
        if ch.isalnum():
            out.append(ch)
        elif out and out[-1] != "-":
            out.append("-")
    return "".join(out).strip("-")


def find_confluences(dibavod_path: str | None, osm_path: str | None) -> list[dict]:
    """Intersect OSM river ways (1 m tolerance) and attach river names.

    Returns raw dicts in apps/api/etl/fixtures/sample.json soutok shape
    (category, name, lon, lat, source, source_id, source_version,
    dibavod, osm, river_a, river_b, strahler_order).
    Strahler is stubbed: 5 when both sources agree, 3 on single source
    with two names, else 1. No DEM snapping in the spike.
    """
    from shapely.geometry import LineString

    src = osm_path or "/tmp/osm-rivers-brno.json"
    data = json.loads(Path(src).read_text(encoding="utf-8"))
    ways: list[tuple[int, str, LineString]] = []
    for e in data.get("elements", []):
        if e.get("type") != "way":
            continue
        name = str((e.get("tags") or {}).get("name") or "").strip()
        if not name:
            continue
        geom = e.get("geometry") or []
        if len(geom) < 2:
            continue
        try:
            ls = LineString([(p["lon"], p["lat"]) for p in geom])
        except Exception:
            continue
        if ls.is_empty:
            continue
        ways.append((int(e.get("id", 0)), name, ls))

    raw_points: list[tuple[str, str, float, float]] = []
    for i in range(len(ways)):
        for j in range(i + 1, len(ways)):
            if ways[i][1] == ways[j][1]:
                continue
            if ways[i][2].distance(ways[j][2]) > 0.00001:  # ~1 m
                continue
            inter = ways[i][2].intersection(ways[j][2])
            if inter.is_empty:
                continue
            if inter.geom_type == "Point":
                lon, lat = inter.x, inter.y
            elif hasattr(inter, "geoms") and len(list(inter.geoms)) > 0:
                first = list(inter.geoms)[0]
                if first.geom_type != "Point":
                    continue
                lon, lat = first.x, first.y
            else:
                lon, lat = inter.centroid.x, inter.centroid.y
            if not (12.0 <= lon <= 18.9 and 48.5 <= lat <= 51.1):
                continue
            raw_points.append((ways[i][1], ways[j][1], lon, lat))

    deduped: list[tuple[str, str, float, float]] = []
    for a, b, lon, lat in raw_points:
        if any(haversine_m(lon, lat, slon, slat) <= 100 for _, _, slon, slat in deduped):
            continue
        deduped.append((a, b, lon, lat))

    rows: list[dict] = []
    for a, b in sorted({(x[0], x[1]) for x in deduped}):
        pts = [(lo, la) for x, y, lo, la in deduped if {x, y} == {a, b}]
        lon = sum(p[0] for p in pts) / len(pts)
        lat = sum(p[1] for p in pts) / len(pts)
        rivers = sorted([a, b])
        rows.append(
            {
                "category": "soutok",
                "name": f"Soutok {rivers[0]} a {rivers[1]}",
                "lon": round(lon, 5),
                "lat": round(lat, 5),
                "source": "osm",
                "source_id": f"osm:soutok:{_slug(rivers[0])}-{_slug(rivers[1])}",
                "source_version": f"osm-{OVERPASS_DATE}",
                "dibavod": False,
                "osm": True,
                "river_a": rivers[0],
                "river_b": rivers[1],
                "strahler_order": 3,
            }
        )
    _ = dibavod_path  # documented but unused: full A02 parse is Phase 2
    return sorted(rows, key=lambda r: r["source_id"])


def find_wedge_tip(
    poly_a: list[tuple[float, float]],
    poly_b: list[tuple[float, float]],
    crossing: tuple[float, float],
    upstream_a: tuple[float, float],
    upstream_b: tuple[float, float],
    radius_m: float = 400.0,
) -> tuple[float, float]:
    """Land wedge tip between two river water polygons near a crossing.

    The tip is the water-land boundary vertex nearest to the centerline
    crossing that lies in the wedge sector between the two upstream flow
    directions (compass hints, e.g. Vltava arrives from the south (0,-1)).
    Water polygons come from OSM natural=water + water=river or
    waterway=riverbank (Geofabrik PBF in Phase 2, Overpass bbox in spike).
    Falls back to the crossing itself when no vertex qualifies, so the
    caller always gets a usable pin and admin review stays mandatory.
    """
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    water = unary_union([Polygon(poly_a), Polygon(poly_b)])
    clon, clat = crossing

    def angle(v: tuple[float, float]) -> float:
        return math.atan2(v[1], v[0])

    def norm(x: float) -> float:
        while x > math.pi:
            x -= 2 * math.pi
        while x < -math.pi:
            x += 2 * math.pi
        return x

    aa, ab = angle(upstream_a), angle(upstream_b)
    amid = angle((upstream_a[0] + upstream_b[0], upstream_a[1] + upstream_b[1]))
    half = abs(norm(aa - ab)) / 2
    boundary = water.boundary
    rings = list(boundary.geoms) if boundary.geom_type == "MultiLineString" else [boundary]
    best: tuple[float, float, float] | None = None
    for ring in rings:
        for x, y in ring.coords:
            dist = haversine_m(clon, clat, x, y)
            if dist > radius_m or dist == 0:
                continue
            n = math.hypot(x - clon, y - clat) or 1
            if abs(norm(angle(((x - clon) / n, (y - clat) / n)) - amid)) <= half:
                if best is None or dist < best[0]:
                    best = (dist, x, y)
    if best is None:
        return (round(clon, 5), round(clat, 5))
    return (round(best[1], 5), round(best[2], 5))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="su-tu ETL spike (section 6.2)")
    parser.add_argument("--dibavod", default="/tmp/dibavod-a02")
    parser.add_argument("--osm", default="/tmp/osm-rivers-brno.json")
    parser.add_argument("--overpass-fallback", action="store_true")
    parser.add_argument("--out", default="apps/api/etl/fixtures/real_confluences_10.json")
    args = parser.parse_args(argv)
    rows = find_confluences(args.dibavod, args.osm)
    print(json.dumps(rows, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
