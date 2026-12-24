"""Auth dependencies - get_current_user via Bearer access token (§12)."""

from fastapi import Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from jwt import InvalidTokenError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import problem_response
from app.modules.auth.models import User
from app.modules.auth.service import decode_token, get_user_by_id


async def get_current_user(
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> User:
    auth = request.headers.get("Authorization")
    if not auth or not auth.lower().startswith("bearer "):
        raise _Unauthorized("Missing or invalid Authorization header")

    token = auth.split(" ", 1)[1].strip()
    if not token:
        raise _Unauthorized("Missing token")

    try:
        payload = decode_token(token)
    except InvalidTokenError as e:
        raise _Unauthorized(f"Invalid token: {e}") from e

    if payload.get("type") != "access":
        raise _Unauthorized("Invalid token type")

    sub = payload.get("sub")
    if sub is None:
        raise _Unauthorized("Invalid token: missing sub")

    try:
        user_id = int(sub)
    except ValueError as e:
        raise _Unauthorized("Invalid token sub") from e

    user = await get_user_by_id(session, user_id)
    if user is None:
        raise _Unauthorized("User not found")
    if not user.is_active:
        raise _Unauthorized("User inactive")
    return user


async def get_optional_current_user(
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> User | None:
    """Resolve the Bearer user when a header is present, otherwise None (§13.1).

    An Authorization header that is present but invalid still raises 401.
    """
    if not request.headers.get("Authorization"):
        return None
    return await get_current_user(request, session)


class _Unauthorized(Exception):
    def __init__(self, detail: str):
        self.detail = detail
        super().__init__(detail)


async def unauthorized_handler(request: Request, exc: _Unauthorized) -> JSONResponse:
    return problem_response(
        status=401,
        title="Unauthorized",
        detail=exc.detail,
        code="UNAUTHORIZED",
    )


async def require_admin(
    current_user: User = Depends(get_current_user),  # noqa: B008
) -> User:
    """Admin guard on top of get_current_user (§13.1 Admin role=admin).

    401 if unauth via get_current_user, 403 RFC7807 FORBIDDEN if role != admin.
    """
    if current_user.role != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return current_user
