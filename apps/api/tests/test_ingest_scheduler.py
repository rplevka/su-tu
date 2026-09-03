"""Weekly ingest scheduler tests - §6.4 (§17 pytest).

Covers run_weekly_ingest_once apply params, overlap skip, Telegram
success summary, failure notice, plus start/stop interval loop.
No real DB: AsyncSessionLocal, pipeline, and Telegram are mocked.
"""

import asyncio
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import app.modules.ingestion.scheduler as scheduler

pytestmark = pytest.mark.asyncio


def _fake_result() -> dict[str, Any]:
    return {
        "mode": "apply",
        "stats": {"raw": 8, "filtered": 1, "deduped": 1, "kept": 6},
        "confidence": {"high": 2, "medium": 2, "low": 2, "review_required": 4},
        "inserted": 6,
        "skipped_exists": 1,
        "skipped_nearby": 2,
        "updated": 3,
        "fixture": "sample.json",
        "source": "all",
    }


class _DummySessionCM:
    """Minimal async context manager mimicking AsyncSessionLocal()."""

    def __init__(self, session: Any) -> None:
        self._session = session

    async def __aenter__(self) -> Any:
        return self._session

    async def __aexit__(self, *args: Any) -> bool:
        return False


def _patch_session(dummy: Any = None) -> MagicMock:
    session = dummy if dummy is not None else object()
    return MagicMock(return_value=_DummySessionCM(session))


async def test_apply_params_passed_through() -> None:
    assert not scheduler._ingest_lock.locked()
    dummy = object()
    fake = _fake_result()
    with (
        patch.object(scheduler, "AsyncSessionLocal", _patch_session(dummy)),
        patch.object(
            scheduler, "run_ingest_pipeline", new=AsyncMock(return_value=fake)
        ) as pipe_mock,
        patch("app.core.alerts.send_telegram", new=AsyncMock(return_value=True)) as tg_mock,
    ):
        result = await scheduler.run_weekly_ingest_once()
    assert result == fake
    assert pipe_mock.call_count == 1
    _, kwargs = pipe_mock.call_args
    assert kwargs["limit"] is None
    assert kwargs["source"] == "all"
    assert kwargs["fixture"] is None
    assert kwargs["dry_run"] is False
    # Positional session is the one opened by AsyncSessionLocal.
    args, _ = pipe_mock.call_args
    assert args[0] is dummy
    assert tg_mock.call_count == 1


async def test_overlapping_runs_skip_second_pipeline_call() -> None:
    assert not scheduler._ingest_lock.locked()
    started = asyncio.Event()
    finish = asyncio.Event()
    fake = _fake_result()

    async def _slow_pipeline(*args: Any, **kwargs: Any) -> dict[str, Any]:
        started.set()
        await finish.wait()
        return fake

    with (
        patch.object(scheduler, "AsyncSessionLocal", _patch_session()),
        patch.object(
            scheduler, "run_ingest_pipeline", new=AsyncMock(side_effect=_slow_pipeline)
        ) as pipe_mock,
        patch("app.core.alerts.send_telegram", new=AsyncMock(return_value=True)) as tg_mock,
    ):
        try:
            first = asyncio.create_task(scheduler.run_weekly_ingest_once())
            assert await asyncio.wait_for(started.wait(), timeout=5) is True
            # Give the first run a moment to hold the lock inside the pipeline.
            await asyncio.sleep(0.05)
            second = await scheduler.run_weekly_ingest_once()
            assert second.get("skipped") is True
            assert pipe_mock.call_count == 1
            # Skipped run sends no extra Telegram notice.
            assert tg_mock.call_count == 0
        finally:
            finish.set()
        result = await asyncio.wait_for(first, timeout=5)
        assert result == fake
        assert pipe_mock.call_count == 1
        assert tg_mock.call_count == 1
    assert not scheduler._ingest_lock.locked()


async def test_success_sends_telegram_summary() -> None:
    assert not scheduler._ingest_lock.locked()
    fake = _fake_result()
    with (
        patch.object(scheduler, "AsyncSessionLocal", _patch_session()),
        patch.object(scheduler, "run_ingest_pipeline", new=AsyncMock(return_value=fake)),
        patch("app.core.alerts.send_telegram", new=AsyncMock(return_value=True)) as tg_mock,
    ):
        result = await scheduler.run_weekly_ingest_once()
    assert result == fake
    assert tg_mock.call_count == 1
    text = str(tg_mock.call_args[0][0])
    for token in (
        "apply",
        "all",
        "6",
        "mode",
        "inserted",
        "skipped_exists",
        "skipped_nearby",
        "updated",
        "source",
    ):
        assert token in text


async def test_pipeline_exception_sends_failure_notice() -> None:
    assert not scheduler._ingest_lock.locked()
    with (
        patch.object(scheduler, "AsyncSessionLocal", _patch_session()),
        patch.object(
            scheduler,
            "run_ingest_pipeline",
            new=AsyncMock(side_effect=RuntimeError("boom")),
        ),
        patch("app.core.alerts.send_telegram", new=AsyncMock(return_value=True)) as tg_mock,
    ):
        with pytest.raises(RuntimeError, match="boom"):
            await scheduler.run_weekly_ingest_once()
    assert tg_mock.call_count == 1
    text = str(tg_mock.call_args[0][0]).lower()
    assert "fail" in text
    assert "boom" in text or "runtimeerror" in text
    assert not scheduler._ingest_lock.locked()


async def test_start_stop_scheduler_loops_on_interval() -> None:
    assert not scheduler._ingest_lock.locked()
    with patch.object(
        scheduler, "run_weekly_ingest_once", new=AsyncMock(return_value=_fake_result())
    ) as once_mock:
        task = scheduler.start_ingest_scheduler(interval_seconds=1)
        assert isinstance(task, asyncio.Task)
        await scheduler.stop_ingest_scheduler(task)
        assert task.cancelled() or task.done()
        assert once_mock.call_count == 0

    with patch.object(
        scheduler, "run_weekly_ingest_once", new=AsyncMock(return_value=_fake_result())
    ) as once_mock:
        task = scheduler.start_ingest_scheduler(interval_seconds=0.05)
        try:
            await asyncio.sleep(0.25)
            assert once_mock.call_count >= 2
        finally:
            await scheduler.stop_ingest_scheduler(task)
        assert task.done()
