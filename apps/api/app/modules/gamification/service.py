"""Points ledger operations - append-only awards and reversals (§14 DDL).

Awards write one positive event per points kind. Undo writes one negative
`reversal` event per positive event, so a visit's net points stay auditable.
"""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.modules.auth.models import User
from app.modules.gamification.models import PointEvent
from app.modules.gamification.scoring import (
    PointsBreakdown,
    score_first_visit,
    score_revisit,
)
from app.modules.pois.models import Category, Poi
from app.modules.visits.models import Visit

DEFAULT_BASE_POINTS = 100
DEFAULT_REVISIT_POINTS_PCT = 25
DEFAULT_MAX_PAID_REVISITS_PER_YEAR = 4

PERIODS = ("all", "year", "month")


@dataclass(frozen=True)
class LeaderboardRow:
    """One leaderboard entry: ledger total plus visit coverage stats."""

    user_id: int
    display_name: str
    points: int
    rank: int | None
    poi_count: int
    first_finds: int


def period_start(period: str, *, now: datetime | None = None) -> datetime | None:
    """Return the first instant of the period in UTC, or None for all time."""
    if period not in PERIODS:
        raise ValueError("period must be one of all, year, month")
    if period == "all":
        return None
    current = now or datetime.now(UTC)
    if period == "year":
        return datetime(current.year, 1, 1, tzinfo=UTC)
    return datetime(current.year, current.month, 1, tzinfo=UTC)


async def _resolve_category_id(
    session: AsyncSession, category_slug: str | None
) -> tuple[bool, int | None]:
    """Resolve a slug to an id. Returns (found, id); unknown slugs are not found."""
    if not category_slug:
        return True, None
    result = await session.execute(
        select(Category.id).where(Category.slug == category_slug)
    )
    category_id = result.scalar_one_or_none()
    return category_id is not None, category_id


def _points_subquery(*, since: datetime | None, category_id: int | None) -> Any:
    stmt = (
        select(
            PointEvent.user_id.label("user_id"),
            func.sum(PointEvent.points).label("points"),
        )
        .group_by(PointEvent.user_id)
        .having(func.sum(PointEvent.points) > 0)
    )
    if category_id is not None:
        stmt = stmt.join(Poi, PointEvent.poi_id == Poi.id).where(
            Poi.category_id == category_id
        )
    if since is not None:
        stmt = stmt.where(PointEvent.created_at >= since)
    return stmt.subquery()


def _visit_stats_subquery(*, since: datetime | None, category_id: int | None) -> Any:
    stmt = (
        select(
            Visit.user_id.label("user_id"),
            func.count(func.distinct(Visit.poi_id)).label("poi_count"),
            func.count().filter(Visit.poi_visit_rank == 1).label("first_finds"),
        )
        .where(Visit.deleted_at.is_(None))
        .group_by(Visit.user_id)
    )
    if category_id is not None:
        stmt = stmt.join(Poi, Visit.poi_id == Poi.id).where(
            Poi.category_id == category_id
        )
    if since is not None:
        stmt = stmt.where(Visit.visited_at >= since)
    return stmt.subquery()


async def get_leaderboard(
    session: AsyncSession,
    *,
    period: str = "all",
    category_slug: str | None = None,
    limit: int = 20,
    offset: int = 0,
) -> tuple[list[LeaderboardRow], int]:
    """Rank users with positive points, ties broken by user id ascending."""
    if limit < 1 or limit > 100:
        raise ValueError("limit must be between 1 and 100")
    if offset < 0:
        raise ValueError("offset must be >= 0")
    since = period_start(period)
    found, category_id = await _resolve_category_id(session, category_slug)
    if not found:
        return [], 0

    points = _points_subquery(since=since, category_id=category_id)
    ranked = (
        select(
            points.c.user_id,
            points.c.points,
            func.row_number()
            .over(
                order_by=(points.c.points.desc(), points.c.user_id.asc())
            )
            .label("rank"),
        )
        .subquery()
    )
    visits = _visit_stats_subquery(since=since, category_id=category_id)

    total_result = await session.execute(select(func.count()).select_from(ranked))
    total = int(total_result.scalar_one())

    stmt = (
        select(
            ranked.c.user_id,
            ranked.c.rank,
            ranked.c.points,
            User.display_name,
            func.coalesce(visits.c.poi_count, 0).label("poi_count"),
            func.coalesce(visits.c.first_finds, 0).label("first_finds"),
        )
        .join(User, User.id == ranked.c.user_id)
        .outerjoin(visits, visits.c.user_id == ranked.c.user_id)
        .order_by(ranked.c.rank)
        .offset(offset)
        .limit(limit)
    )
    result = await session.execute(stmt)
    rows = [
        LeaderboardRow(
            user_id=int(row.user_id),
            display_name=row.display_name,
            points=int(row.points),
            rank=int(row.rank),
            poi_count=int(row.poi_count),
            first_finds=int(row.first_finds),
        )
        for row in result.all()
    ]
    return rows, total


