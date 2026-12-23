"""Map stream source fixtures to pramen POI rows."""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import re
import unicodedata
from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence
from functools import lru_cache
from pathlib import Path
from typing import Any

from shapely.geometry import Point
from shapely.geometry.base import BaseGeometry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from etl.country_boundaries import load_boundary
from etl.ingest import haversine_m
from etl.launch_volume import LaunchCandidate
from etl.load_pbf_springs import load_rows

_FIXTURES = Path(__file__).resolve().parent / "fixtures"
_CZECH_BOUNDARY = _FIXTURES / "czechia_boundary.geojson"
_SLOVAK_BOUNDARY = _FIXTURES / "slovakia_boundary.geojson"
_STREAM_DEDUP_RADIUS_M = 100.0


@lru_cache(maxsize=1)
def _country_boundaries() -> tuple[BaseGeometry, BaseGeometry]:
    """Load CZ and SK boundary polygons once per process."""
    return load_boundary(_CZECH_BOUNDARY), load_boundary(_SLOVAK_BOUNDARY)


def point_in_cz_sk(lon: float, lat: float) -> bool:
    """Return true when the point is covered by Czechia or Slovakia."""
    point = Point(lon, lat)
    return any(boundary.covers(point) for boundary in _country_boundaries())


def stream_source_name(tags: Mapping[str, str], fallback: str) -> str:
    """Prefer the Czech name, then the fixture name."""
    return (
        str(tags.get("name:cs") or "").strip()
        or str(fallback or "").strip()
        or str(tags.get("name") or "").strip()
    )


def normalize_water_name(name: str) -> str:
    """Lowercase, strip diacritics and common spring prefixes."""
    value = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    value = re.sub(r"[^a-z0-9]+", " ", value).strip()
    for prefix in (
        "pramen rieky ",
        "pramen reky ",
        "pramen ",
        "studanka ",
        "studna ",
        "source ",
        "spring ",
    ):
        if value.startswith(prefix):
            value = value[len(prefix) :].strip()
    return value


_STREAM_TYPES = {
    "potok",
    "potucek",
    "jarok",
    "jarek",
    "kanal",
    "nahon",
    "zleb",
    "rieka",
    "river",
    "stream",
    "bystrina",
}
_SPRING_TYPES = {
    "pramen",
    "prameny",
    "studanka",
    "studna",
    "studnicka",
    "vyvieracka",
    "kyselka",
    "vodarna",
    "prameniste",
    "pramenist",
    "zdroj",
    "spring",
    "source",
}
_RIVER_NAME_TOKENS = {"rieky", "reky", "řeky", "river", "zdrojnice"}
_GENERIC_NAME_TOKENS = (
    _STREAM_TYPES | _SPRING_TYPES | _RIVER_NAME_TOKENS | {"voda", "les", "poli", "pole"}
)
_GRID_CELL_DEG = 0.1
_GRID_CELL_M = 7000.0
_STREAM_SPRING_RADIUS_M = 5000.0
_RIVER_SPRING_RADIUS_M = 15000.0
_RIVER_SOURCE_RADIUS_M = 30000.0
_NAME_SUFFIXES = (
    "eho",
    "oveho",
    "niho",
    "ho",
    "ova",
    "ovy",
    "ove",
    "ou",
    "y",
    "a",
    "e",
    "i",
    "u",
    "em",
    "ami",
    "ach",
    "ech",
)


def _name_tokens(name: str) -> list[str]:
    value = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", value).strip().split()


def _stream_types(name: str) -> tuple[str, ...]:
    return tuple(sorted(set(_name_tokens(name)) & _STREAM_TYPES))


def _name_stem(token: str) -> str:
    for suffix in sorted(_NAME_SUFFIXES, key=len, reverse=True):
        if len(token) >= len(suffix) + 2 and token.endswith(suffix):
            return token[: -len(suffix)]
    return token


def _name_head(name: str) -> str:
    tokens = [token for token in _name_tokens(name) if token not in _GENERIC_NAME_TOKENS]
    if not tokens:
        return ""
    return _name_stem(tokens[-1])


def _significant_stems(name: str) -> frozenset[str]:
    return frozenset(
        _name_stem(token) for token in _name_tokens(name) if token not in _GENERIC_NAME_TOKENS
    )


