"""Auth router - §12, §13.1."""

from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from jwt import InvalidTokenError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.db import get_session
from app.core.errors import problem_response
from app.modules.auth.models import User
from app.modules.auth.schemas import (
    InvitationValidateRequest,
    InvitationValidateResponse,
    LoginRequest,
    RefreshRequest,
    RegisterRequest,
    RegistrationConfigResponse,
)
from app.modules.auth.service import (
    create_access_token,
    create_refresh_token_payload,
    decode_token,
    get_refresh_by_jti,
    get_user_by_email,
    hash_password,
    store_refresh_token,
    verify_password,
)
from app.modules.invitations import service as invitation_service
from app.modules.invitations.service import (
    InvitationEmailMismatchError,
    InvitationInvalidError,
    InvitationStateError,
)

router = APIRouter()

# Used, revoked and expired tokens are gone for this registration attempt.
_INVITATION_STATE_ERRORS: dict[str, tuple[str, str]] = {
    "used": ("Invitation already used", "INVITATION_USED"),
    "revoked": ("Invitation revoked", "INVITATION_REVOKED"),
    "expired": ("Invitation expired", "INVITATION_EXPIRED"),
}


@router.get("/config")
async def auth_config() -> Any:
    """Public auth config - lets clients pick open or invite registration (§12)."""
    body = RegistrationConfigResponse(registration_mode=settings.registration_mode)
    return JSONResponse(content=body.model_dump(mode="json"))


