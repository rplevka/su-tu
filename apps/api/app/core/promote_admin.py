"""Bootstrap CLI - promote an existing user to admin (§12 auth, deploy order).

Usage:
    uv run python -m app.core.promote_admin --email anna@example.com

A positional email is also accepted for convenience. Prints `promoted <email>`
on success or `user not found`. The email is normalized to lowercase before
lookup. Use this to create the first admin before registration switches to
invite mode.
"""

import argparse
import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.modules.auth.models import User


def _is_valid_email(value: str) -> bool:
    """Cheap RFC-ish shape check, matching the auth register validation."""
    candidate = value.strip().lower()
    if " " in candidate or "@" not in candidate:
        return False
    parts = candidate.split("@")
    return len(parts) == 2 and bool(parts[0]) and bool(parts[1]) and "." in parts[1]


async def promote(email: str) -> bool:
    """Set role='admin' for an existing user. Return False when absent.

    A dedicated NullPool engine keeps the one-shot CLI independent of the
    shared app engine, which may hold connections bound to another event loop
    in tests.
    """
    normalized = email.strip().lower()
    engine = create_async_engine(settings.database_url, poolclass=NullPool, future=True)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with session_factory() as session:
            result = await session.execute(select(User).where(User.email == normalized))
            user = result.scalar_one_or_none()
            if user is None:
                print("user not found")
                return False
            user.role = "admin"
            await session.commit()
            print(f"promoted {normalized}")
            return True
    finally:
        await engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Promote a su-tu user to admin")
    parser.add_argument("positional_email", nargs="?", metavar="email", help="Existing user email")
    parser.add_argument("--email", dest="email_flag", help="Existing user email")
    args = parser.parse_args(argv)
    email = args.email_flag or args.positional_email
    if not email:
        parser.error("email is required: use --email <email>")
    if not _is_valid_email(email):
        parser.error("invalid email format")
    promoted = asyncio.run(promote(email))
    return 0 if promoted else 1


if __name__ == "__main__":
    raise SystemExit(main())
