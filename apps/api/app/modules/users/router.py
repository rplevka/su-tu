"""Users router — GET/PATCH /me placeholder (§13.1, using §12 auth)."""

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.users.schemas import PatchMeRequest, UserMeResponse

router = APIRouter()


@router.get("/me", response_model=UserMeResponse)
async def get_me(
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008, ARG001
):
    return current_user


@router.patch("/me", response_model=UserMeResponse)
async def patch_me(
    payload: PatchMeRequest,
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
):
    current_user.display_name = payload.display_name.strip()
    await session.commit()
    await session.refresh(current_user)
    return current_user