@router.post("/invitations/validate")
async def validate_invitation(
    payload: InvitationValidateRequest,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    """Check a token for the register page. Never returns the invite role (§12)."""
    result = await invitation_service.validate_token(session, payload.token)
    body = InvitationValidateResponse(
        valid=result.valid,
        reason=result.reason,
        email=result.email if result.valid else None,
        expires_at=result.expires_at if result.valid else None,
    )
    return JSONResponse(content=body.model_dump(mode="json", exclude_none=True))


@router.post("/register", status_code=201)
async def register(
    payload: RegisterRequest,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    invitation = None
    if payload.invite_token:
        # Consume first: a bad token must fail before any user is created.
        try:
            invitation = await invitation_service.consume_invitation(
                session, payload.invite_token, payload.email
            )
        except InvitationInvalidError:
            await session.rollback()
            return problem_response(
                403, "Forbidden", "Invalid invitation", "INVALID_INVITATION"
            )
        except InvitationEmailMismatchError:
            await session.rollback()
            return problem_response(
                403,
                "Forbidden",
                "Invitation is bound to a different email",
                "INVITATION_EMAIL_MISMATCH",
            )
        except InvitationStateError as e:
            await session.rollback()
            detail, code = _INVITATION_STATE_ERRORS.get(
                e.reason, ("Invitation unavailable", "INVALID_INVITATION")
            )
            return problem_response(410, "Gone", detail, code)
        role = invitation.role
    else:
        if settings.registration_mode == "invite":
            return problem_response(
                403,
                "Forbidden",
                "Registration requires an invitation",
                "INVITE_REQUIRED",
            )
        # Check duplicate email early in open mode (§13.1 -> 409)
        existing = await get_user_by_email(session, payload.email)
        if existing is not None:
            return problem_response(409, "Conflict", "Email already registered", "EMAIL_TAKEN")
        role = "user"

    user = User(
        email=payload.email.lower(),
        display_name=payload.display_name,
        password_hash=hash_password(payload.password),
        provider="local",
        role=role,
        is_active=True,
    )
    session.add(user)
    try:
        await session.flush()
        if invitation is not None:
            invitation.used_by_user_id = user.id
        await session.commit()
        await session.refresh(user)
    except IntegrityError:
        # Duplicate email rolls back the used marker too, leaving the invite pending.
        await session.rollback()
        return problem_response(409, "Conflict", "Email already registered", "EMAIL_TAKEN")

    return {
        "id": user.id,
        "email": user.email,
        "display_name": user.display_name,
        "role": user.role,
        "created_at": user.created_at.isoformat() if user.created_at else None,
    }


@router.post("/login")
async def login(
    payload: LoginRequest,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    user = await get_user_by_email(session, payload.email)
    if user is None or not user.password_hash or not verify_password(
        payload.password, user.password_hash
    ):
        return problem_response(
            401,
            "Unauthorized",
            "Invalid email or password",
            "INVALID_CREDENTIALS",
        )
    if not user.is_active:
        return problem_response(401, "Unauthorized", "User inactive", "INVALID_CREDENTIALS")

    # Update last_login_at
    user.last_login_at = datetime.now(UTC)
    # Create tokens
    access = create_access_token(user.id)
    refresh, jti, exp = create_refresh_token_payload(user.id)
    await store_refresh_token(session, user.id, jti, exp)
    await session.commit()

    # Return both naming conventions for compatibility (§13.1 spec says {access,refresh})
    return JSONResponse(
        content={
            "access_token": access,
            "refresh_token": refresh,
            "access": access,
            "refresh": refresh,
            "token_type": "bearer",
        }
    )


@router.post("/refresh")
async def refresh(
    payload: RefreshRequest,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    token = payload.get_token()
    # Also allow Authorization header fallback for refresh token
    # if body token missing, try to read from request? But we have payload only.
    # We'll handle fallback via separate handling in router if needed - for now require body.
    if not token:
        return problem_response(
            401, "Unauthorized", "Missing refresh token", "INVALID_TOKEN"
        )

    try:
        claims = decode_token(token)
    except InvalidTokenError as e:
        return problem_response(
            401, "Unauthorized", f"Invalid refresh token: {e}", "INVALID_TOKEN"
        )

    if claims.get("type") != "refresh":
        return problem_response(
            401, "Unauthorized", "Invalid token type", "INVALID_TOKEN"
        )

    jti = claims.get("jti")
    sub = claims.get("sub")
    if not jti or not sub:
        return problem_response(
            401, "Unauthorized", "Invalid refresh token payload", "INVALID_TOKEN"
        )

    # Check revocation / existence (§12 jti revocation)
    rt = await get_refresh_by_jti(session, jti)
    if rt is None:
        return problem_response(
            401, "Unauthorized", "Refresh token revoked or not found", "INVALID_TOKEN"
        )

    # Check expiry in DB (defense)
    now = datetime.now(UTC)
    # rt.expires_at may be naive; ensure timezone aware comparison
    expires_at = rt.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    if expires_at < now:
        # expired -> delete and reject
        await session.delete(rt)
        await session.commit()
        return problem_response(401, "Unauthorized", "Refresh token expired", "INVALID_TOKEN")

    try:
        user_id = int(sub)
    except ValueError:
        return problem_response(401, "Unauthorized", "Invalid sub", "INVALID_TOKEN")

    # Verify user still exists/active
    result = await session.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        await session.delete(rt)
        await session.commit()
        return problem_response(401, "Unauthorized", "User not found or inactive", "INVALID_TOKEN")

    # Rotate: revoke old, issue new pair
    await session.delete(rt)
    await session.flush()

    new_access = create_access_token(user_id)
    new_refresh, new_jti, new_exp = create_refresh_token_payload(user_id)
    await store_refresh_token(session, user_id, new_jti, new_exp)
    await session.commit()

    return JSONResponse(
        content={
            "access_token": new_access,
            "refresh_token": new_refresh,
            "access": new_access,
            "refresh": new_refresh,
            "token_type": "bearer",
        }
    )


@router.post("/logout")
async def logout(
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    # Accept refresh token from body JSON or Authorization header
    token: str | None = None
    # Try to parse JSON body first
    try:
        body = await request.json()
        if isinstance(body, dict):
            token = body.get("refresh") or body.get("refresh_token")
    except Exception:
        pass

    if not token:
        # Try Authorization header (Bearer <refresh>)
        auth = request.headers.get("Authorization")
        if auth and auth.lower().startswith("bearer "):
            token = auth.split(" ", 1)[1].strip()

    if not token:
        return problem_response(
            401, "Unauthorized", "Missing refresh token", "INVALID_TOKEN"
        )

    try:
        claims = decode_token(token)
    except InvalidTokenError as e:
        return problem_response(
            401, "Unauthorized", f"Invalid token: {e}", "INVALID_TOKEN"
        )

    if claims.get("type") != "refresh":
        return problem_response(
            401, "Unauthorized", "Invalid token type for logout", "INVALID_TOKEN"
        )

    jti = claims.get("jti")
    if not jti:
        return problem_response(401, "Unauthorized", "Invalid token payload", "INVALID_TOKEN")

    rt = await get_refresh_by_jti(session, jti)
    if rt is None:
        return JSONResponse(content={"detail": "already logged out"}, status_code=200)
    await session.delete(rt)
    await session.commit()
    # 204 No Content per REST, but also allow 200
    return JSONResponse(content={"detail": "logged out"}, status_code=200)
