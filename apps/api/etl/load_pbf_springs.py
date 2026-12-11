"""Filter OSM springs and map them to published POI rows.

The PBF fixture keeps every spring node. This module applies the import gate,
builds metadata from OSM tags, and hands ``LaunchCandidate`` rows to the
existing idempotent published-POI loader.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from etl.ingest import haversine_m
from etl.launch_volume import LaunchCandidate, apply_launch_to_pois

_PRIVATE_ACCESS_VALUES = {"private", "no"}
_SPRING_TYPES = {"spring_box": "spring_box", "water_well": "well"}


def spring_name(tags: Mapping[str, str]) -> str:
    """Return the primary name, falling back to the Czech name."""
    return str(tags.get("name") or "").strip() or str(tags.get("name:cs") or "").strip()


def is_importable_spring(tags: Mapping[str, str]) -> bool:
    """Apply the named, public, non-seasonal import gate."""
    if tags.get("natural") != "spring" and tags.get("man_made") != "spring":
        return False
    if not spring_name(tags):
        return False
    seasonal = str(tags.get("seasonal") or "").strip().lower()
    if seasonal and seasonal not in {"no", "none"}:
        return False
    if str(tags.get("intermittent") or "").strip().lower() == "yes":
        return False
    if str(tags.get("permanence") or "").strip().lower() in {"seasonal", "intermittent"}:
        return False
    if str(tags.get("access") or "").strip().lower() in _PRIVATE_ACCESS_VALUES:
        return False
    if str(tags.get("disused") or "").strip().lower() == "yes":
        return False
    if str(tags.get("abandoned") or "").strip().lower() == "yes":
        return False
    return True


def _parse_elevation(raw: Any) -> int | None:
    if raw is None:
        return None
    try:
        value = int(float(str(raw).strip()))
    except (TypeError, ValueError):
        return None
    if 0 <= value <= 9000:
        return value
    return None


def spring_metadata(tags: Mapping[str, str], node_id: int) -> dict[str, Any]:
    """Map selected OSM tags to POI metadata."""
    man_made = str(tags.get("man_made") or "").strip()
    metadata: dict[str, Any] = {
        "permanence": "perennial",
        "spring_type": _SPRING_TYPES.get(man_made, "spring"),
        "osm_node_id": node_id,
        "requires_review": False,
    }
    for key in (
        "drinking_water",
        "access",
        "water_characteristic",
        "wikidata",
        "wikipedia",
        "website",
    ):
        value = str(tags.get(key) or "").strip()
        if value:
            metadata[key] = value
    elevation = _parse_elevation(tags.get("ele"))
    if elevation is not None:
        metadata["elevation_m"] = elevation
    return metadata


def spring_to_row(
    item: Mapping[str, Any],
    *,
    source_version: str,
) -> LaunchCandidate | None:
    """Map one fixture candidate to a publishable POI row."""
    try:
        node_id = int(item["node_id"])
        lon = float(item["lon"])
        lat = float(item["lat"])
    except (KeyError, TypeError, ValueError):
        return None
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return None
    tags = item.get("tags")
    if not isinstance(tags, Mapping):
        return None
    if not is_importable_spring(tags):
        return None
    name = spring_name(tags)
    return LaunchCandidate(
        category_slug="pramen",
        slug=f"pramen-osm-{node_id}",
        name=name,
        lon=lon,
        lat=lat,
        source="osm",
        source_id=f"osm:node:{node_id}",
        source_version=source_version,
        confidence="medium",
        metadata=spring_metadata(tags, node_id),
    )


def rows_from_payload(
    payload: Mapping[str, Any],
    *,
    source_version: str,
) -> list[LaunchCandidate]:
    """Convert a spring fixture payload into publishable rows."""
    rows: list[LaunchCandidate] = []
    for item in payload.get("candidates", []):
        row = spring_to_row(item, source_version=source_version)
        if row is not None:
            rows.append(row)
    return rows


async def _seed_points(session: AsyncSession) -> list[tuple[float, float]]:
    result = await session.execute(
        text(
            "SELECT ST_X(geom::geometry), ST_Y(geom::geometry) "
            "FROM pois "
            "WHERE category_id = (SELECT id FROM categories WHERE slug='pramen') "
            "AND slug IN ('pramen-labe','pramen-vltava','pramen-moravy')"
        )
    )
    return [(float(row[0]), float(row[1])) for row in result.all()]


async def _existing_prameny(
    session: AsyncSession,
) -> list[tuple[str | None, float, float]]:
    result = await session.execute(
        text(
            "SELECT source_id, ST_X(geom::geometry), ST_Y(geom::geometry) "
            "FROM pois "
            "WHERE category_id = (SELECT id FROM categories WHERE slug='pramen') "
            "AND status='published'"
        )
    )
    return [(row[0], float(row[1]), float(row[2])) for row in result.all()]


async def load_rows(
    session: AsyncSession,
    rows: list[LaunchCandidate],
    *,
    seed_radius_m: float = 1000.0,
) -> dict[str, int]:
    """Load spring rows, protecting seeds and every existing pramen within 100 m."""
    seeds = await _seed_points(session)
    existing = await _existing_prameny(session)
    existing_ids = {source_id for source_id, _lon, _lat in existing}
    kept: list[LaunchCandidate] = []
    skipped_seed_nearby = 0
    skipped_existing_nearby = 0
    for row in rows:
        if row.source_id in existing_ids:
            kept.append(row)
            continue
        if any(
            haversine_m(row.lon, row.lat, seed_lon, seed_lat) <= seed_radius_m
            for seed_lon, seed_lat in seeds
        ):
            skipped_seed_nearby += 1
            continue
        if any(
            haversine_m(row.lon, row.lat, existing_lon, existing_lat) <= 100.0
            for _source_id, existing_lon, existing_lat in existing
        ):
            skipped_existing_nearby += 1
            continue
        kept.append(row)
    stats = await apply_launch_to_pois(kept, session)
    stats["skipped_nearby"] += skipped_existing_nearby
    stats["skipped_seed_nearby"] = skipped_seed_nearby
    stats["total"] = len(rows)
    return stats


async def load_file(
    session: AsyncSession,
    path: Path,
    *,
    source_version: str,
) -> dict[str, int]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    rows = rows_from_payload(payload, source_version=source_version)
    return await load_rows(session, rows)


def _database_url(explicit: str | None) -> str:
    if explicit:
        return explicit
    url = os.getenv("DATABASE_URL", "")
    if url:
        return url
    from app.core.config import settings

    return settings.database_url


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Load OSM spring candidates into published POIs")
    parser.add_argument("--json", required=True, help="Path to the spring candidates JSON")
    parser.add_argument(
        "--source-version",
        default="osm-pbf",
        help="Source version recorded on loaded POIs",
    )
    parser.add_argument("--database-url", default=None, help="Override DATABASE_URL")
    parser.add_argument("--dry-run", action="store_true", help="Read and validate only")
    args = parser.parse_args(argv)

    path = Path(args.json)
    if not path.is_file():
        print(f"JSON not found: {path}")
        return 2
    payload = json.loads(path.read_text(encoding="utf-8"))
    rows = rows_from_payload(payload, source_version=args.source_version)
    if args.dry_run:
        print(f"[spring-load] dry-run rows={len(rows)}")
        return 0

    async def _run() -> dict[str, int]:
        from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

        engine = create_async_engine(_database_url(args.database_url), future=True)
        try:
            factory = async_sessionmaker(engine, expire_on_commit=False)
            async with factory() as session:
                return await load_rows(session, rows)
        finally:
            await engine.dispose()

    result = asyncio.run(_run())
    print(
        f"[spring-load] inserted={result['inserted']} "
        f"skipped_exists={result['skipped_exists']} "
        f"skipped_nearby={result['skipped_nearby']} "
        f"skipped_seed_nearby={result['skipped_seed_nearby']} "
        f"updated={result['updated']} total={result['total']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
