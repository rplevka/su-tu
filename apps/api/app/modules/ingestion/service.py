"""Admin service - staging review, publish, POI edit, category config (§6.4, §13.1, §14)."""

import logging
from pathlib import Path
from typing import Any

from geoalchemy2.shape import to_shape
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.pois.models import Category, Poi, StagingPoi

logger = logging.getLogger(__name__)

_last_ingest_run: dict[str, object] | None = None
"""In-memory last run for GET /admin/ingest/status (§6.4, §16).

Set by run_ingest_pipeline for both dry-run and apply with
{at, mode, inserted}. GET returns it when staging has rows,
else None when empty. Falls back to max(created_at) when the
process restarted and memory is empty. No DB writes in GET.
"""


def log_admin_action(
    user_id: int,
    action: str,
    target: str,
    diff: dict[str, Any],
    request_id: str | None = None,
) -> None:
    """Audit log for §16 - user_id plus staging or poi id plus diff.

    Keeps existing signature compatible, plus optional request_id field
    for correlation. When request_id is None, falls back to the logging
    contextvar set by the request_id middleware. No PII beyond user_id
    and admin-supplied diff, no secrets.
    """
    try:
        rid = request_id
        if not isinstance(rid, str) or not rid.strip():
            try:
                from app.core.logging import get_request_id

                rid = get_request_id()
            except Exception:
                rid = None
        if isinstance(rid, str) and rid.strip():
            rid = rid.strip()
        else:
            rid = None
    except Exception:
        rid = None
    try:
        logger.info(
            "admin_action user_id=%s action=%s target=%s diff=%s request_id=%s",
            user_id,
            action,
            target,
            diff,
            rid,
            extra={"request_id": rid, "method": None, "path": None, "status": None},
        )
    except Exception:
        try:
            logger.info(
                "admin_action user_id=%s action=%s target=%s diff=%s",
                user_id,
                action,
                target,
                diff,
            )
        except Exception:
            pass


