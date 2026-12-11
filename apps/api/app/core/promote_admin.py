"""Bootstrap CLI - promote an existing user to admin (§12 auth, deploy order).

Usage:
    uv run python -m app.core.promote_admin anna@example.com

Prints `promoted <email>` on success or `user not found`. The email is
normalized to lowercase before lookup. Use this to create the first admin
before registration switches to invite mode.
"""

import argparse
import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.modules.auth.models import User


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
    parser.add_argument("email", help="Existing user email")
    args = parser.parse_args(argv)
    promoted = asyncio.run(promote(args.email))
    return 0 if promoted else 1


if __name__ == "__main__":
    raise SystemExit(main())
