"""Admin user and submission service - list users, deactivate, reject visits."""

from datetime import datetime
from typing import Any

from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.auth.models import RefreshToken, User
from app.modules.gamification.models import PointEvent
from app.modules.pois.models import Category, Poi
from app.modules.visits import service as visits_service
from app.modules.visits.models import Visit


class AdminUserNotFound(Exception):
    pass


class CannotDeactivateSelf(Exception):
    pass


class AdminVisitNotFound(Exception):
    pass


class AdminVisitAlreadyRemoved(Exception):
    pass


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


async def _user_stats_map(
    session: AsyncSession, user_ids: list[int]
) -> dict[int, dict[str, Any]]:
    if not user_ids:
        return {}
    points_rows = await session.execute(
        select(
            PointEvent.user_id,
            func.coalesce(func.sum(PointEvent.points), 0),
        )
        .where(PointEvent.user_id.in_(user_ids))
        .group_by(PointEvent.user_id)
    )
    points = {int(user_id): int(total) for user_id, total in points_rows.all()}

    visit_rows = await session.execute(
        select(
            Visit.user_id,
            func.count(),
            func.max(Visit.visited_at),
        )
        .where(Visit.user_id.in_(user_ids), Visit.deleted_at.is_(None))
        .group_by(Visit.user_id)
    )
    visits = {
        int(user_id): (int(count), last_visit)
        for user_id, count, last_visit in visit_rows.all()
    }

    stats: dict[int, dict[str, Any]] = {}
    for user_id in user_ids:
        visit_count, last_visit = visits.get(user_id, (0, None))
        stats[user_id] = {
            "points": points.get(user_id, 0),
            "visit_count": visit_count,
            "last_visit_at": last_visit,
        }
    return stats


def _user_to_dict(user: User, stats: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": user.id,
        "email": user.email,
        "display_name": user.display_name,
        "role": user.role,
        "is_active": user.is_active,
        "created_at": _iso(user.created_at),
        "last_login_at": _iso(user.last_login_at),
        "points": int(stats.get("points", 0)),
        "visit_count": int(stats.get("visit_count", 0)),
        "last_visit_at": _iso(stats.get("last_visit_at")),
    }


async def get_user_with_stats(session: AsyncSession, user_id: int) -> dict[str, Any] | None:
    user = await session.get(User, user_id)
    if user is None:
        return None
    stats = await _user_stats_map(session, [user.id])
    return _user_to_dict(user, stats.get(user.id, {}))


async def list_users(
    session: AsyncSession,
    *,
    q: str | None = None,
    status: str = "all",
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[dict[str, Any]], int]:
    stmt = select(User)
    if q and q.strip():
        term = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.email.ilike(term), User.display_name.ilike(term)))
    if status == "active":
        stmt = stmt.where(User.is_active.is_(True))
    elif status == "inactive":
        stmt = stmt.where(User.is_active.is_(False))

    total_result = await session.execute(select(func.count()).select_from(stmt.subquery()))
    total = int(total_result.scalar_one())
    result = await session.execute(stmt.order_by(User.id).limit(limit).offset(offset))
    users = list(result.scalars().all())
    stats_map = await _user_stats_map(session, [u.id for u in users])
    items = [_user_to_dict(user, stats_map.get(user.id, {})) for user in users]
    return items, total


async def set_user_active(
    session: AsyncSession,
    *,
    admin: User,
    user_id: int,
    is_active: bool,
) -> dict[str, Any]:
    user = await session.get(User, user_id)
    if user is None:
        raise AdminUserNotFound
    if user.id == admin.id and not is_active:
        raise CannotDeactivateSelf
    user.is_active = is_active
    if not is_active:
        await session.execute(delete(RefreshToken).where(RefreshToken.user_id == user_id))
    await session.commit()
    await session.refresh(user)
    result = await get_user_with_stats(session, user_id)
    if result is None:
        raise AdminUserNotFound
    return result


def _visit_to_dict(
    visit: Visit,
    *,
    poi_name: str | None,
    category_slug: str | None,
    points: int,
) -> dict[str, Any]:
    return {
        "id": visit.id,
        "user_id": visit.user_id,
        "poi_id": visit.poi_id,
        "poi_name": poi_name,
        "category_slug": category_slug,
        "visited_at": _iso(visit.visited_at),
        "created_at": _iso(visit.created_at),
        "distance_m": visit.distance_m,
        "rating": visit.rating,
        "comment": visit.comment,
        "is_verified": visit.is_verified,
        "validation_code": visit.validation_code,
        "status": "removed" if visit.deleted_at is not None else "active",
        "removed_at": _iso(visit.deleted_at),
        "points": points,
    }


async def list_user_visits(
    session: AsyncSession,
    *,
    user_id: int,
    limit: int = 50,
    offset: int = 0,
) -> tuple[dict[str, Any], list[dict[str, Any]], int]:
    user_dict = await get_user_with_stats(session, user_id)
    if user_dict is None:
        raise AdminUserNotFound

    total_result = await session.execute(
        select(func.count()).select_from(Visit).where(Visit.user_id == user_id)
    )
    total = int(total_result.scalar_one())

    result = await session.execute(
        select(Visit, Poi.name, Category.slug)
        .outerjoin(Poi, Visit.poi_id == Poi.id)
        .outerjoin(Category, Poi.category_id == Category.id)
        .where(Visit.user_id == user_id)
        .order_by(Visit.visited_at.desc().nullslast(), Visit.id.desc())
        .limit(limit)
        .offset(offset)
    )
    rows = list(result.all())
    visit_ids = [visit.id for visit, _, _ in rows]
    points: dict[int, int] = {}
    if visit_ids:
        point_rows = await session.execute(
            select(
                PointEvent.visit_id,
                func.coalesce(func.sum(PointEvent.points), 0),
            )
            .where(PointEvent.visit_id.in_(visit_ids))
            .group_by(PointEvent.visit_id)
        )
        points = {
            int(visit_id): int(total_points)
            for visit_id, total_points in point_rows.all()
            if visit_id is not None
        }

    items = [
        _visit_to_dict(
            visit,
            poi_name=poi_name,
            category_slug=category_slug,
            points=points.get(visit.id, 0),
        )
        for visit, poi_name, category_slug in rows
    ]
    return user_dict, items, total


async def reject_visit(session: AsyncSession, visit_id: int) -> dict[str, Any]:
    visit = await visits_service.get_visit_by_id(session, visit_id)
    if visit is None:
        raise AdminVisitNotFound
    if visit.deleted_at is not None:
        raise AdminVisitAlreadyRemoved

    removed = await visits_service.soft_delete_visit(session, visit=visit)
    if not removed:
        raise AdminVisitAlreadyRemoved

    result = await session.execute(
        select(Visit, Poi.name, Category.slug)
        .outerjoin(Poi, Visit.poi_id == Poi.id)
        .outerjoin(Category, Poi.category_id == Category.id)
        .where(Visit.id == visit_id)
    )
    row = result.one_or_none()
    if row is None:
        raise AdminVisitNotFound
    updated, poi_name, category_slug = row
    return _visit_to_dict(
        updated,
        poi_name=poi_name,
        category_slug=category_slug,
        points=0,
    )
