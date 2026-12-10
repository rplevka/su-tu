"""Auth service - Argon2 + JWT access 15m + refresh 30d with jti revocation (§12)."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from jose import jwt
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.modules.auth.models import RefreshToken, User

_ph = PasswordHasher()

# ---------------------------------------------------------------------------
# Password hashing (Argon2 via argon2-cffi) per §12 "email + password only (Argon2)"
# ---------------------------------------------------------------------------


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return _ph.verify(hashed, plain)
    except VerifyMismatchError:
        return False
    except Exception:
        return False


# ---------------------------------------------------------------------------
# JWT helpers §12 - JWT access 15m, refresh 30d rotation, jti stored
# ---------------------------------------------------------------------------


def _now_utc() -> datetime:
    return datetime.now(UTC)


def create_access_token(user_id: int) -> str:
    now = _now_utc()
    exp = now + timedelta(minutes=settings.jwt_access_token_expire_minutes)
    jti = uuid.uuid4().hex
    payload = {
        "sub": str(user_id),
        "exp": exp,
        "iat": now,
        "jti": jti,
        "type": "access",
    }
    return str(jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm))


def create_refresh_token_payload(user_id: int) -> tuple[str, str, datetime]:
    now = _now_utc()
    exp = now + timedelta(days=settings.jwt_refresh_token_expire_days)
    jti = uuid.uuid4().hex
    payload = {
        "sub": str(user_id),
        "exp": exp,
        "iat": now,
        "jti": jti,
        "type": "refresh",
    }
    token = jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithm)
    return token, jti, exp


async def store_refresh_token(
    session: AsyncSession, user_id: int, jti: str, expires_at: datetime
) -> RefreshToken:
    rt = RefreshToken(user_id=user_id, jti=jti, expires_at=expires_at)
    session.add(rt)
    await session.flush()
    return rt


def decode_token(token: str) -> dict[str, Any]:
    """Decode and verify signature/exp. Raises JWTError on failure."""
    return cast(
        dict[str, Any],
        jwt.decode(token, settings.secret_key, algorithms=[settings.jwt_algorithm]),
    )


async def get_user_by_email(session: AsyncSession, email: str) -> User | None:
    result = await session.execute(select(User).where(User.email == email.lower()))
    return result.scalar_one_or_none()


async def get_user_by_id(session: AsyncSession, user_id: int) -> User | None:
    result = await session.execute(select(User).where(User.id == user_id))
    return result.scalar_one_or_none()


async def get_refresh_by_jti(session: AsyncSession, jti: str) -> RefreshToken | None:
    result = await session.execute(select(RefreshToken).where(RefreshToken.jti == jti))
    return result.scalar_one_or_none()


async def revoke_refresh_by_jti(session: AsyncSession, jti: str) -> bool:
    rt = await get_refresh_by_jti(session, jti)
    if rt is None:
        return False
    await session.delete(rt)
    await session.flush()
    return True


async def create_token_pair(session: AsyncSession, user_id: int) -> tuple[str, str]:
    """Create access + refresh, store refresh jti, commit. Returns (access, refresh)."""
    access = create_access_token(user_id)
    refresh, jti, exp = create_refresh_token_payload(user_id)
    await store_refresh_token(session, user_id, jti, exp)
    await session.commit()
    return access, refresh