async def get_user_leaderboard_row(
    session: AsyncSession,
    *,
    user_id: int,
    period: str = "all",
    category_slug: str | None = None,
) -> LeaderboardRow:
    """Return one user's points and rank. No points yields rank None."""
    since = period_start(period)
    found, category_id = await _resolve_category_id(session, category_slug)
    user_result = await session.execute(
        select(User.display_name).where(User.id == user_id)
    )
    display_name = user_result.scalar_one()

    if not found:
        return LeaderboardRow(user_id, display_name, 0, None, 0, 0)

    points_stmt = select(func.coalesce(func.sum(PointEvent.points), 0)).where(
        PointEvent.user_id == user_id
    )
    if category_id is not None:
        points_stmt = points_stmt.join(Poi, PointEvent.poi_id == Poi.id).where(
            Poi.category_id == category_id
        )
    if since is not None:
        points_stmt = points_stmt.where(PointEvent.created_at >= since)
    points_result = await session.execute(points_stmt)
    points = int(points_result.scalar_one())

    rank: int | None = None
    if points > 0:
        all_points = _points_subquery(since=since, category_id=category_id)
        rank_result = await session.execute(
            select(func.count())
            .select_from(all_points)
            .where(
                or_(
                    all_points.c.points > points,
                    and_(
                        all_points.c.points == points,
                        all_points.c.user_id < user_id,
                    ),
                )
            )
        )
        rank = int(rank_result.scalar_one()) + 1

    visit_stmt = (
        select(
            func.count(func.distinct(Visit.poi_id)),
            func.count().filter(Visit.poi_visit_rank == 1),
        )
        .select_from(Visit)
        .where(Visit.user_id == user_id, Visit.deleted_at.is_(None))
    )
    if category_id is not None:
        visit_stmt = visit_stmt.join(Poi, Visit.poi_id == Poi.id).where(
            Poi.category_id == category_id
        )
    if since is not None:
        visit_stmt = visit_stmt.where(Visit.visited_at >= since)
    visit_result = await session.execute(visit_stmt)
    poi_count, first_finds = visit_result.one()

    return LeaderboardRow(
        user_id=user_id,
        display_name=display_name,
        points=points,
        rank=rank,
        poi_count=int(poi_count or 0),
        first_finds=int(first_finds or 0),
    )


async def list_point_events(
    session: AsyncSession,
    *,
    user_id: int,
    limit: int = 20,
    offset: int = 0,
) -> tuple[list[tuple[PointEvent, str | None]], int]:
    """List one user's ledger rows newest first, with the POI name when present."""
    if limit < 1 or limit > 100:
        raise ValueError("limit must be between 1 and 100")
    if offset < 0:
        raise ValueError("offset must be >= 0")

    total_result = await session.execute(
        select(func.count())
        .select_from(PointEvent)
        .where(PointEvent.user_id == user_id)
    )
    total = int(total_result.scalar_one())

    stmt = (
        select(PointEvent, Poi.name)
        .outerjoin(Poi, PointEvent.poi_id == Poi.id)
        .where(PointEvent.user_id == user_id)
        .order_by(PointEvent.created_at.desc(), PointEvent.id.desc())
        .limit(limit)
        .offset(offset)
    )
    result = await session.execute(stmt)
    return [(event, poi_name) for event, poi_name in result.all()], total


def config_int(config: dict[str, Any] | None, key: str, default: int) -> int:
    """Read an integer tunable from category config with a safe fallback."""
    if not config:
        return default
    value = config.get(key, default)
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _poi_effort(poi: Poi) -> tuple[float | None, int | None]:
    metadata = poi.metadata_ or {}
    elevation = metadata.get("elevation_m")
    strahler = metadata.get("strahler_order")
    elevation_m = float(elevation) if elevation is not None else None
    strahler_order = int(strahler) if strahler is not None else None
    return elevation_m, strahler_order


def _event_metadata(breakdown: PointsBreakdown, *, capped: bool = False) -> dict[str, Any]:
    return {
        "base_points": breakdown.base_points,
        "difficulty": breakdown.difficulty,
        "base_value": breakdown.base_value,
        "visit_rank": breakdown.visit_rank,
        "revisit_capped": capped,
    }


