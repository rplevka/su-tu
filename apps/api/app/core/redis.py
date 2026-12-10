"""Redis client (§7 - cache + rate limit)."""

from typing import Any

import redis.asyncio as redis

from app.core.config import settings

# Short timeouts so local tests (host `redis`) don't hang 8s on DNS (§10 cache optional).
redis_client = redis.from_url(
    settings.redis_url,
    decode_responses=True,
    socket_connect_timeout=0.25,
    socket_timeout=0.25,
    retry_on_timeout=False,
)


async def get_redis() -> Any:
    return redis_client
