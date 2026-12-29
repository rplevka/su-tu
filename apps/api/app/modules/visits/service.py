"""Visit service - DB ops, distance, cooldown, points (§11, §13, §14)."""

import logging
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.auth.models import User
from app.modules.gamification import service as gamification_service
from app.modules.gamification.scoring import PointsBreakdown, config_int
from app.modules.pois.models import Category, Poi
from app.modules.visits.models import Visit, VisitPhoto

logger = logging.getLogger(__name__)

DEFAULT_REVISIT_COOLDOWN_DAYS = 30


class VisitCooldownError(Exception):
    """Raised when a user visits a POI again before the cooldown ends."""

    def __init__(self, next_revisit_at: datetime) -> None:
        self.next_revisit_at = next_revisit_at
        super().__init__(f"revisit available at {next_revisit_at.isoformat()}")


class PoiNotPublishedError(Exception):
    """Raised when a visit targets a POI that is not published."""

    def __init__(self, poi_id: int, status: str) -> None:
        self.poi_id = poi_id
        self.status = status
        super().__init__(f"POI {poi_id} is not published (status={status})")


def _aware(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


def cooldown_days(category: Category) -> int:
    """Read the category revisit cooldown, never negative."""
    days = config_int(
        category.config or {}, "revisit_cooldown_days", DEFAULT_REVISIT_COOLDOWN_DAYS
    )
    return max(0, days)


def revisit_allowed_at(visit: Visit, category: Category) -> datetime:
    """End of the cooldown measured from this visit."""
    base = visit.visited_at or visit.created_at
    return _aware(base) + timedelta(days=cooldown_days(category))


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
    poi, cat = row
    return poi, cat


async def compute_distance_m(session: AsyncSession, poi_id: int, lat: float, lon: float) -> float:
    """Server-computed ST_Distance geography(Point,4326) meters - §11.1, §8.5 no trust client."""
    wkt = f"SRID=4326;POINT({lon} {lat})"
    # ST_Distance(poi.geom, ST_GeogFromText(wkt))
    stmt = select(
        func.ST_Distance(Poi.geom, func.ST_GeogFromText(wkt))
    ).where(Poi.id == poi_id)
    result = await session.execute(stmt)
    dist = result.scalar()
    if dist is None:
        return float("inf")
    return float(dist)


async def latest_visit(session: AsyncSession, user_id: int, poi_id: int) -> Visit | None:
    """Latest visit for a user and POI, soft-deleted rows included."""
    stmt = (
        select(Visit)
        .where(Visit.user_id == user_id, Visit.poi_id == poi_id)
        .order_by(Visit.visited_at.desc(), Visit.id.desc())
        .limit(1)
    )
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


async def list_visits_for_user(
    session: AsyncSession, user_id: int, poi_id: int | None = None
) -> list[Visit]:
    """Non-deleted visit history, newest first."""
    stmt = (
        select(Visit)
        .where(Visit.user_id == user_id, Visit.deleted_at.is_(None))
        .order_by(Visit.visited_at.desc(), Visit.id.desc())
    )
    if poi_id is not None:
        stmt = stmt.where(Visit.poi_id == poi_id)
    result = await session.execute(stmt)
    return list(result.scalars().all())


async def create_visit(
    session: AsyncSession,
    *,
    user: User,
    poi: Poi,
    category: Category,
    lat: float,
    lon: float,
    accuracy: float,
    timestamp: datetime,
    client_uuid: str | None,
    distance_m: float,
    now: datetime | None = None,
    offline: bool = False,
) -> tuple[Visit, PointsBreakdown]:
    """Insert a verified visit and award points inside one transaction."""
    if now is None:
        now = datetime.now(UTC)
    now = _aware(now)
    fix_ts = _aware(timestamp)
    # Offline replays keep the original collection timestamp for history and
    # cooldown anchors; online visits record the server acceptance time.
    visited_at = fix_ts if offline else now

    if poi.status != "published":
        raise PoiNotPublishedError(poi.id, poi.status)

    # Serialize a user's visits first, then first-visit ranks per POI (§14).
    await session.execute(
        text("SELECT pg_advisory_xact_lock(2, :key)"), {"key": int(user.id)}
    )
    await session.execute(
        text("SELECT pg_advisory_xact_lock(1, :key)"), {"key": int(poi.id)}
    )

    previous = await latest_visit(session, user.id, poi.id)
    is_revisit = previous is not None
    if previous is not None:
        allowed_at = revisit_allowed_at(previous, category)
        if now < allowed_at:
            raise VisitCooldownError(allowed_at)

    rank: int | None = None
    if not is_revisit:
        max_rank = await session.scalar(
            select(func.max(Visit.poi_visit_rank)).where(Visit.poi_id == poi.id)
        )
        rank = int(max_rank or 0) + 1

    wkt = f"SRID=4326;POINT({lon} {lat})"
    cu: Any = client_uuid if client_uuid else None

    result = await session.execute(
        text(
            """
            INSERT INTO visits
              (user_id, poi_id, client_uuid, visited_at, fix_geom,
               fix_accuracy_m, fix_timestamp, distance_m,
               is_verified, validation_code, poi_visit_rank, deleted_at, created_at)
            VALUES
              (:user_id, :poi_id, :client_uuid, :visited_at,
               ST_GeogFromText(:wkt), :acc, :fix_ts, :dist,
               true, 'OK', :rank, NULL, :created_at)
            RETURNING id
            """
        ),
        {
            "user_id": user.id,
            "poi_id": poi.id,
            "client_uuid": cu,
            "visited_at": visited_at,
            "created_at": now,
            "wkt": wkt,
            "acc": accuracy,
            "fix_ts": fix_ts,
            "dist": distance_m,
            "rank": rank,
        },
    )
    row = result.fetchone()
    if row is None:
        raise RuntimeError("visit insert failed")
    visit_id = int(row[0])

    paid_revisits = 0
    if is_revisit:
        paid_revisits = await gamification_service.count_paid_revisits(
            session,
            user_id=user.id,
            poi_id=poi.id,
            since=now - timedelta(days=365),
        )

    breakdown = await gamification_service.award_visit_points(
        session,
        user=user,
        poi=poi,
        category=category,
        visit_id=visit_id,
        rank=rank,
        is_revisit=is_revisit,
        paid_revisits=paid_revisits,
    )
    await session.commit()

    visit = await get_visit_by_id(session, visit_id)
    if visit is None:
        raise RuntimeError("visit not found after insert")
    return visit, breakdown


async def get_poi_visit_book(
    session: AsyncSession, poi_id: int, viewer_id: int | None
) -> dict[str, Any] | None:
    """Visit book for a POI.

    Unauthenticated viewers receive only the visit count and last visit date.
    Authenticated viewers receive every non-deleted entry with the author,
    rating, and comment.
    """
    poi = await session.get(Poi, poi_id)
    if poi is None or poi.status != "published":
        return None

    rows = (
        await session.execute(
            select(Visit, User)
            .join(User, Visit.user_id == User.id)
            .where(Visit.poi_id == poi_id, Visit.deleted_at.is_(None))
            .order_by(Visit.visited_at.desc().nullslast(), Visit.id.desc())
        )
    ).all()
    visit_count = len(rows)
    last_visit = rows[0][0].visited_at if rows else None

    if viewer_id is None:
        return {
            "visit_count": visit_count,
            "last_visit_at": _iso(last_visit),
        }

    photos_by_visit: dict[int, list[dict[str, Any]]] = {}
    visit_ids = [visit.id for visit, _ in rows]
    if visit_ids:
        photo_rows = (
            await session.execute(
                select(
                    VisitPhoto.id,
                    VisitPhoto.visit_id,
                    VisitPhoto.width,
                    VisitPhoto.height,
                )
                .where(VisitPhoto.visit_id.in_(visit_ids))
                .order_by(VisitPhoto.visit_id, VisitPhoto.sort_order)
            )
        ).all()
        for photo_id, visit_id, width, height in photo_rows:
            photos_by_visit.setdefault(visit_id, []).append(
                {"id": str(photo_id), "width": width, "height": height}
            )

    entries: list[dict[str, Any]] = []
    ratings: list[int] = []
    for visit, user in rows:
        visited = visit.visited_at or visit.created_at
        if visit.rating is not None:
            ratings.append(visit.rating)
        entries.append(
            {
                "visit_id": visit.id,
                "user_id": user.id,
                "display_name": user.display_name,
                "avatar_updated_at": _iso(user.avatar_updated_at),
                "visited_at": _iso(visited),
                "rating": visit.rating,
                "comment": visit.comment,
                "transport": visit.transport,
                "photos": photos_by_visit.get(visit.id, []),
                "is_mine": viewer_id == user.id,
            }
        )

    average_rating = round(sum(ratings) / len(ratings), 2) if ratings else None
    return {
        "visit_count": visit_count,
        "last_visit_at": _iso(last_visit),
        "rating_count": len(ratings),
        "average_rating": average_rating,
        "entries": entries,
    }


async def soft_delete_visit(
    session: AsyncSession, *, visit: Visit, now: datetime | None = None
) -> bool:
    """Soft-delete a visit and reverse every positive ledger event it created.

    Locks the visit row before reading `deleted_at` so concurrent undos cannot
    both pass the check and write duplicate reversals. Returns False when the
    visit is already deleted or gone.
    """
    locked = await session.execute(
        select(Visit)
        .where(Visit.id == visit.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    current = locked.scalar_one_or_none()
    if current is None or current.deleted_at is not None:
        return False
    if now is None:
        now = datetime.now(UTC)
    current.deleted_at = _aware(now)
    await session.flush()
    await gamification_service.reverse_visit_points(session, visit_id=current.id)
    await session.commit()
    return True


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    return _aware(value).isoformat()


def format_visit_response(
    visit: Visit,
    breakdown: PointsBreakdown | None,
    was_already_collected: bool = False,
    *,
    total_points: int | None = None,
    next_revisit_at: datetime | None = None,
) -> dict[str, Any]:
    """Shape for POST and DELETE success - existing fields plus points (§13.1)."""
    visited = visit.visited_at or visit.created_at
    breakdown_body = None
    if breakdown is not None:
        breakdown_body = {
            "base_points": breakdown.base_points,
            "difficulty": breakdown.difficulty,
            "base_value": breakdown.base_value,
            "base_awarded": breakdown.base_awarded,
            "discovery_bonus": breakdown.discovery_bonus,
            "revisit_awarded": breakdown.revisit_awarded,
        }
    return {
        "id": visit.id,
        "poi_id": visit.poi_id,
        "was_already_collected": was_already_collected,
        "distance_m": visit.distance_m,
        "visited_at": _iso(visited),
        "visit_rank": breakdown.visit_rank if breakdown is not None else visit.poi_visit_rank,
        "points_awarded": breakdown.total if breakdown is not None else 0,
        "points_breakdown": breakdown_body,
        "total_points": total_points if total_points is not None else 0,
        "next_revisit_at": _iso(next_revisit_at),
        "revisit_capped": breakdown.revisit_capped if breakdown is not None else False,
        "rating": visit.rating,
        "comment": visit.comment,
        "transport": visit.transport,
    }
