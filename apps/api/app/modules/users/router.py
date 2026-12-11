"""Users router - GET/PATCH /me + stats/export/delete (§13.1, §4, §12)."""

from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import RefreshToken, User
from app.modules.users.schemas import (
    ByCategoryStat,
    MeStatsResponse,
    PatchMeRequest,
    UserMeResponse,
)
from app.modules.users.service import get_user_stats
from app.modules.visits.models import Visit

router = APIRouter()


@router.get("/me/stats", response_model=MeStatsResponse)
async def get_me_stats(
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> MeStatsResponse:
    data = await get_user_stats(session, current_user.id)
    # Validate shape via pydantic for by_category
    by_cat = [ByCategoryStat(**row) for row in data["by_category"]]
    resp = MeStatsResponse(
        total=data["total"],
        total_collected=data["total_collected"],
        collected=data["collected"],
        total_pois=data["total_pois"],
        total_published=data["total_published"],
        completion_pct=data["completion_pct"],
        completion=data["completion"],
        by_category=by_cat,
    )
    return resp


@router.get("/me/export")
async def export_me(
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> JSONResponse:
    # GDPR export per §13.1 - user + visits
    result = await session.execute(
        select(Visit)
        .where(Visit.user_id == current_user.id, Visit.deleted_at.is_(None))
        .order_by(Visit.visited_at)
    )
    visits = list(result.scalars().all())
    visits_payload = [
        {
            "id": v.id,
            "poi_id": v.poi_id,
            "visited_at": v.visited_at.isoformat() if v.visited_at else None,
            "distance_m": v.distance_m,
            "client_uuid": v.client_uuid,
        }
        for v in visits
    ]
    # Reuse stats for export context
    stats = await get_user_stats(session, current_user.id)
    payload = {
        "user": {
            "id": current_user.id,
            "email": current_user.email,
            "display_name": current_user.display_name,
            "role": current_user.role,
            "created_at": current_user.created_at.isoformat() if current_user.created_at else None,
        },
        "visits": visits_payload,
        "stats": stats,
        "exported_at": __import__("datetime").datetime.now(__import__("datetime").UTC).isoformat(),
    }
    return JSONResponse(content=payload)


@router.delete("/me")
async def delete_me(
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> JSONResponse:
    # GDPR delete per §13.1, §12 - hard delete PII, cascade visits + refresh tokens
    user_id = current_user.id
    # Delete refresh tokens first (cascade would also handle)
    await session.execute(delete(RefreshToken).where(RefreshToken.user_id == user_id))
    # Visits cascade via FK but explicit delete for clarity
    await session.execute(delete(Visit).where(Visit.user_id == user_id))
    await session.execute(delete(User).where(User.id == user_id))
    await session.commit()
    return JSONResponse(content={"detail": "Account deleted", "user_id": user_id})


@router.get("/me", response_model=UserMeResponse)
async def get_me(
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008, ARG001
) -> Any:
    return current_user


@router.patch("/me", response_model=UserMeResponse)
async def patch_me(
    payload: PatchMeRequest,
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    current_user.display_name = payload.display_name.strip()
    await session.commit()
    await session.refresh(current_user)
    return current_user
