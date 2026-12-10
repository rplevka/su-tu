"""Points ledger operations - append-only awards and reversals (§14 DDL).

Awards write one positive event per points kind. Undo writes one negative
`reversal` event per positive event, so a visit's net points stay auditable.
"""

from datetime import datetime
from typing import Any

from sqlalchemy import func, select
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

DEFAULT_BASE_POINTS = 100
DEFAULT_REVISIT_POINTS_PCT = 25
DEFAULT_MAX_PAID_REVISITS_PER_YEAR = 4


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
