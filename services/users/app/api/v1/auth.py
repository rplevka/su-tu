from datetime import timedelta
import uuid

from fastapi import APIRouter, Depends, HTTPException, Header, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.security import create_token, decode_token, verify_password
from app.db.session import get_session
from app.repositories.user import UserRepository
from app.schemas.auth import (
    AcceptInvitePayload,
    AuthResponse,
    LoginPayload,
    RefreshPayload,
    RegisterPayload,
    UserAuthResponse,
)
from app.schemas.user import UserCreate

router = APIRouter(prefix="/auth", tags=["auth"])


def get_user_repo(session: AsyncSession = Depends(get_session)) -> UserRepository:
    return UserRepository(session)


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(
    payload: RegisterPayload, repo: UserRepository = Depends(get_user_repo)
) -> dict[str, str]:
    existing_user = await repo.get_by_email(payload.email)
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email already registered",
        )

    base_username = payload.email.split("@")[0]
    username = base_username
    counter = 1
    while await repo.get_by_username(username):
        username = f"{base_username}_{counter}"
        counter += 1

    user_in = UserCreate(
        email=payload.email,
        username=username,
        full_name=base_username,
        password=payload.password,
    )
    await repo.create(user_in)
    return {"message": "Account created successfully"}


@router.post("/login", response_model=AuthResponse)
async def login(
    payload: LoginPayload, repo: UserRepository = Depends(get_user_repo)
) -> AuthResponse:
    user = await repo.get_by_email(payload.email)
    if not user or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Inactive user account",
        )

    access_token = create_token(
        {"sub": str(user.id), "type": "access"},
        settings.secret_key,
        timedelta(minutes=settings.access_token_expire_minutes),
    )
    refresh_token = create_token(
        {"sub": str(user.id), "type": "refresh"},
        settings.secret_key,
        timedelta(days=7),
    )

    display_name = user.full_name or user.username or user.email
    return AuthResponse(
        user=UserAuthResponse(id=str(user.id), email=user.email, displayName=display_name),
        token=access_token,
        refreshToken=refresh_token,
    )


@router.post("/refresh")
async def refresh(payload: RefreshPayload) -> dict[str, str]:
    token_data = decode_token(payload.refreshToken, settings.secret_key)
    if not token_data or token_data.get("type") != "refresh":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token",
        )

    user_id = token_data.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token payload",
        )

    new_access_token = create_token(
        {"sub": user_id, "type": "access"},
        settings.secret_key,
        timedelta(minutes=settings.access_token_expire_minutes),
    )
    return {"token": new_access_token}


@router.get("/me")
async def me(
    authorization: str | None = Header(None),
    repo: UserRepository = Depends(get_user_repo),
) -> dict[str, UserAuthResponse]:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid Authorization header",
        )

    token = authorization.split(" ")[1]
    token_data = decode_token(token, settings.secret_key)
    if not token_data or token_data.get("type") != "access":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
        )

    user_id_str = token_data.get("sub")
    try:
        user_id = uuid.UUID(user_id_str)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid user ID in token",
        )

    user = await repo.get_by_id(user_id)
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found or inactive",
        )

    display_name = user.full_name or user.username or user.email
    return {
        "user": UserAuthResponse(
            id=str(user.id), email=user.email, displayName=display_name
        )
    }


@router.post("/accept-invite", response_model=AuthResponse)
async def accept_invite(
    payload: AcceptInvitePayload, repo: UserRepository = Depends(get_user_repo)
) -> AuthResponse:
    token_data = decode_token(payload.token, settings.secret_key)
    email = token_data.get("email") if token_data else f"user_{uuid.uuid4().hex[:6]}@example.com"

    existing = await repo.get_by_email(email)
    if existing:
        user = existing
    else:
        username = payload.displayName.replace(" ", "_").lower()
        user_in = UserCreate(
            email=email,
            username=username,
            full_name=payload.displayName,
            password=payload.password,
        )
        user = await repo.create(user_in)

    access_token = create_token(
        {"sub": str(user.id), "type": "access"},
        settings.secret_key,
        timedelta(minutes=settings.access_token_expire_minutes),
    )
    refresh_token = create_token(
        {"sub": str(user.id), "type": "refresh"},
        settings.secret_key,
        timedelta(days=7),
    )
    return AuthResponse(
        user=UserAuthResponse(
            id=str(user.id), email=user.email, displayName=payload.displayName
        ),
        token=access_token,
        refreshToken=refresh_token,
    )