def water_names_match(first: str, second: str) -> bool:
    """Match a stream name to a spring name by significant head root."""
    first_types = _stream_types(first)
    second_types = _stream_types(second)
    if first_types and second_types and first_types != second_types:
        return False
    first_head = _name_head(first)
    second_head = _name_head(second)
    if not first_head or not second_head:
        return False
    if first_head == second_head:
        return True
    return (
        len(first_head) >= 3
        and len(second_head) >= 3
        and (first_head.startswith(second_head) or second_head.startswith(first_head))
    )


def river_names_match(first: str, second: str) -> bool:
    """Match a river to a spring only when all significant name stems agree."""
    if not water_names_match(first, second):
        return False
    first_stems = _significant_stems(first)
    return bool(first_stems) and first_stems == _significant_stems(second)


def spring_marks_river_source(name: str) -> bool:
    """True when the spring name explicitly says it is the source of a river."""
    return bool(set(_name_tokens(name)) & _RIVER_NAME_TOKENS)


def _normalize_source_confidence(value: object) -> str:
    """Return high, medium, or low; missing and unknown values are low."""
    normalized = str(value or "").strip().lower()
    return normalized if normalized in {"high", "medium"} else "low"


def _int_or_none(value: object) -> int | None:
    if value is None:
        return None
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value) if math.isfinite(value) else None
    if isinstance(value, str):
        try:
            return int(value.strip())
        except ValueError:
            return None
    return None


def _int_or_zero(value: object) -> int:
    parsed = _int_or_none(value)
    return parsed if parsed is not None else 0


def _float_or_zero(value: object) -> float:
    if isinstance(value, bool):
        return float(value)
    if isinstance(value, int | float):
        parsed = float(value)
    elif isinstance(value, str):
        try:
            parsed = float(value)
        except ValueError:
            return 0.0
    else:
        return 0.0
    return parsed if math.isfinite(parsed) else 0.0


def stream_source_metadata(source: Mapping[str, Any]) -> dict[str, Any]:
    """Build the pramen metadata for an inferred stream source."""
    tags = source.get("tags") or {}
    if not isinstance(tags, Mapping):
        tags = {}
    relation_id = _int_or_none(source.get("relation_id"))
    component_way_id = _int_or_none(source.get("component_way_id"))
    metadata: dict[str, Any] = {
        "point_type": "stream_source",
        "spring_type": "stream_source",
        "requires_review": True,
        "waterway": str(source.get("waterway") or ""),
        "osm_node_id": int(source["node_id"]),
        "osm_way_id": int(source["way_id"]),
        "member_role": str(source.get("member_role") or ""),
        "name": str(tags.get("name") or source.get("name") or "").strip(),
        "source_method": "connected_named_network",
        "source_confidence": _normalize_source_confidence(source.get("source_confidence")),
        "anchor_confluence_id": _int_or_none(source.get("anchor_confluence_id")),
        "gap_snapped_m": _float_or_zero(source.get("gap_snapped_m")),
        "lake_bridge_m": _float_or_zero(source.get("lake_bridge_m")),
        "branch_count": _int_or_zero(source.get("branch_count")),
        "unnamed_continuation": bool(source.get("unnamed_continuation") or False),
        "unnamed_length_m": _float_or_zero(source.get("unnamed_length_m")),
    }
    if relation_id is not None:
        metadata["osm_relation_id"] = relation_id
    if component_way_id is not None:
        metadata["osm_component_way_id"] = component_way_id
    czech_name = str(tags.get("name:cs") or "").strip()
    if czech_name and czech_name != metadata["name"]:
        metadata["name:cs"] = czech_name
    for key in ("wikidata", "dibavod:id", "wikipedia"):
        value = str(tags.get(key) or "").strip()
        if value:
            metadata[key] = value
    return metadata


def _stream_source_id(item: Mapping[str, Any]) -> str | None:
    """Return the explicit fixture source id or derive one from relation_id."""
    explicit = item.get("source_id")
    if isinstance(explicit, str) and explicit.strip():
        return explicit.strip()
    relation_id = _int_or_none(item.get("relation_id"))
    if relation_id is None:
        return None
    return f"osm:relation:{relation_id}"


