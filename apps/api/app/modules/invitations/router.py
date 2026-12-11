"""Admin invitation routes - create, list, revoke (§12, §13.1).

Mounted under /api/v1/admin. Every route requires an admin and writes the
existing structured admin action log. Raw tokens never appear here except in
the create response URL.
"""

from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import problem_response
from app.core.logging import get_request_id_from_request
from app.modules.auth.dependencies import require_admin
from app.modules.auth.models import User
from app.modules.ingestion.service import log_admin_action
from app.modules.invitations import service
from app.modules.invitations.schemas import (
    InvitationCreateRequest,
    InvitationCreateResponse,
    InvitationItem,
    InvitationListResponse,
    InvitationRevokeResponse,
    InvitationStatusFilter,
)

router = APIRouter()


@router.post("/invitations", status_code=201)
async def create_invitation(
    payload: InvitationCreateRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008
) -> Any:
    """Create a single-use invitation. The URL is the only token appearance."""
    request_id = get_request_id_from_request(request)
    invitation, raw = await service.create_invitation(
        session,
        admin=admin,
        role=payload.role,
        email=payload.email,
        expires_in_days=payload.expires_in_days,
        note=payload.note,
    )
    log_admin_action(
        admin.id,
        "invitation.create",
        f"invitation:{invitation.id}",
        {
            "role": invitation.role,
            "has_email": invitation.email is not None,
            "expires_at": invitation.expires_at.isoformat(),
            "has_note": invitation.note is not None,
        },
        request_id,
    )
    body = InvitationCreateResponse(
        id=invitation.id,
        url=service.invite_url(raw),
        role=invitation.role,
        email=invitation.email,
        expires_at=invitation.expires_at,
        created_at=invitation.created_at,
    )
    return JSONResponse(content=body.model_dump(mode="json"), status_code=201)


@router.get("/invitations")
async def list_invitations(
    status: InvitationStatusFilter = Query("all"),  # noqa: B008
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008, ARG001
) -> Any:
    """List invitations by derived status without tokens or hashes."""
    try:
        rows, total = await service.list_invitations(
            session, status=status, limit=limit, offset=offset
        )
    except ValueError as e:
        return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")
    body = InvitationListResponse(
        items=[InvitationItem(**service.invitation_to_dict(row)) for row in rows],
        total=total,
        limit=limit,
        offset=offset,
    )
    return JSONResponse(content=body.model_dump(mode="json"))


@router.post("/invitations/{invitation_id}/revoke")
async def revoke_invitation(
    invitation_id: int,
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008
) -> Any:
    """Revoke a pending or expired invitation. Used and revoked are 409."""
    request_id = get_request_id_from_request(request)
    try:
        invitation = await service.revoke_invitation(session, invitation_id, admin)
    except service.InvitationNotFoundError:
        return problem_response(
            404, "Not Found", f"Invitation {invitation_id} not found", "NOT_FOUND"
        )
    except service.InvitationConflictError as e:
        return problem_response(409, "Conflict", str(e), "CONFLICT")
    log_admin_action(
        admin.id,
        "invitation.revoke",
        f"invitation:{invitation.id}",
        {"revoked_at": invitation.revoked_at.isoformat() if invitation.revoked_at else None},
        request_id,
    )
    body = InvitationRevokeResponse(
        invitation=InvitationItem(**service.invitation_to_dict(invitation))
    )
    return JSONResponse(content=body.model_dump(mode="json"))
