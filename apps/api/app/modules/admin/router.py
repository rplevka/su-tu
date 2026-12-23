"""Admin users and submissions router - list users, deactivate, reject visits."""

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import problem_response
from app.core.logging import get_request_id_from_request
from app.modules.admin import service
from app.modules.admin.schemas import AdminUserPatchRequest
from app.modules.auth.dependencies import require_admin
from app.modules.auth.models import User
from app.modules.ingestion.service import log_admin_action

router = APIRouter()


@router.get("/users")
async def list_users(
    q: str | None = Query(None, max_length=200, description="search email or display name"),
    status: str = Query("all", description="all, active or inactive"),
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008, ARG001
) -> Any:
    if status not in ("all", "active", "inactive"):
        return problem_response(
            422,
            "Validation Error",
            "status must be one of all, active, inactive",
            "VALIDATION_ERROR",
        )
    items, total = await service.list_users(
        session, q=q, status=status, limit=limit, offset=offset
    )
    return JSONResponse(
        content={"items": items, "total": total, "limit": limit, "offset": offset}
    )


@router.patch("/users/{user_id}")
async def patch_user(
    user_id: int,
    payload: AdminUserPatchRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008
) -> Any:
    try:
        item = await service.set_user_active(
            session, admin=admin, user_id=user_id, is_active=payload.is_active
        )
    except service.AdminUserNotFound:
        return problem_response(404, "Not Found", f"User {user_id} not found", "NOT_FOUND")
    except service.CannotDeactivateSelf:
        return problem_response(
            409,
            "Conflict",
            "Cannot deactivate your own admin account",
            "CANNOT_DEACTIVATE_SELF",
        )
    log_admin_action(
        admin.id,
        "users.patch",
        f"user:{user_id}",
        {"is_active": payload.is_active},
        get_request_id_from_request(request),
    )
    return JSONResponse(content=item)


@router.get("/users/{user_id}/visits")
async def list_user_visits(
    user_id: int,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008, ARG001
) -> Any:
    try:
        user_dict, items, total = await service.list_user_visits(
            session, user_id=user_id, limit=limit, offset=offset
        )
    except service.AdminUserNotFound:
        return problem_response(404, "Not Found", f"User {user_id} not found", "NOT_FOUND")
    return JSONResponse(
        content={
            "user": user_dict,
            "items": items,
            "total": total,
            "limit": limit,
            "offset": offset,
        }
    )


@router.delete("/visits/{visit_id}")
@router.post("/visits/{visit_id}/reject")
async def reject_visit(
    visit_id: int,
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008
) -> Any:
    try:
        item = await service.reject_visit(session, visit_id)
    except service.AdminVisitNotFound:
        return problem_response(404, "Not Found", f"Visit {visit_id} not found", "NOT_FOUND")
    except service.AdminVisitAlreadyRemoved:
        return problem_response(
            409,
            "Conflict",
            f"Visit {visit_id} was already removed",
            "VISIT_ALREADY_REMOVED",
        )
    log_admin_action(
        admin.id,
        "visits.reject",
        f"visit:{visit_id}",
        {"user_id": item["user_id"], "poi_id": item["poi_id"]},
        get_request_id_from_request(request),
    )
    return JSONResponse(content={"visit": item})