def stream_source_to_row(
    item: Mapping[str, Any],
    *,
    source_version: str,
) -> LaunchCandidate | None:
    """Map one fixture candidate to a pramen row with mapped POI confidence."""
    try:
        node_id = int(item["node_id"])
        way_id = int(item["way_id"])
        lon = float(item["lon"])
        lat = float(item["lat"])
    except (KeyError, TypeError, ValueError):
        return None
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return None
    source_id = _stream_source_id(item)
    if source_id is None:
        return None
    relation_id = _int_or_none(item.get("relation_id"))
    tags = item.get("tags")
    if not isinstance(tags, Mapping):
        return None
    name = stream_source_name(tags, str(item.get("name") or ""))
    if not name:
        return None
    source_confidence = _normalize_source_confidence(item.get("source_confidence"))
    confidence = "medium" if source_confidence == "high" else "low"
    source = {**item, "node_id": node_id, "way_id": way_id}
    if relation_id is not None:
        source["relation_id"] = relation_id
        slug = f"pramen-stream-{relation_id}"
    else:
        slug = f"pramen-stream-{source_id.replace(':', '-')}"
    return LaunchCandidate(
        category_slug="pramen",
        slug=slug,
        name=name,
        lon=lon,
        lat=lat,
        source="osm",
        source_id=source_id,
        source_version=source_version,
        confidence=confidence,
        metadata=stream_source_metadata(source),
    )


def rows_from_payload(
    payload: Mapping[str, Any],
    *,
    source_version: str,
) -> list[LaunchCandidate]:
    """Convert a stream source fixture payload into publishable rows."""
    rows: list[LaunchCandidate] = []
    for item in payload.get("candidates", []):
        row = stream_source_to_row(item, source_version=source_version)
        if row is not None:
            rows.append(row)
    return rows


async def _existing_stream_names(session: AsyncSession) -> list[str]:
    result = await session.execute(
        text(
            "SELECT name FROM pois "
            "WHERE category_id = (SELECT id FROM categories WHERE slug='pramen') "
            "AND metadata->>'point_type' = 'stream_source'"
        )
    )
    return [str(row[0]) for row in result.all()]


async def _existing_springs(
    session: AsyncSession,
) -> list[tuple[str, float, float]]:
    result = await session.execute(
        text(
            "SELECT name, ST_X(geom::geometry), ST_Y(geom::geometry) "
            "FROM pois "
            "WHERE category_id = (SELECT id FROM categories WHERE slug='pramen') "
            "AND status='published' "
            "AND COALESCE(metadata->>'point_type', 'spring') <> 'stream_source'"
        )
    )
    return [(str(row[0]), float(row[1]), float(row[2])) for row in result.all()]


def _spring_within_m(
    row: LaunchCandidate,
    springs: Sequence[tuple[str, float, float]],
    radius_m: float = _STREAM_DEDUP_RADIUS_M,
) -> bool:
    """Return true when any published spring sits within ``radius_m``."""
    return any(
        haversine_m(row.lon, row.lat, spring_lon, spring_lat) <= radius_m
        for _name, spring_lon, spring_lat in springs
    )


def _stream_relation_id(row: LaunchCandidate) -> int | None:
    """Return the relation id for relation-backed rows, otherwise None."""
    parsed = _int_or_none(row.metadata.get("osm_relation_id"))
    if parsed is not None:
        return parsed
    if row.source_id.startswith("osm:relation:"):
        return _int_or_none(row.source_id.rsplit(":", 1)[-1])
    return None


def _stream_numeric_id(row: LaunchCandidate) -> int:
    """Return a sortable numeric id from the source id."""
    relation_id = _stream_relation_id(row)
    if relation_id is not None:
        return relation_id
    tail = row.source_id.rsplit(":", 1)[-1]
    parsed = _int_or_none(tail)
    return parsed if parsed is not None else 2**63 - 1


def _dedup_order(row: LaunchCandidate) -> tuple[int, int, int]:
    """Sort publishable rows by confidence, relation before way, then lower id."""
    confidence = _normalize_source_confidence(row.metadata.get("source_confidence"))
    rank = 2 if confidence == "high" else 1
    kind_rank = 0 if _stream_relation_id(row) is not None else 1
    return (-rank, kind_rank, _stream_numeric_id(row))


