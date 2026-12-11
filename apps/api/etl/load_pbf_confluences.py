"""Load PBF named-waterway candidates into published POIs.

The input is the JSON produced by etl.pbf_confluences. The loader reuses
the published-POI path from launch_volume: idempotent on (source,
source_id), 100 m nearby skip, and no deletes.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from pathlib import Path
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from etl.ingest import haversine_m
from etl.launch_volume import LaunchCandidate, apply_launch_to_pois
from etl.pbf_confluences import rows_from_payload


def read_rows(path: Path, source_version: str) -> list[dict[str, Any]]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    return rows_from_payload(payload, source_version=source_version)


def rows_to_candidates(rows: list[dict[str, Any]]) -> list[LaunchCandidate]:
    return [LaunchCandidate(**row) for row in rows]


async def _existing_soutoky(
    session: AsyncSession,
) -> list[tuple[str | None, float, float]]:
    result = await session.execute(
        text(
            "SELECT source_id, ST_X(geom::geometry), ST_Y(geom::geometry) "
            "FROM pois "
            "WHERE category_id = (SELECT id FROM categories WHERE slug='soutok') "
            "AND status='published'"
        )
    )
    return [(row[0], float(row[1]), float(row[2])) for row in result.all()]


async def load_confluence_rows(
    session: AsyncSession,
    rows: list[LaunchCandidate],
) -> dict[str, int]:
    """Load confluences without overwriting any existing row within 100 m."""
    existing = await _existing_soutoky(session)
    existing_ids = {source_id for source_id, _lon, _lat in existing}
    kept: list[LaunchCandidate] = []
    skipped_existing_nearby = 0
    for row in rows:
        if row.source_id in existing_ids:
            kept.append(row)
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
    stats["total"] = len(rows)
    return stats


async def load_rows(session: Any, rows: list[dict[str, Any]]) -> dict[str, int]:
    return await load_confluence_rows(session, rows_to_candidates(rows))


async def load_file(
    session: Any,
    path: Path,
    *,
    source_version: str,
) -> dict[str, int]:
    return await load_rows(session, read_rows(path, source_version))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Load PBF named-waterway candidates into published POIs"
    )
    parser.add_argument("--json", required=True, help="Path to the PBF candidates JSON")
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
    rows = read_rows(path, args.source_version)
    if args.dry_run:
        print(f"[pbf-load] dry-run rows={len(rows)}")
        return 0

    async def _run() -> dict[str, int]:
        from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

        url = args.database_url or os.getenv("DATABASE_URL", "")
        if not url:
            from app.core.config import settings

            url = settings.database_url
        engine = create_async_engine(url, future=True)
        try:
            factory = async_sessionmaker(engine, expire_on_commit=False)
            async with factory() as session:
                return await load_rows(session, rows)
        finally:
            await engine.dispose()

    result = asyncio.run(_run())
    print(
        f"[pbf-load] inserted={result['inserted']} "
        f"skipped_exists={result['skipped_exists']} "
        f"skipped_nearby={result['skipped_nearby']} updated={result['updated']} "
        f"total={result['total']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