def staging_to_dict(row: StagingPoi) -> dict[str, Any]:
    shape = to_shape(row.geom)
    return {
        "id": row.id,
        "category_slug": row.category_slug,
        "name": row.name,
        "lon": shape.x,
        "lat": shape.y,
        "geometry": {"type": "Point", "coordinates": [shape.x, shape.y]},
        "source": row.source,
        "source_id": row.source_id,
        "source_version": row.source_version,
        "confidence": row.confidence,
        "metadata": row.metadata_,
        "status": row.status,
        "reason": row.reason,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def staging_candidate_to_dict(row: StagingPoi) -> dict[str, Any]:
    """Compact pending staging point for the admin map candidate layer."""
    shape = to_shape(row.geom)
    return {
        "id": row.id,
        "name": row.name,
        "category_slug": row.category_slug,
        "confidence": row.confidence,
        "lon": shape.x,
        "lat": shape.y,
        "source": row.source,
        "source_id": row.source_id,
        "reason": row.reason,
    }


def poi_to_dict(poi: Poi, category_slug: str) -> dict[str, Any]:
    shape = to_shape(poi.geom)
    return {
        "id": poi.id,
        "category_slug": category_slug,
        "category_id": poi.category_id,
        "slug": poi.slug,
        "name": poi.name,
        "lon": shape.x,
        "lat": shape.y,
        "geometry": {"type": "Point", "coordinates": [shape.x, shape.y]},
        "source": poi.source,
        "source_id": poi.source_id,
        "source_version": poi.source_version,
        "confidence": poi.confidence,
        "status": poi.status,
        "metadata": poi.metadata_,
        "created_at": poi.created_at.isoformat() if poi.created_at else None,
    }


async def list_staging(
    session: AsyncSession,
    *,
    status: str = "pending",
    limit: int = 20,
    offset: int = 0,
    name: str | None = None,
) -> tuple[list[StagingPoi], int]:
    if limit < 1 or limit > 100:
        raise ValueError("limit must be between 1 and 100")
    if offset < 0:
        raise ValueError("offset must be >= 0")
    filters = [StagingPoi.status == status]
    term = name.strip() if isinstance(name, str) else ""
    if term:
        escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        filters.append(
            func.unaccent(StagingPoi.name).ilike(
                func.unaccent(f"%{escaped}%"), escape="\\"
            )
        )
    count_stmt = select(func.count()).select_from(StagingPoi).where(*filters)
    total = int((await session.execute(count_stmt)).scalar() or 0)
    stmt = select(StagingPoi).where(*filters).order_by(StagingPoi.id).limit(limit).offset(offset)
    rows = list((await session.execute(stmt)).scalars().all())
    return rows, total


async def list_staging_candidates(
    session: AsyncSession,
    *,
    status: str = "pending",
) -> list[StagingPoi]:
    result = await session.execute(
        select(StagingPoi).where(StagingPoi.status == status).order_by(StagingPoi.id)
    )
    return list(result.scalars().all())


async def get_staging_by_id(session: AsyncSession, staging_id: int) -> StagingPoi | None:
    result = await session.execute(select(StagingPoi).where(StagingPoi.id == staging_id))
    return result.scalar_one_or_none()


async def get_poi_by_id(session: AsyncSession, poi_id: int) -> Poi | None:
    result = await session.execute(select(Poi).where(Poi.id == poi_id))
    return result.scalar_one_or_none()


async def get_category_by_slug(session: AsyncSession, slug: str) -> Category | None:
    result = await session.execute(select(Category).where(Category.slug == slug))
    return result.scalar_one_or_none()


async def get_category_slug_by_id(session: AsyncSession, category_id: int) -> str:
    result = await session.execute(select(Category.slug).where(Category.id == category_id))
    slug = result.scalar_one_or_none()
    return slug or ""


async def get_ingest_status(
    session: AsyncSession,
    *,
    status_filter: str | None = None,
) -> dict[str, Any]:
    """Counts for GET /admin/ingest/status (§6.4, §13.1, §14, §16).

    Single GROUP BY queries, no N+1, no DB writes. When status_filter
    is set, pending/approved/rejected/total plus by_confidence and
    by_source reflect only that status. last_run stays global:
    None when staging is empty, else in-memory last run from
    run_ingest_pipeline, else max(created_at) fallback as apply.
    """
    from sqlalchemy import text

    if status_filter is not None and status_filter not in ("pending", "approved", "rejected"):
        raise ValueError("status must be one of pending, approved, rejected")

    status_rows = (
        await session.execute(text("SELECT status, count(*) FROM staging_pois GROUP BY status"))
    ).fetchall()
    status_counts = {str(r[0]): int(r[1]) for r in status_rows}
    pending_g = status_counts.get("pending", 0)
    approved_g = status_counts.get("approved", 0)
    rejected_g = status_counts.get("rejected", 0)
    global_total = pending_g + approved_g + rejected_g

    if status_filter is not None:
        conf_rows = (
            await session.execute(
                text(
                    "SELECT confidence, count(*) FROM staging_pois "
                    "WHERE status = :s GROUP BY confidence"
                ),
                {"s": status_filter},
            )
        ).fetchall()
    else:
        conf_rows = (
            await session.execute(
                text("SELECT confidence, count(*) FROM staging_pois GROUP BY confidence")
            )
        ).fetchall()
    conf_counts = {str(r[0]): int(r[1]) for r in conf_rows}
    by_confidence = {
        "high": conf_counts.get("high", 0),
        "medium": conf_counts.get("medium", 0),
        "low": conf_counts.get("low", 0),
    }

    if status_filter is not None:
        src_rows = (
            await session.execute(
                text("SELECT source, count(*) FROM staging_pois WHERE status = :s GROUP BY source"),
                {"s": status_filter},
            )
        ).fetchall()
    else:
        src_rows = (
            await session.execute(text("SELECT source, count(*) FROM staging_pois GROUP BY source"))
        ).fetchall()
    by_source = {str(r[0]): int(r[1]) for r in src_rows}

    if status_filter is None:
        pending, approved, rejected, total = pending_g, approved_g, rejected_g, global_total
    else:
        filtered_total = status_counts.get(status_filter, 0)
        pending = filtered_total if status_filter == "pending" else 0
        approved = filtered_total if status_filter == "approved" else 0
        rejected = filtered_total if status_filter == "rejected" else 0
        total = filtered_total

    if global_total == 0:
        last_run: dict[str, Any] | None = None
    elif _last_ingest_run is not None:
        last_run = _last_ingest_run
    else:
        max_at = (await session.execute(text("SELECT max(created_at) FROM staging_pois"))).scalar()
        if max_at is None:
            last_run = None
        else:
            at_iso = max_at.isoformat() if hasattr(max_at, "isoformat") else str(max_at)
            last_run = {"at": at_iso, "mode": "apply", "inserted": global_total}

    return {
        "pending": pending,
        "approved": approved,
        "rejected": rejected,
        "total": total,
        "by_confidence": by_confidence,
        "by_source": by_source,
        "last_run": last_run,
    }


def resolve_ingest_fixture(fixture: str | None) -> Path:
    """Resolve fixture path for POST /admin/ingest/run (§6.4).

    Default is etl/fixtures/sample.json. Accepts absolute paths or paths
    relative to the API root (apps/api). Raises ValueError when missing
    or not a JSON file so the router can return 422.
    """
    from etl.ingest import default_fixture_path

    if fixture is None or not str(fixture).strip():
        return default_fixture_path()
    raw = str(fixture).strip()
    p = Path(raw)
    if p.exists() and p.is_file():
        if p.suffix.lower() != ".json":
            raise ValueError("fixture must be a .json file")
        return p
    api_root = default_fixture_path().parent.parent
    candidate = api_root / raw
    if candidate.exists() and candidate.is_file():
        if candidate.suffix.lower() != ".json":
            raise ValueError("fixture must be a .json file")
        return candidate
    raise ValueError(f"fixture not found: {raw}")


async def run_ingest_pipeline(
    session: AsyncSession,
    *,
    limit: int | None,
    source: str,
    fixture: str | None,
    dry_run: bool,
) -> dict[str, Any]:
    """Run the same pipeline as the etl.ingest CLI without duplicating scoring.

    Reuses load_raw_fixture plus build_diff (confidence high/medium/low and
    100m dedup keep-highest) and apply_candidates_session (source_id plus
    ST_DWithin 100 idempotent write to staging_pois with status pending).
    Returns mode, stats, confidence, and apply counters.
    """
    import json

    from etl.ingest import apply_candidates_session, build_diff, load_raw_fixture

    fixture_path = resolve_ingest_fixture(fixture)
    try:
        raw_records = load_raw_fixture(fixture_path, limit, source)
    except ValueError as e:
        raise ValueError(str(e)) from e
    except (OSError, json.JSONDecodeError) as e:
        raise ValueError(f"invalid fixture {fixture_path.name}: {e}") from e
    candidates, stats = build_diff(raw_records)
    high = sum(1 for c in candidates if c.confidence == "high")
    medium = sum(1 for c in candidates if c.confidence == "medium")
    low = sum(1 for c in candidates if c.confidence == "low")
    review = sum(1 for c in candidates if c.requires_review)
    confidence = {"high": high, "medium": medium, "low": low, "review_required": review}
    from datetime import UTC, datetime

    global _last_ingest_run
    if dry_run:
        _last_ingest_run = {
            "at": datetime.now(UTC).isoformat(),
            "mode": "dry-run",
            "inserted": 0,
        }
        return {
            "mode": "dry-run",
            "stats": stats,
            "confidence": confidence,
            "inserted": 0,
            "skipped_exists": 0,
            "skipped_nearby": 0,
            "updated": 0,
            "fixture": fixture_path.name,
            "source": source,
        }
    applied = await apply_candidates_session(candidates, session)
    _last_ingest_run = {
        "at": datetime.now(UTC).isoformat(),
        "mode": "apply",
        "inserted": applied["inserted"],
    }
    return {
        "mode": "apply",
        "stats": stats,
        "confidence": confidence,
        "inserted": applied["inserted"],
        "skipped_exists": applied["skipped_exists"],
        "skipped_nearby": applied["skipped_nearby"],
        "updated": applied["updated"],
        "fixture": fixture_path.name,
        "source": source,
    }