def _dedup_publishable_rows(
    rows: Sequence[LaunchCandidate],
) -> tuple[list[LaunchCandidate], list[LaunchCandidate]]:
    """Keep one row per 100 m cluster and record the losing relation ids.

    The keeper is the highest source confidence, then a relation-backed source,
    then the lower numeric id.
    """
    kept: list[LaunchCandidate] = []
    losers: list[LaunchCandidate] = []
    for row in sorted(rows, key=_dedup_order):
        keeper = next(
            (
                candidate
                for candidate in kept
                if haversine_m(row.lon, row.lat, candidate.lon, candidate.lat)
                <= _STREAM_DEDUP_RADIUS_M
            ),
            None,
        )
        if keeper is None:
            kept.append(row)
            continue
        relation_id = _stream_relation_id(row)
        if relation_id is not None:
            candidate_ids = keeper.metadata.setdefault("candidate_relation_ids", [])
            if relation_id not in candidate_ids:
                candidate_ids.append(relation_id)
        losers.append(row)
    return kept, losers


async def _stage_low_confidence_rows(
    session: AsyncSession,
    rows: list[LaunchCandidate],
) -> int:
    """Replace pending staged rows, keeping approved and rejected decisions."""
    staged = 0
    for row in rows:
        decided = await session.scalar(
            text(
                "SELECT 1 FROM staging_pois "
                "WHERE source=:source AND source_id=:source_id "
                "AND reason='low_confidence_stream_source' "
                "AND status <> 'pending' LIMIT 1"
            ),
            {"source": row.source, "source_id": row.source_id},
        )
        if decided is not None:
            continue
        await session.execute(
            text(
                "DELETE FROM staging_pois "
                "WHERE source_id=:source_id AND reason='low_confidence_stream_source' "
                "AND status='pending'"
            ),
            {"source_id": row.source_id},
        )
        await session.execute(
            text(
                "INSERT INTO staging_pois (category_slug, name, geom, source, "
                "source_id, source_version, confidence, metadata, status, reason) "
                "VALUES (:category_slug, :name, ST_GeogFromText(:wkt), :source, "
                ":source_id, :source_version, 'low', CAST(:metadata AS jsonb), "
                "'pending', 'low_confidence_stream_source')"
            ),
            {
                "category_slug": row.category_slug,
                "name": row.name,
                "wkt": f"SRID=4326;POINT({row.lon} {row.lat})",
                "source": row.source,
                "source_id": row.source_id,
                "source_version": row.source_version,
                "metadata": json.dumps(row.metadata),
            },
        )
        staged += 1
    return staged


async def _refresh_publishable_rows(
    session: AsyncSession,
    rows: list[LaunchCandidate],
) -> int:
    """Refresh existing stream rows and republish them with new metadata.

    Rows an admin hid stay hidden, so a refresh never revives a moderation
    decision.
    """
    refreshed = 0
    for row in rows:
        result = await session.execute(
            text(
                "UPDATE pois SET name=:name, geom=ST_GeogFromText(:wkt), "
                "source_version=:source_version, confidence=:confidence, "
                "metadata=CAST(:metadata AS jsonb), status='published', "
                "updated_at=now() "
                "WHERE source=:source AND source_id=:source_id "
                "AND metadata->>'point_type'='stream_source' "
                "AND COALESCE(metadata->>'hidden_by_admin', 'false') <> 'true'"
            ),
            {
                "name": row.name,
                "wkt": f"SRID=4326;POINT({row.lon} {row.lat})",
                "source_version": row.source_version,
                "confidence": row.confidence,
                "metadata": json.dumps(row.metadata),
                "source": row.source,
                "source_id": row.source_id,
            },
        )
        refreshed += int(getattr(result, "rowcount", 0) or 0)
    return refreshed


