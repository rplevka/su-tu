"""Gamification router - leaderboard and points history (§13.1, §14 DDL)."""

from dataclasses import asdict
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import problem_response
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.gamification import service
from app.modules.gamification.achievements import get_user_achievements
from app.modules.gamification.models import PointEvent
from app.modules.gamification.schemas import (
    AchievementsMeResponse,
    LeaderboardResponse,
    LeaderboardRowResponse,
    PointEventListResponse,
)

router = APIRouter()


def _invalid_period(period: str) -> JSONResponse:
    return problem_response(
        422,
        "Validation Error",
        f"period must be one of {', '.join(service.PERIODS)}, got '{period}'",
        "VALIDATION_ERROR",
    )


def _event_payload(event: PointEvent, poi_name: str | None) -> dict[str, Any]:
    return {
        "id": event.id,
        "kind": event.kind,
        "points": event.points,
        "poi_id": event.poi_id,
        "poi_name": poi_name,
        "visit_id": event.visit_id,
        "reverses_event_id": event.reverses_event_id,
        "created_at": event.created_at.isoformat(),
        "metadata": event.metadata_ or {},
    }


@router.get("/leaderboard/me", response_model=LeaderboardRowResponse)
async def leaderboard_me(
    period: str = Query("all", description="all, year, or month"),
    category: str | None = Query(None, description="category slug filter"),
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    if period not in service.PERIODS:
        return _invalid_period(period)
    row = await service.get_user_leaderboard_row(
        session,
        user_id=current_user.id,
        period=period,
        category_slug=category,
    )
    return asdict(row)


@router.get("/leaderboard", response_model=LeaderboardResponse)
async def leaderboard(
    period: str = Query("all", description="all, year, or month"),
    category: str | None = Query(None, description="category slug filter"),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    if period not in service.PERIODS:
        return _invalid_period(period)
    try:
        rows, total = await service.get_leaderboard(
            session,
            period=period,
            category_slug=category,
            limit=limit,
            offset=offset,
        )
    except ValueError as e:
        return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")

    return {
        "items": [asdict(row) for row in rows],
        "total": total,
        "limit": limit,
        "offset": offset,
        "period": period,
    }


@router.get("/points/me", response_model=PointEventListResponse)
async def points_me(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    events, total = await service.list_point_events(
        session, user_id=current_user.id, limit=limit, offset=offset
    )
    return {
        "items": [_event_payload(event, poi_name) for event, poi_name in events],
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.get("/achievements/me", response_model=AchievementsMeResponse)
async def achievements_me(
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    return await get_user_achievements(session, user_id=current_user.id)