async def award_visit_points(
    session: AsyncSession,
    *,
    user: User,
    poi: Poi,
    category: Category,
    visit_id: int,
    rank: int | None,
    is_revisit: bool,
    paid_revisits: int,
) -> PointsBreakdown:
    """Score and persist a visit award as append-only ledger rows."""
    elevation_m, strahler_order = _poi_effort(poi)
    config = category.config or {}
    base_points = config_int(config, "base_points", DEFAULT_BASE_POINTS)
    if is_revisit:
        revisit_pct = config_int(config, "revisit_points_pct", DEFAULT_REVISIT_POINTS_PCT)
        max_paid = config_int(
            config, "max_paid_revisits_per_year", DEFAULT_MAX_PAID_REVISITS_PER_YEAR
        )
        capped = paid_revisits >= max_paid
        breakdown = score_revisit(
            base_points, elevation_m, strahler_order, revisit_pct, capped=capped
        )
        session.add(
            PointEvent(
                user_id=user.id,
                poi_id=poi.id,
                visit_id=visit_id,
                kind="revisit",
                points=breakdown.revisit_awarded,
                metadata_=_event_metadata(breakdown, capped=capped),
            )
        )
        await session.flush()
        return breakdown

    if rank is None:
        raise ValueError("first visit requires a poi_visit_rank")
    breakdown = score_first_visit(base_points, elevation_m, strahler_order, rank)
    session.add(
        PointEvent(
            user_id=user.id,
            poi_id=poi.id,
            visit_id=visit_id,
            kind="visit",
            points=breakdown.base_awarded,
            metadata_=_event_metadata(breakdown),
        )
    )
    if breakdown.discovery_bonus > 0:
        session.add(
            PointEvent(
                user_id=user.id,
                poi_id=poi.id,
                visit_id=visit_id,
                kind="discovery_bonus",
                points=breakdown.discovery_bonus,
                metadata_=_event_metadata(breakdown),
            )
        )
    await session.flush()
    return breakdown


def _not_reversed() -> Any:
    """Correlated EXISTS filter selecting positive events without a reversal."""
    reversal = aliased(PointEvent)
    return ~(
        select(reversal.id)
        .where(reversal.reverses_event_id == PointEvent.id)
        .exists()
    )


async def count_paid_revisits(
    session: AsyncSession, *, user_id: int, poi_id: int, since: datetime
) -> int:
    """Count paid revisit events in the window, ignoring reversed and zero rows."""
    stmt = (
        select(func.count())
        .select_from(PointEvent)
        .where(
            PointEvent.user_id == user_id,
            PointEvent.poi_id == poi_id,
            PointEvent.kind == "revisit",
            PointEvent.points > 0,
            PointEvent.created_at >= since,
            _not_reversed(),
        )
    )
    result = await session.execute(stmt)
    return int(result.scalar_one())


async def reverse_visit_points(session: AsyncSession, *, visit_id: int) -> int:
    """Write one negative reversal row per unreversed positive event of a visit."""
    stmt = (
        select(PointEvent)
        .where(
            PointEvent.visit_id == visit_id,
            PointEvent.reverses_event_id.is_(None),
            PointEvent.points > 0,
            _not_reversed(),
        )
        .order_by(PointEvent.id)
    )
    result = await session.execute(stmt)
    events = list(result.scalars().all())
    total = 0
    for event in events:
        session.add(
            PointEvent(
                user_id=event.user_id,
                poi_id=event.poi_id,
                visit_id=visit_id,
                reverses_event_id=event.id,
                kind="reversal",
                points=-event.points,
                metadata_={"reversed_kind": event.kind},
            )
        )
        total -= event.points
    await session.flush()
    return total


async def points_for_visit(session: AsyncSession, visit_id: int) -> PointsBreakdown | None:
    """Rebuild a visit breakdown from the ledger, net of reversals."""
    original = aliased(PointEvent)
    stmt = (
        select(PointEvent, original.kind)
        .outerjoin(original, PointEvent.reverses_event_id == original.id)
        .where(PointEvent.visit_id == visit_id)
        .order_by(PointEvent.id)
    )
    result = await session.execute(stmt)
    rows = list(result.all())
    if not rows:
        return None

    nets: dict[str, int] = {}
    anchor: PointEvent | None = None
    for event, reversed_kind in rows:
        kind = reversed_kind or event.kind
        nets[kind] = nets.get(kind, 0) + int(event.points)
        if (
            anchor is None
            and event.reverses_event_id is None
            and event.kind in ("visit", "revisit")
        ):
            anchor = event
    if anchor is None:
        return None

    metadata = anchor.metadata_ or {}
    base_awarded = nets.get("visit", 0)
    discovery_bonus = nets.get("discovery_bonus", 0)
    revisit_awarded = nets.get("revisit", 0)
    return PointsBreakdown(
        base_points=int(metadata.get("base_points", 0)),
        difficulty=float(metadata.get("difficulty", 1.0)),
        base_value=int(metadata.get("base_value", 0)),
        base_awarded=base_awarded,
        discovery_bonus=discovery_bonus,
        revisit_awarded=revisit_awarded,
        total=base_awarded + discovery_bonus + revisit_awarded,
        visit_rank=metadata.get("visit_rank"),
        revisit_capped=bool(metadata.get("revisit_capped", False)),
    )


async def total_points(session: AsyncSession, user_id: int) -> int:
    """Sum every ledger row for a user, reversals included."""
    stmt = select(func.coalesce(func.sum(PointEvent.points), 0)).where(
        PointEvent.user_id == user_id
    )
    result = await session.execute(stmt)
    return int(result.scalar_one())