def _spring_match(
    row: LaunchCandidate,
    grid: Mapping[tuple[int, int], list[tuple[str, float, float]]],
    radius_m: float,
    stream_radius_m: float,
    stem_counts: Mapping[str, int],
) -> bool:
    waterway = str(row.metadata.get("waterway") or "")
    span = max(1, int(math.ceil(radius_m / _GRID_CELL_M)))
    key = (
        math.floor(row.lon / _GRID_CELL_DEG),
        math.floor(row.lat / _GRID_CELL_DEG),
    )
    for dx in range(-span, span + 1):
        for dy in range(-span, span + 1):
            for spring_name, spring_lon, spring_lat in grid.get((key[0] + dx, key[1] + dy), ()):
                distance = math.hypot(
                    (row.lon - spring_lon) * 111_320 * math.cos(math.radians(row.lat)),
                    (row.lat - spring_lat) * 110_540,
                )
                if distance > radius_m:
                    continue
                if distance <= stream_radius_m:
                    if water_names_match(row.name, spring_name):
                        return True
                elif waterway == "river" and river_names_match(row.name, spring_name):
                    stems = _significant_stems(row.name)
                    distinctive = bool(stems) and all(
                        stem_counts.get(stem, 0) <= 2 for stem in stems
                    )
                    limit = (
                        _RIVER_SOURCE_RADIUS_M
                        if spring_marks_river_source(spring_name) or distinctive
                        else _RIVER_SPRING_RADIUS_M
                    )
                    if distance <= limit:
                        return True
    return False


async def _hide_existing_stream_rows(
    session: AsyncSession,
    source_ids: set[str],
) -> int:
    """Hide published stream rows for source ids that no longer publish."""
    if not source_ids:
        return 0
    result = await session.execute(
        text(
            "UPDATE pois SET status='hidden', updated_at=now() "
            "WHERE status='published' "
            "AND metadata->>'point_type'='stream_source' "
            "AND source_id = ANY(:source_ids)"
        ),
        {"source_ids": sorted(source_ids)},
    )
    return int(getattr(result, "rowcount", 0) or 0)


async def _hide_stale_stream_rows(
    session: AsyncSession,
    publishable_ids: set[str],
) -> int:
    """Hide published stream rows absent from the new fixture."""
    result = await session.execute(
        text(
            "UPDATE pois SET status='hidden', updated_at=now() "
            "WHERE status='published' "
            "AND metadata->>'point_type'='stream_source' "
            "AND (source_id IS NULL OR NOT (source_id = ANY(:source_ids)))"
        ),
        {"source_ids": sorted(publishable_ids)},
    )
    await session.commit()
    return int(getattr(result, "rowcount", 0) or 0)


async def load_stream_rows(
    session: AsyncSession,
    rows: list[LaunchCandidate],
    *,
    hide_stale: bool = True,
    spring_radius_m: float = _RIVER_SOURCE_RADIUS_M,
    stream_spring_radius_m: float = _STREAM_SPRING_RADIUS_M,
) -> dict[str, int]:
    """Load stream sources, skipping ones already represented by a named spring.

    High and medium source-confidence rows inside CZ or SK are published and
    existing rows are refreshed. A row within 100 m of any published spring is
    dropped so the spring stays the visible pin. Publishable rows within 100 m
    of each other collapse into one keeper; the losing relation ids are kept in
    the keeper metadata. Low rows are staged for review, but a spring-blocked
    low row is never staged. Candidates outside both countries are skipped and
    their existing rows hidden. Published stream rows absent from this batch are
    hidden unless ``hide_stale`` is false.
    """
    springs = await _existing_springs(session)
    stem_counts: Counter[str] = Counter()
    for name in await _existing_stream_names(session):
        stem_counts.update(_significant_stems(name))
    for row in rows:
        stem_counts.update(_significant_stems(row.name))
    grid: dict[tuple[int, int], list[tuple[str, float, float]]] = defaultdict(list)
    for spring in springs:
        grid[
            (
                math.floor(spring[1] / _GRID_CELL_DEG),
                math.floor(spring[2] / _GRID_CELL_DEG),
            )
        ].append(spring)
    kept: list[LaunchCandidate] = []
    outside_rows: list[LaunchCandidate] = []
    skipped_spring_match = 0
    skipped_outside_boundary = 0
    for row in rows:
        if _spring_match(row, grid, spring_radius_m, stream_spring_radius_m, stem_counts):
            skipped_spring_match += 1
            continue
        if not point_in_cz_sk(row.lon, row.lat):
            outside_rows.append(row)
            skipped_outside_boundary += 1
            continue
        kept.append(row)
    low_rows: list[LaunchCandidate] = []
    publishable: list[LaunchCandidate] = []
    spring_blocked = [row for row in kept if _spring_within_m(row, springs)]
    spring_blocked_ids = {row.source_id for row in spring_blocked}
    for row in kept:
        if row.source_id in spring_blocked_ids:
            continue
        if _normalize_source_confidence(row.metadata.get("source_confidence")) == "low":
            low_rows.append(row)
        else:
            publishable.append(row)
    publishable, duplicate_losers = _dedup_publishable_rows(publishable)
    duplicate_loser_ids = {row.source_id for row in duplicate_losers}
    refreshed_existing = await _refresh_publishable_rows(session, publishable)
    staged_low_confidence = await _stage_low_confidence_rows(session, low_rows)
    hidden_low_existing = await _hide_existing_stream_rows(
        session,
        {row.source_id for row in low_rows} | spring_blocked_ids | duplicate_loser_ids,
    )
    await _hide_existing_stream_rows(session, {row.source_id for row in outside_rows})
    stats = await load_rows(session, publishable)
    stats["refreshed_existing"] = refreshed_existing
    stats["hidden_low_existing"] = hidden_low_existing
    stats["staged_low_confidence"] = staged_low_confidence
    stats["skipped_outside_boundary"] = skipped_outside_boundary
    stats["hidden_stale"] = (
        await _hide_stale_stream_rows(session, {row.source_id for row in publishable})
        if hide_stale
        else 0
    )
    stats["skipped_spring_match"] = skipped_spring_match
    stats["skipped_spring_nearby"] = len(spring_blocked)
    stats["deduplicated_publishable"] = len(duplicate_losers)
    stats["total"] = len(rows)
    return stats


