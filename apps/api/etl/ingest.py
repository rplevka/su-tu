"""ETL dry-run and apply runner per 6.2 6.3 6.4 14.

Parses a small OSM/DIBAVOD fixture, scores confidence high/medium/low,
dedups within 100m keeping highest confidence, and prints a staging diff.
With --apply the diff is written to staging_pois with status pending plus
source_id and source_version for traceability per 6.4.

Usage:
  uv run python -m etl.ingest --dry-run
  uv run python -m etl.ingest --dry-run --limit 5 --source osm
  uv run python -m etl.ingest --apply

No new deps: stdlib plus sqlalchemy/asyncpg already in the API stack.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import sys
from dataclasses import dataclass
from pathlib import Path

DEDUP_RADIUS_M = 100.0
CONF_RANK = {"high": 3, "medium": 2, "low": 1}
DEFAULT_VERSION = "fixture-2026-09-01"


@dataclass
class Candidate:
    category_slug: str
    name: str
    lon: float
    lat: float
    source: str
    source_id: str
    source_version: str
    confidence: str
    requires_review: bool
    metadata: dict
    reason: str | None = None


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """Great-circle distance in meters for in-memory 100m dedup."""
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _infer_flags(raw: dict) -> tuple[bool, bool]:
    src = str(raw.get("source") or "")
    if "dibavod" in raw or "osm" in raw:
        return bool(raw.get("dibavod", False)), bool(raw.get("osm", False))
    if src == "merged":
        return True, True
    if src == "dibavod":
        return True, False
    if src in ("osm", "csgs"):
        return False, True
    return False, False


def score_soutok(raw: dict) -> tuple[str, str | None, dict]:
    river_a = str(raw.get("river_a") or "").strip()
    river_b = str(raw.get("river_b") or "").strip()
    try:
        order = int(raw.get("strahler_order") or 0)
    except (TypeError, ValueError):
        order = 0
    dibavod, osm = _infer_flags(raw)
    if dibavod and osm:
        confidence = "high"
        reason = None
    elif (dibavod or osm) and river_a and river_b and order >= 2:
        confidence = "medium"
        reason = None
    else:
        confidence = "low"
        reason = "low confidence review: missing names or low order"
    requires_review = confidence == "low"
    metadata = {
        "river_a": river_a,
        "river_b": river_b,
        "strahler_order": order,
        "requires_review": requires_review,
    }
    return confidence, reason, metadata


def score_pramen(raw: dict) -> tuple[str, str, dict] | None:
    """Return None when the raw record is not a spring per 6.3."""
    tags = raw.get("tags") or {}
    if not isinstance(tags, dict):
        tags = {}
    natural = tags.get("natural")
    man_made = tags.get("man_made")
    amenity = tags.get("amenity")
    # Per 6.3: bare amenity=drinking_water without natural/man_made spring is not a spring.
    if natural != "spring" and man_made != "spring":
        # Explicit keep: drinking_water=yes plus natural=spring is already covered above.
        # Anything else with amenity drinking_water alone is filtered.
        if amenity == "drinking_water":
            return None
        return None
    has_name = bool(str(raw.get("name") or "").strip())
    cgs_match = bool(raw.get("cgs_match", False))
    permanence = str(raw.get("permanence") or "").strip().lower()
    seasonal = bool(raw.get("seasonal", permanence in ("seasonal", "intermittent")))
    culverted = bool(raw.get("culverted", False))
    if cgs_match and has_name and not seasonal and not culverted:
        confidence = "high"
    elif has_name and not seasonal and not culverted:
        confidence = "medium"
    else:
        confidence = "low"
    # Springs always need manual review per 6.3 (about 20 percent false positives).
    reason = "mandatory review: springs have false positives per 6.3"
    metadata = {
        "permanence": permanence or None,
        "spring_type": raw.get("spring_type"),
        "cgs_match": cgs_match,
        "requires_review": True,
    }
    return confidence, reason, metadata


def raw_to_candidate(raw: dict) -> Candidate | None:
    try:
        lon = float(raw.get("lon", float("nan")))
        lat = float(raw.get("lat", float("nan")))
    except (TypeError, ValueError):
        return None
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return None
    category = str(raw.get("category") or "").strip()
    if category not in ("soutok", "pramen"):
        return None
    name = str(raw.get("name") or "").strip() or "Neznamy bod"
    # Keep original empty spring name visible for review instead of generic fallback.
    if category == "pramen" and not str(raw.get("name") or "").strip():
        name = "Neznamy pramen"
    source = str(raw.get("source") or "osm").strip() or "osm"
    source_id = str(raw.get("source_id") or "").strip()
    if not source_id:
        source_id = f"{source}:{category}:{lon:.5f}:{lat:.5f}"
    source_version = str(raw.get("source_version") or DEFAULT_VERSION).strip()
    if category == "soutok":
        confidence, reason, metadata = score_soutok(raw)
        requires_review = confidence == "low"
    else:
        scored = score_pramen(raw)
        if scored is None:
            return None
        confidence, reason, metadata = scored
        requires_review = True
    return Candidate(
        category_slug=category,
        name=name,
        lon=lon,
        lat=lat,
        source=source,
        source_id=source_id,
        source_version=source_version,
        confidence=confidence,
        requires_review=requires_review,
        metadata=metadata,
        reason=reason,
    )


def default_fixture_path() -> Path:
    return Path(__file__).resolve().parent / "fixtures" / "sample.json"


def load_raw_fixture(path: Path, limit: int | None, source: str) -> list[dict]:
    text = path.read_text(encoding="utf-8")
    data = json.loads(text)
    if isinstance(data, dict) and "items" in data:
        records = data["items"]
    elif isinstance(data, list):
        records = data
    else:
        raise ValueError(f"unsupported fixture format in {path}")
    if source != "all":
        filtered: list[dict] = []
        for r in records:
            src = str(r.get("source") or "")
            if src == source or src == "merged":
                filtered.append(r)
        records = filtered
    if limit is not None:
        records = records[:limit]
    return records


def dedup_candidates(candidates: list[Candidate]) -> tuple[list[Candidate], int]:
    """Dedup within 100m per category, keep highest confidence per 6.2."""

    def sort_key(c: Candidate) -> tuple[int, int, str]:
        order = 0
        try:
            order = int((c.metadata or {}).get("strahler_order") or 0)
        except (TypeError, ValueError):
            order = 0
        return (-CONF_RANK.get(c.confidence, 0), -order, c.source_id)

    ordered = sorted(candidates, key=sort_key)
    kept: list[Candidate] = []
    for c in ordered:
        duplicate = False
        for k in kept:
            if k.category_slug != c.category_slug:
                continue
            if haversine_m(c.lon, c.lat, k.lon, k.lat) <= DEDUP_RADIUS_M:
                duplicate = True
                break
        if not duplicate:
            kept.append(c)
    kept_sorted = sorted(kept, key=lambda c: c.source_id)
    return kept_sorted, len(candidates) - len(kept_sorted)


def build_diff(raw_records: list[dict]) -> tuple[list[Candidate], dict]:
    parsed: list[Candidate] = []
    filtered = 0
    for raw in raw_records:
        c = raw_to_candidate(raw)
        if c is None:
            filtered += 1
        else:
            parsed.append(c)
    kept, deduped = dedup_candidates(parsed)
    stats = {
        "raw": len(raw_records),
        "filtered": filtered,
        "deduped": deduped,
        "kept": len(kept),
    }
    return kept, stats


def candidate_to_dict(c: Candidate) -> dict:
    return {
        "category_slug": c.category_slug,
        "name": c.name,
        "lon": c.lon,
        "lat": c.lat,
        "source": c.source,
        "source_id": c.source_id,
        "source_version": c.source_version,
        "confidence": c.confidence,
        "requires_review": c.requires_review,
        "metadata": c.metadata,
        "reason": c.reason,
        "status": "pending",
    }


async def apply_candidates_session(candidates: list[Candidate], session) -> dict:
    """Write candidates to staging_pois via an existing AsyncSession.

    Same idempotent logic as apply_candidates: skip when source plus
    source_id exists, else skip nearby within 100m via ST_DWithin unless
    incoming confidence outranks the stored row (then update).
    Shared by CLI apply_candidates and POST /admin/ingest/run so the
    endpoint reuses source_id plus ST_DWithin 100 logic without duplication.
    Caller owns commit lifecycle; this helper commits once on success.
    """
    from sqlalchemy import text

    inserted = 0
    skipped_exists = 0
    skipped_nearby = 0
    updated = 0
    for c in sorted(candidates, key=lambda x: x.source_id):
        wkt = f"SRID=4326;POINT({c.lon} {c.lat})"
        res = await session.execute(
            text("SELECT id, confidence FROM staging_pois WHERE source=:s AND source_id=:sid"),
            {"s": c.source, "sid": c.source_id},
        )
        if res.fetchone() is not None:
            skipped_exists += 1
            continue
        res2 = await session.execute(
            text(
                "SELECT id, confidence FROM staging_pois "
                "WHERE category_slug=:cat AND status='pending' "
                "AND ST_DWithin(geom, ST_GeogFromText(:wkt), 100) "
                "LIMIT 1"
            ),
            {"cat": c.category_slug, "wkt": wkt},
        )
        near = res2.fetchone()
        if near is not None:
            existing_conf = str(near[1] or "low")
            if CONF_RANK.get(existing_conf, 0) >= CONF_RANK.get(c.confidence, 0):
                skipped_nearby += 1
                continue
            await session.execute(
                text(
                    "UPDATE staging_pois SET name=:n, "
                    "geom=ST_GeogFromText(:wkt), source=:s, "
                    "source_id=:sid, source_version=:sv, "
                    "confidence=:cf, metadata=CAST(:m AS jsonb), "
                    "reason=:r WHERE id=:i"
                ),
                {
                    "n": c.name,
                    "wkt": wkt,
                    "s": c.source,
                    "sid": c.source_id,
                    "sv": c.source_version,
                    "cf": c.confidence,
                    "m": json.dumps(c.metadata),
                    "r": c.reason,
                    "i": near[0],
                },
            )
            updated += 1
            continue
        await session.execute(
            text(
                "INSERT INTO staging_pois (category_slug, name, geom, "
                "source, source_id, source_version, confidence, "
                "metadata, status, reason) VALUES (:cat, :n, "
                "ST_GeogFromText(:wkt), :s, :sid, :sv, :cf, "
                "CAST(:m AS jsonb), 'pending', :r)"
            ),
            {
                "cat": c.category_slug,
                "n": c.name,
                "wkt": wkt,
                "s": c.source,
                "sid": c.source_id,
                "sv": c.source_version,
                "cf": c.confidence,
                "m": json.dumps(c.metadata),
                "r": c.reason,
            },
        )
        inserted += 1
    await session.commit()
    return {
        "inserted": inserted,
        "skipped_exists": skipped_exists,
        "skipped_nearby": skipped_nearby,
        "updated": updated,
        "total": len(candidates),
    }


async def apply_candidates(candidates: list[Candidate], database_url: str) -> dict:
    """Write candidates to staging_pois, idempotent via source_id plus ST_DWithin."""
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    engine = create_async_engine(database_url, future=True)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with session_factory() as session:
            return await apply_candidates_session(candidates, session)
    finally:
        await engine.dispose()


def resolve_database_url(explicit: str | None) -> str:
    if explicit:
        return explicit
    env_url = os.getenv("DATABASE_URL")
    if env_url:
        return env_url
    try:
        from app.core.config import settings

        return settings.database_url
    except Exception:
        return "postgresql+asyncpg://su_tu:su_tu_dev_password@localhost:5432/su_tu"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="su-tu ingestion staging diff per 6.2 6.3 6.4 14")
    parser.add_argument("--dry-run", action="store_true", help="print diff, no DB write")
    parser.add_argument("--apply", action="store_true", help="write diff to staging_pois")
    parser.add_argument("--limit", type=int, default=None, help="limit fixture records")
    parser.add_argument("--fixture", type=str, default=None, help="path to fixture JSON")
    parser.add_argument(
        "--source",
        choices=["dibavod", "osm", "csgs", "all"],
        default="all",
        help="filter fixture by source",
    )
    parser.add_argument("--database-url", type=str, default=None, help="override DATABASE_URL")
    args = parser.parse_args(argv)

    fixture_path = Path(args.fixture) if args.fixture else default_fixture_path()
    if not fixture_path.exists():
        print(f"[etl] fixture not found: {fixture_path}", file=sys.stderr)
        return 2
    raw = load_raw_fixture(fixture_path, args.limit, args.source)
    candidates, stats = build_diff(raw)

    high = sum(1 for c in candidates if c.confidence == "high")
    medium = sum(1 for c in candidates if c.confidence == "medium")
    low = sum(1 for c in candidates if c.confidence == "low")
    review = sum(1 for c in candidates if c.requires_review)
    do_write = bool(args.apply) and not bool(args.dry_run)
    mode = "apply" if do_write else "dry-run"
    print(
        f"[etl] {mode}: {len(candidates)} candidates from {stats['raw']} raw "
        f"({stats['filtered']} filtered, {stats['deduped']} deduped)"
    )
    print(f"[etl] confidence high={high} medium={medium} low={low} review_required={review}")
    for c in candidates:
        print(
            f"[etl] {c.confidence:6} {c.category_slug:7} {c.name} "
            f"[{c.lon:.5f},{c.lat:.5f}] {c.source}:{c.source_id} "
            f"review={str(c.requires_review).lower()}"
        )
    payload = {
        "mode": mode,
        "stats": stats,
        "confidence": {"high": high, "medium": medium, "low": low, "review_required": review},
        "candidates": [candidate_to_dict(c) for c in candidates],
    }
    print(json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False))

    if do_write:
        database_url = resolve_database_url(args.database_url)
        result = asyncio.run(apply_candidates(candidates, database_url))
        print(
            f"[etl] applied: inserted={result['inserted']} "
            f"skipped_exists={result['skipped_exists']} "
            f"skipped_nearby={result['skipped_nearby']} updated={result['updated']}"
        )
    else:
        print("[etl] dry-run: no DB write (use --apply to write staging_pois)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
