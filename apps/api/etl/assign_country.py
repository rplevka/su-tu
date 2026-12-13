"""Assign physical country metadata to every POI."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from collections.abc import Sequence
from pathlib import Path

from shapely.geometry import Point
from shapely.geometry.base import BaseGeometry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from etl.country_boundaries import load_boundary

_FIXTURES = Path(__file__).resolve().parent / "fixtures"
_CZECH_BOUNDARY = _FIXTURES / "czechia_boundary.geojson"
_SLOVAK_BOUNDARY = _FIXTURES / "slovakia_boundary.geojson"


def country_for_point(
    czech: BaseGeometry,
    slovak: BaseGeometry,
    lon: float,
    lat: float,
) -> str | None:
    """Return CZ, SK, or None by physical location. Czech wins on overlap."""
    point = Point(lon, lat)
    if czech.covers(point):
        return "CZ"
    if slovak.covers(point):
        return "SK"
    return None


async def assign_country(
    session: AsyncSession,
    *,
    dry_run: bool = False,
) -> dict[str, int]:
    """Set metadata.country on every POI and return counts."""
    czech = load_boundary(_CZECH_BOUNDARY)
    slovak = load_boundary(_SLOVAK_BOUNDARY)
    result = await session.execute(
        text(
            "SELECT id, ST_X(geom::geometry), ST_Y(geom::geometry), metadata FROM pois ORDER BY id"
        )
    )
    rows = result.all()
    changed: list[dict[str, object]] = []
    counts = {"CZ": 0, "SK": 0, "null": 0}
    for row in rows:
        country = country_for_point(czech, slovak, float(row[1]), float(row[2]))
        counts[country or "null"] += 1
        metadata = dict(row[3] or {})
        if "country" not in metadata or metadata.get("country") != country:
            metadata["country"] = country
            changed.append(
                {
                    "id": int(row[0]),
                    "meta": json.dumps(metadata, ensure_ascii=False),
                }
            )
    if changed and not dry_run:
        await session.execute(
            text("UPDATE pois SET metadata=CAST(:meta AS jsonb), updated_at=now() WHERE id=:id"),
            changed,
        )
        await session.commit()
    return {
        "total": len(rows),
        "changed": len(changed),
        "cz": counts["CZ"],
        "sk": counts["SK"],
        "null": counts["null"],
    }


def _database_url(explicit: str | None) -> str:
    if explicit:
        return explicit
    url = os.getenv("DATABASE_URL", "")
    if url:
        return url
    from app.core.config import settings

    return settings.database_url


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Assign physical country metadata to POIs")
    parser.add_argument("--database-url", default=None, help="Override DATABASE_URL")
    parser.add_argument("--dry-run", action="store_true", help="Count changes only")
    args = parser.parse_args(argv)

    async def _run() -> dict[str, int]:
        from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

        engine = create_async_engine(_database_url(args.database_url), future=True)
        try:
            factory = async_sessionmaker(engine, expire_on_commit=False)
            async with factory() as session:
                return await assign_country(session, dry_run=args.dry_run)
        finally:
            await engine.dispose()

    result = asyncio.run(_run())
    print(
        f"[assign-country] total={result['total']} changed={result['changed']} "
        f"cz={result['cz']} sk={result['sk']} null={result['null']} "
        f"dry_run={args.dry_run}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
