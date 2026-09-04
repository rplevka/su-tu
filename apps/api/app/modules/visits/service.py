"""Visit service - DB ops, distance, idempotency (§11, §13.2, §14)."""

import logging
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.pois.models import Category, Poi
from app.modules.visits.models import Visit

logger = logging.getLogger(__name__)


def log_visit_validation(
    user_id: int,
    poi_id: int,
    validation_code: str,
    request_id: str | None = None,
) -> None:
    """Log validation outcome with request_id per §11.3, §16, §8.4.

    Keeps logs free of PII: only user_id, poi_id, validation_code and
    request_id are recorded. Never log lat, lon, accuracy, timestamps,
    client_uuid or emails. When request_id is None, falls back to the
    logging contextvar set by the request_id middleware. Fail-open.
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
            "visit validation_code=%s user_id=%s poi_id=%s request_id=%s",
            validation_code,
            user_id,
            poi_id,
            rid,
            extra={"request_id": rid, "method": None, "path": None, "status": None},
        )
    except Exception:
        pass


async def get_poi_with_category(session: AsyncSession, poi_id: int) -> tuple[Poi, Category] | None:
    """Load POI + its category (for validation config) - §5.2 data-driven."""
    stmt = (
        select(Poi, Category).join(Category, Poi.category_id == Category.id).where(Poi.id == poi_id)
    )
    result = await session.execute(stmt)
    row = result.first()
    if row is None:
        return None
    poi, cat = row  # type: ignore[misc]
    return poi, cat  # type: ignore[return-value]


async def compute_distance_m(session: AsyncSession, poi_id: int, lat: float, lon: float) -> float:
    """Server-computed ST_Distance geography(Point,4326) meters - §11.1, §8.5 no trust client."""
    wkt = f"SRID=4326;POINT({lon} {lat})"
    # ST_Distance(poi.geom, ST_GeogFromText(wkt))
    stmt = select(
        func.ST_Distance(Poi.geom, func.ST_GeogFromText(wkt))  # type: ignore[arg-type]
    ).where(Poi.id == poi_id)
    result = await session.execute(stmt)
    dist = result.scalar()
    if dist is None:
        return float("inf")
    return float(dist)


async def get_visit_by_user_poi(session: AsyncSession, user_id: int, poi_id: int) -> Visit | None:
    stmt = select(Visit).where(Visit.user_id == user_id, Visit.poi_id == poi_id)
    result = await session.execute(stmt)
    return result.scalar_one_or_none()


async def get_visit_by_client_uuid(session: AsyncSession, client_uuid: str) -> Visit | None:
    if not client_uuid:
        return None
    stmt = select(Visit).where(Visit.client_uuid == client_uuid)
    result = await session.execute(stmt)
    return result.scalar_one_or_none()


async def get_visit_by_id(session: AsyncSession, visit_id: int) -> Visit | None:
    stmt = select(Visit).where(Visit.id == visit_id)
    result = await session.execute(stmt)
    return result.scalar_one_or_none()


async def delete_visit(session: AsyncSession, visit_id: int) -> bool:
    """Delete a visit by id - undo own visit within 24h (§13.1).

    Caller must have checked ownership and age window. Commits and
    returns True when a row was removed.
    """
    from sqlalchemy import delete

    result = await session.execute(delete(Visit).where(Visit.id == visit_id))
    await session.commit()
    try:
        rowcount = getattr(result, "rowcount", None)
    except Exception:
        return True
    if rowcount is None:
        return True
    try:
        return int(rowcount) > 0
    except Exception:
        return True


async def list_visits_for_user(
    session: AsyncSession, user_id: int, poi_id: int | None = None
) -> list[Visit]:
    stmt = select(Visit).where(Visit.user_id == user_id).order_by(Visit.visited_at.desc())
    if poi_id is not None:
        stmt = stmt.where(Visit.poi_id == poi_id)
    result = await session.execute(stmt)
    return list(result.scalars().all())


async def create_visit(
    session: AsyncSession,
    *,
    user_id: int,
    poi_id: int,
    lat: float,
    lon: float,
    accuracy: float,
    timestamp: datetime,
    client_uuid: str | None,
    distance_m: float,
    now: datetime | None = None,
) -> Visit:
    """Insert verified visit - visited_at is server now, fix fields stored."""
    if now is None:
        now = datetime.now(UTC)
    if now.tzinfo is None:
        now = now.replace(tzinfo=UTC)
    fix_ts = timestamp
    if fix_ts.tzinfo is None:
        fix_ts = fix_ts.replace(tzinfo=UTC)

    # fix_geom via ST_GeogFromText - use raw SQL for geography insert
    # But ORM can handle WKT via geoalchemy2? Use text for explicitness:
    # Instead, set fix_geom as WKT string and let asyncpg handle via func - we need to set via SQL.
    # Simplest: create Visit with fix_geom = ST_GeogFromText via execution.
    # However we can also set fix_geom via `func.ST_GeogFromText` expression when inserting.
    # To keep ORM simple, we insert via session.execute with RETURNING.
    wkt = f"SRID=4326;POINT({lon} {lat})"

    # Use ORM with WKTElement conversion via geoalchemy2? For testing simplicity, use plain insert.
    # We'll use session.execute with INSERT ... RETURNING id
    from sqlalchemy import text

    # Normalize client_uuid handling: empty string -> None (unique constraint allows multiple NULLs)
    cu: Any = client_uuid if client_uuid else None

    result = await session.execute(
        text(
            """
            INSERT INTO visits
              (user_id, poi_id, client_uuid, visited_at, fix_geom,
               fix_accuracy_m, fix_timestamp, distance_m,
               is_verified, validation_code, created_at)
            VALUES
              (:user_id, :poi_id, :client_uuid, :visited_at,
               ST_GeogFromText(:wkt), :acc, :fix_ts, :dist,
               true, 'OK', :visited_at)
            RETURNING id, visited_at
            """
        ),
        {
            "user_id": user_id,
            "poi_id": poi_id,
            "client_uuid": cu,
            "visited_at": now,
            "wkt": wkt,
            "acc": accuracy,
            "fix_ts": fix_ts,
            "dist": distance_m,
        },
    )
    row = result.fetchone()
    if row is None:
        await session.commit()
        # fallback: fetch by unique
        v = await get_visit_by_user_poi(session, user_id, poi_id)
        if v is None and cu:
            v = await get_visit_by_client_uuid(session, cu)
        if v is None:
            raise RuntimeError("visit insert failed")
        return v
    visit_id, visited_at = row  # type: ignore[misc]
    await session.commit()
    # Fetch full object
    visit = await get_visit_by_id(session, visit_id)
    if visit is None:
        # Should not happen
        raise RuntimeError("visit not found after insert")
    return visit


def format_visit_response(visit: Visit, was_already_collected: bool = False) -> dict[str, Any]:
    """Shape for POST success - Appendix A §13.2."""
    visited = visit.visited_at
    if visited is None:
        visited = visit.created_at
    # Ensure isoformat with Z
    ts_str = visited.isoformat() if visited else None
    # Normalize Z handling: pydantic would produce +00:00, we keep isoformat
    return {
        "id": visit.id,
        "poi_id": visit.poi_id,
        "was_already_collected": was_already_collected,
        "distance_m": visit.distance_m,
        "visited_at": ts_str,
    }
