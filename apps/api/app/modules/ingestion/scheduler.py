"""Weekly ingestion scheduler - reuses the manual pipeline (§6.4).

Stdlib asyncio only, no new dependencies. Manual POST /admin/ingest/run
still applies to staging_pois; this scheduler triggers the same apply
path on its interval with overlap guard and Telegram notices.
"""

import asyncio
import logging
from typing import Any

from app.core.db import AsyncSessionLocal
from app.modules.ingestion.service import run_ingest_pipeline

logger = logging.getLogger(__name__)

_ingest_lock: asyncio.Lock = asyncio.Lock()
"""Module-level overlap guard: skip a run while one is in progress."""

WEEK_SECONDS = 604800


async def run_weekly_ingest_once() -> dict[str, Any]:
    """Run one weekly ingest apply and send a Telegram summary.

    Opens a new AsyncSession, calls run_ingest_pipeline with
    limit=None, source="all", fixture=None, dry_run=False (same apply
    path as POST /admin/ingest/run), sends a Telegram summary
    containing mode, inserted, skipped_exists, skipped_nearby, updated,
    and source, then returns the pipeline result dict.

    When another run is in progress the second run is skipped without
    calling the pipeline. All exceptions trigger a Telegram failure
    notice before re-raising.
    """
    if _ingest_lock.locked():
        logger.info("weekly ingest skipped: previous run still in progress")
        return {"skipped": True, "reason": "already running", "mode": "skipped"}
    async with _ingest_lock:
        try:
            async with AsyncSessionLocal() as session:
                result = await run_ingest_pipeline(
                    session,
                    limit=None,
                    source="all",
                    fixture=None,
                    dry_run=False,
                )
            try:
                from app.core.alerts import send_telegram

                summary = (
                    "su-tu weekly ingest "
                    f"mode={result.get('mode')} "
                    f"source={result.get('source')} "
                    f"inserted={result.get('inserted')} "
                    f"skipped_exists={result.get('skipped_exists')} "
                    f"skipped_nearby={result.get('skipped_nearby')} "
                    f"updated={result.get('updated')}"
                )
                await send_telegram(summary[:4000])
            except Exception:
                logger.warning("weekly ingest summary telegram failed", exc_info=True)
            return result
        except Exception as exc:
            try:
                from app.core.alerts import send_telegram

                await send_telegram(
                    f"su-tu weekly ingest failed: {type(exc).__name__}: {exc}"[:4000]
                )
            except Exception:
                pass
            raise


async def _scheduler_loop(interval_seconds: float) -> None:
    """Sleep then run forever until cancelled."""
    while True:
        await asyncio.sleep(interval_seconds)
        try:
            await run_weekly_ingest_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("weekly ingest run failed")
            continue


def start_ingest_scheduler(interval_seconds: float = 604800) -> asyncio.Task[None]:
    """Start the weekly loop, returning the background asyncio.Task."""
    return asyncio.create_task(_scheduler_loop(interval_seconds))


async def stop_ingest_scheduler(task: asyncio.Task[None]) -> None:
    """Cancel the scheduler task and await its shutdown."""
    task.cancel()
    try:
        await task
    except asyncio.CancelledError:
        pass
