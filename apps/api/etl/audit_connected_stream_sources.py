"""Read-only audit for the connected named-network stream source layer.

The audit answers five questions on a loaded database:

- are low-confidence stream rows published
- are published stream rows outside Czechia and Slovakia
- does a published stream row sit within 100 m of a same-name confluence
- do two stream rows sit within 100 m of each other
- does a stream row sit within 100 m of a real spring

It also prints the named-case table for Nitra, Mostenica, Handlovka, Kyjovka,
Vltava, and Revuca. The module never writes to the database.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from etl.ingest import haversine_m
from etl.load_pbf_stream_sources import point_in_cz_sk
from etl.stream_network import normalize_name

_DISTANCE_M = 100.0
_NAMED_CASES = ("Nitra", "Mostenica", "Handlovka", "Kyjovka", "Vltava", "Revuca")


@dataclass(frozen=True)
class StreamRow:
    """One stream source POI row used by the audit checks."""

    id: int
    name: str
    lon: float
    lat: float
    status: str
    source_confidence: str
    source_table: str = "pois"


@dataclass(frozen=True)
class SpringRow:
    """One published real spring row."""

    id: int
    name: str
    lon: float
    lat: float


@dataclass(frozen=True)
class ConfluenceRow:
    """One published confluence row with its member names."""

    id: int
    name: str
    lon: float
    lat: float
    names: tuple[str, ...]


def published_low_rows(streams: Sequence[StreamRow]) -> list[StreamRow]:
    """Return published stream rows whose source confidence is low."""
    return [row for row in streams if row.status == "published" and row.source_confidence == "low"]


def outside_cz_sk_rows(streams: Sequence[StreamRow]) -> list[StreamRow]:
    """Return published stream rows outside Czechia and Slovakia."""
    return [
        row for row in streams if row.status == "published" and not point_in_cz_sk(row.lon, row.lat)
    ]


def same_name_confluence_hits(
    streams: Sequence[StreamRow],
    confluences: Sequence[ConfluenceRow],
    radius_m: float = _DISTANCE_M,
) -> list[tuple[int, str, int, str, float]]:
    """Return published stream rows within ``radius_m`` of a same-name confluence."""
    hits: list[tuple[int, str, int, str, float]] = []
    for stream in streams:
        if stream.status != "published":
            continue
        key = normalize_name(stream.name)
        for confluence in confluences:
            names = {normalize_name(name) for name in confluence.names}
            names.discard("")
            if key not in names:
                continue
            distance = haversine_m(stream.lon, stream.lat, confluence.lon, confluence.lat)
            if distance <= radius_m:
                hits.append(
                    (
                        stream.id,
                        stream.name,
                        confluence.id,
                        confluence.name,
                        round(distance, 1),
                    )
                )
    return hits


def duplicate_pairs(
    streams: Sequence[StreamRow],
    radius_m: float = _DISTANCE_M,
) -> list[tuple[int, int, str, float]]:
    """Return published stream row pairs within ``radius_m`` of each other."""
    pairs: list[tuple[int, int, str, float]] = []
    published = [row for row in streams if row.status == "published"]
    for index, first in enumerate(published):
        for second in published[index + 1 :]:
            distance = haversine_m(first.lon, first.lat, second.lon, second.lat)
            if distance <= radius_m:
                pairs.append((first.id, second.id, first.name, round(distance, 1)))
    return pairs


def spring_hits(
    streams: Sequence[StreamRow],
    springs: Sequence[SpringRow],
    radius_m: float = _DISTANCE_M,
) -> list[tuple[int, str, int, str, float]]:
    """Return published stream rows within ``radius_m`` of a real spring."""
    hits: list[tuple[int, str, int, str, float]] = []
    for stream in streams:
        if stream.status != "published":
            continue
        for spring in springs:
            distance = haversine_m(stream.lon, stream.lat, spring.lon, spring.lat)
            if distance <= radius_m:
                hits.append(
                    (
                        stream.id,
                        stream.name,
                        spring.id,
                        spring.name,
                        round(distance, 1),
                    )
                )
    return hits


def named_cases(
    streams: Sequence[StreamRow],
) -> dict[str, list[dict[str, Any]]]:
    """Group stream rows by the fixed named-case list, keyed by normalized name."""
    keys = {normalize_name(name) for name in _NAMED_CASES}
    table: dict[str, list[dict[str, Any]]] = {name: [] for name in _NAMED_CASES}
    label_by_key = {normalize_name(name): name for name in _NAMED_CASES}
    for stream in streams:
        key = normalize_name(stream.name)
        if key not in keys:
            continue
        table[label_by_key[key]].append(
            {
                "id": stream.id,
                "name": stream.name,
                "status": stream.status,
                "source_confidence": stream.source_confidence,
                "lon": stream.lon,
                "lat": stream.lat,
                "table": stream.source_table,
            }
        )
    return table


def _names(metadata: object) -> tuple[str, ...]:
    """Read confluence member names from a JSON value or string payload."""
    payload: object = metadata
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except json.JSONDecodeError:
            payload = None
    if isinstance(payload, list | tuple):
        names = tuple(str(item).strip() for item in payload if str(item).strip())
        if names:
            return names
    return ()


async def _read_streams(session: AsyncSession) -> list[StreamRow]:
    result = await session.execute(
        text(
            "SELECT id, name, ST_X(geom::geometry), ST_Y(geom::geometry), status, "
            "COALESCE(metadata->>'source_confidence', '') "
            "FROM pois WHERE metadata->>'point_type'='stream_source'"
        )
    )
    return [
        StreamRow(
            id=int(row[0]),
            name=str(row[1] or ""),
            lon=float(row[2]),
            lat=float(row[3]),
            status=str(row[4] or ""),
            source_confidence=str(row[5] or ""),
        )
        for row in result.all()
    ]


async def _read_staging_streams(session: AsyncSession) -> list[StreamRow]:
    result = await session.execute(
        text(
            "SELECT id, name, ST_X(geom::geometry), ST_Y(geom::geometry), status, "
            "COALESCE(metadata->>'source_confidence', '') "
            "FROM staging_pois "
            "WHERE category_slug='pramen' AND metadata->>'point_type'='stream_source'"
        )
    )
    return [
        StreamRow(
            id=int(row[0]),
            name=str(row[1] or ""),
            lon=float(row[2]),
            lat=float(row[3]),
            status=str(row[4] or ""),
            source_confidence=str(row[5] or ""),
            source_table="staging_pois",
        )
        for row in result.all()
    ]


async def _read_springs(session: AsyncSession) -> list[SpringRow]:
    result = await session.execute(
        text(
            "SELECT id, name, ST_X(geom::geometry), ST_Y(geom::geometry) "
            "FROM pois "
            "WHERE category_id = (SELECT id FROM categories WHERE slug='pramen') "
            "AND status='published' "
            "AND COALESCE(metadata->>'point_type', 'spring') <> 'stream_source'"
        )
    )
    return [
        SpringRow(
            id=int(row[0]),
            name=str(row[1] or ""),
            lon=float(row[2]),
            lat=float(row[3]),
        )
        for row in result.all()
    ]


async def _read_confluences(session: AsyncSession) -> list[ConfluenceRow]:
    result = await session.execute(
        text(
            "SELECT id, name, ST_X(geom::geometry), ST_Y(geom::geometry), "
            "metadata->'names' "
            "FROM pois "
            "WHERE category_id = (SELECT id FROM categories WHERE slug='soutok') "
            "AND status='published'"
        )
    )
    return [
        ConfluenceRow(
            id=int(row[0]),
            name=str(row[1] or ""),
            lon=float(row[2]),
            lat=float(row[3]),
            names=_names(row[4]),
        )
        for row in result.all()
    ]


async def run_audit(session: AsyncSession) -> dict[str, Any]:
    """Run all five checks plus the named-case table, without writing."""
    streams = await _read_streams(session)
    staged = await _read_staging_streams(session)
    springs = await _read_springs(session)
    confluences = await _read_confluences(session)
    published = [row for row in streams if row.status == "published"]
    low_rows = published_low_rows(streams)
    outside = outside_cz_sk_rows(streams)
    confluence_hits = same_name_confluence_hits(published, confluences)
    duplicates = duplicate_pairs(published)
    springs_near = spring_hits(published, springs)
    return {
        "stream_rows": len(streams),
        "published_stream_rows": len(published),
        "published_low": {
            "count": len(low_rows),
            "rows": [
                {"id": row.id, "name": row.name, "lon": row.lon, "lat": row.lat} for row in low_rows
            ],
        },
        "outside_cz_sk": {
            "count": len(outside),
            "rows": [
                {"id": row.id, "name": row.name, "lon": row.lon, "lat": row.lat} for row in outside
            ],
        },
        "same_name_confluence": {
            "count": len(confluence_hits),
            "hits": confluence_hits,
        },
        "duplicates": {"count": len(duplicates), "hits": duplicates},
        "spring_proximity": {"count": len(springs_near), "hits": springs_near},
        "named_cases": named_cases([*streams, *staged]),
    }


def has_violation(report: dict[str, Any]) -> bool:
    """Return true when any hard check reports a violation."""
    return any(
        report[key]["count"] > 0
        for key in (
            "published_low",
            "outside_cz_sk",
            "same_name_confluence",
            "duplicates",
            "spring_proximity",
        )
    )


def _database_url(explicit: str | None) -> str:
    if explicit:
        return explicit
    url = os.getenv("DATABASE_URL", "")
    if url:
        return url
    from app.core.config import settings

    return settings.database_url


def main(argv: Sequence[str] | None = None) -> int:
    """Run the read-only audit and print a JSON report."""
    parser = argparse.ArgumentParser(
        description="Audit connected stream source rows without writing"
    )
    parser.add_argument("--database-url", default=None, help="Override DATABASE_URL")
    args = parser.parse_args(argv)

    async def _run() -> dict[str, Any]:
        from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

        engine = create_async_engine(_database_url(args.database_url), future=True)
        try:
            factory = async_sessionmaker(engine, expire_on_commit=False)
            async with factory() as session:
                return await run_audit(session)
        finally:
            await engine.dispose()

    report = asyncio.run(_run())
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 1 if has_violation(report) else 0


if __name__ == "__main__":
    raise SystemExit(main())