async def load_stream_file(
    session: AsyncSession,
    path: Path,
    *,
    source_version: str,
) -> dict[str, int]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    rows = rows_from_payload(payload, source_version=source_version)
    return await load_stream_rows(session, rows)


def _database_url(explicit: str | None) -> str:
    if explicit:
        return explicit
    url = os.getenv("DATABASE_URL", "")
    if url:
        return url
    from app.core.config import settings

    return settings.database_url


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Load stream source candidates into published prameny"
    )
    parser.add_argument("--json", required=True, help="Path to the stream sources JSON")
    parser.add_argument(
        "--source-version",
        default="osm-pbf",
        help="Source version recorded on loaded POIs",
    )
    parser.add_argument("--database-url", default=None, help="Override DATABASE_URL")
    parser.add_argument("--dry-run", action="store_true", help="Read and validate only")
    parser.add_argument(
        "--no-hide-stale",
        action="store_true",
        help="Keep published stream rows absent from a partial fixture",
    )
    args = parser.parse_args(argv)

    path = Path(args.json)
    if not path.is_file():
        print(f"JSON not found: {path}")
        return 2
    payload = json.loads(path.read_text(encoding="utf-8"))
    rows = rows_from_payload(payload, source_version=args.source_version)
    if args.dry_run:
        print(f"[stream-load] dry-run rows={len(rows)}")
        return 0

    async def _run() -> dict[str, int]:
        from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

        engine = create_async_engine(_database_url(args.database_url), future=True)
        try:
            factory = async_sessionmaker(engine, expire_on_commit=False)
            async with factory() as session:
                return await load_stream_rows(session, rows, hide_stale=not args.no_hide_stale)
        finally:
            await engine.dispose()

    result = asyncio.run(_run())
    print(
        f"[stream-load] inserted={result['inserted']} "
        f"skipped_exists={result['skipped_exists']} "
        f"skipped_nearby={result['skipped_nearby']} "
        f"skipped_seed_nearby={result['skipped_seed_nearby']} "
        f"skipped_spring_match={result['skipped_spring_match']} "
        f"skipped_spring_nearby={result['skipped_spring_nearby']} "
        f"skipped_outside_boundary={result['skipped_outside_boundary']} "
        f"deduplicated_publishable={result['deduplicated_publishable']} "
        f"staged_low_confidence={result['staged_low_confidence']} "
        f"refreshed_existing={result['refreshed_existing']} "
        f"hidden_low_existing={result['hidden_low_existing']} "
        f"hidden_stale={result['hidden_stale']} "
        f"updated={result['updated']} total={result['total']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
