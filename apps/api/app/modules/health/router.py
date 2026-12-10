"""Health plus metrics - liveness, DB check, Prometheus text (§16).

GET /health checks DB with SELECT 1 and alerts fail-open via Telegram
when DB is down. GET /metrics is public (no auth) for Prometheus
scraping on the hobby VM, reads only, fail-open when DB is down.
"""

import logging
import time
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import problem_response

router = APIRouter()
logger = logging.getLogger(__name__)


async def _check_db(session: AsyncSession) -> None:
    await session.execute(text("SELECT 1"))


@router.get("/health")
async def health(
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    """Liveness plus DB check, 503 with alert when DB is down (§16)."""
    try:
        from app.core.logging import get_request_id_from_request

        request_id = get_request_id_from_request(request)
    except Exception:
        request_id = None
    try:
        await _check_db(session)
        return {"status": "ok", "service": "su-tu-api", "version": "0.1.0", "db": "up"}
    except Exception as exc:
        try:
            from app.core.alerts import send_telegram

            suffix = f" request_id={request_id}" if request_id else ""
            await send_telegram(f"su-tu API DB down on GET /health: {type(exc).__name__}{suffix}")
        except Exception:
            pass
        try:
            logger.warning(
                "health DB down",
                extra={
                    "request_id": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status": 503,
                },
            )
        except Exception:
            logger.warning("health DB down: %s", type(exc).__name__)
        return problem_response(
            503, "Service Unavailable", "Database unavailable", "DB_UNAVAILABLE"
        )


@router.get("/health/db", tags=["health"])
async def health_db(
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    """DB plus PostGIS check with fail-open alert (§16)."""
    try:
        from app.core.logging import get_request_id_from_request

        request_id = get_request_id_from_request(request)
    except Exception:
        request_id = None
    try:
        await _check_db(session)
        try:
            postgis = (await session.execute(text("SELECT PostGIS_version()"))).scalar()
        except Exception:
            postgis = None
        return {"status": "ok", "db": "up", "postgis": str(postgis) if postgis else "unknown"}
    except Exception as exc:
        try:
            from app.core.alerts import send_telegram

            suffix = f" request_id={request_id}" if request_id else ""
            msg = f"su-tu API DB down on GET /health/db: {type(exc).__name__}{suffix}"
            await send_telegram(msg)
        except Exception:
            pass
        try:
            logger.warning(
                "health/db DB down",
                extra={
                    "request_id": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status": 503,
                },
            )
        except Exception:
            logger.warning("health/db DB down: %s", type(exc).__name__)
        return problem_response(
            503, "Service Unavailable", "Database unavailable", "DB_UNAVAILABLE"
        )


@router.get("/metrics", include_in_schema=False)
async def metrics(
    request: Request, session: AsyncSession = Depends(get_session)  # noqa: B008
) -> Response:
    """Prometheus text format without client lib (§16).

    Public with no auth so Prometheus can scrape without credentials.
    Hobby VM is firewalled, no PII in output. Reads only, no DB writes.
    Metrics: su_tu_up, su_tu_uptime_seconds, http_requests_total by
    route/method/status (cheap in-memory counts in app.state), plus
    staging_pois_total by status/confidence via single GROUP BY and
    visits_total. When DB is down, returns uptime metrics with a comment.
    Request ID is taken from request.state for log correlation (§16).
    """
    try:
        from app.core.logging import get_request_id_from_request

        request_id = get_request_id_from_request(request)
    except Exception:
        request_id = None
    try:
        method_name = request.method
    except Exception:
        method_name = None
    try:
        path_name = request.url.path
    except Exception:
        path_name = None
    start = getattr(request.app.state, "start_time", None)
    if not isinstance(start, (int, float)):
        start = time.time()
    uptime = max(0.0, time.time() - float(start))
    counts = getattr(request.app.state, "request_counts", {}) or {}

    lines = [
        "# HELP su_tu_up Whether the API is up.",
        "# TYPE su_tu_up gauge",
        "su_tu_up 1",
        "# HELP su_tu_uptime_seconds Seconds since process start.",
        "# TYPE su_tu_uptime_seconds counter",
        f"su_tu_uptime_seconds {uptime:.3f}",
        "# HELP http_requests_total Total HTTP requests.",
        "# TYPE http_requests_total counter",
    ]
    try:
        for key in sorted(counts.keys()):
            route, method, status = key
            value = counts.get(key, 0)
            safe_route = str(route).replace("\\", "\\\\").replace('"', '\\"')
            safe_method = str(method).replace('"', "")
            safe_status = str(status).replace('"', "")
            lines.append(
                f'http_requests_total{{route="{safe_route}",'
                f'method="{safe_method}",status="{safe_status}"}} {int(value)}'
            )
    except Exception:
        pass

    try:
        staging_rows = (
            await session.execute(
                text(
                    "SELECT status, confidence, count(*) "
                    "FROM staging_pois GROUP BY status, confidence"
                )
            )
        ).fetchall()
        visits_total = (await session.execute(text("SELECT count(*) FROM visits"))).scalar()
        visits_total = int(visits_total or 0)
        lines.append("# HELP staging_pois_total Staging POIs by status and confidence.")
        lines.append("# TYPE staging_pois_total gauge")
        for status, confidence, cnt in staging_rows:
            lines.append(
                f'staging_pois_total{{status="{status}",confidence="{confidence}"}} {int(cnt)}'
            )
        lines.append("# HELP visits_total Total visits.")
        lines.append("# TYPE visits_total counter")
        lines.append(f"visits_total {visits_total}")
    except Exception as exc:
        try:
            logger.warning(
                "metrics DB unavailable",
                extra={
                    "request_id": request_id,
                    "method": method_name,
                    "path": path_name,
                    "status": 200,
                },
            )
        except Exception:
            logger.warning("metrics DB unavailable: %s", type(exc).__name__)
        lines.append("# DB unavailable, staging and visits omitted")
        try:
            await session.rollback()
        except Exception:
            pass

    body = "\n".join(lines) + "\n"
    return Response(content=body, media_type="text/plain; version=0.0.4; charset=utf-8")
