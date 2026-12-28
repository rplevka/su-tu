"""FastAPI app factory - lean monolith (§7, §16 observability)."""

import asyncio
import logging
import os
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import settings
from app.core.errors import (
    http_exception_handler,
    unhandled_exception_handler,
    validation_exception_handler,
)
from app.core.logging import request_id_var, resolve_request_id, setup_logging
from app.modules.admin.router import router as admin_users_router
from app.modules.auth.dependencies import _Unauthorized, unauthorized_handler
from app.modules.auth.router import router as auth_router
from app.modules.gamification.router import router as gamification_router
from app.modules.health.router import router as health_router
from app.modules.ingestion.router import router as admin_router
from app.modules.ingestion.scheduler import start_ingest_scheduler, stop_ingest_scheduler
from app.modules.invitations.router import router as invitations_router
from app.modules.pois.router import router as pois_router
from app.modules.users.router import router as users_router
from app.modules.visits.router import photo_router as visit_photos_router
from app.modules.visits.router import router as visits_router


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Start/stop the weekly ingest scheduler (§6.4).

    The task runs only when env INGEST_CRON_ENABLED=true, with interval
    override from env INGEST_INTERVAL_SECONDS (default 604800 = 1 week).
    Manual POST /admin/ingest/run is unaffected.
    """
    task: asyncio.Task[None] | None = None
    try:
        enabled = os.getenv("INGEST_CRON_ENABLED", "").strip().lower() == "true"
        if enabled:
            raw_interval = os.getenv("INGEST_INTERVAL_SECONDS", "604800")
            try:
                interval = float(str(raw_interval).strip())
            except (ValueError, AttributeError):
                interval = 604800.0
            if interval <= 0:
                interval = 604800.0
            task = start_ingest_scheduler(interval_seconds=interval)
            app.state.ingest_scheduler_task = task
        yield
    finally:
        if task is not None:
            try:
                await stop_ingest_scheduler(task)
            except Exception:
                pass


app = FastAPI(
    title="su-tu API",
    version="0.1.0",
    description="Czech sibling to hory.app - soutoky & prameny (§1 Goals).",
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
    lifespan=lifespan,
)

# RFC 7807 handlers (§8.4) plus catch-all unhandled alert (§16)
app.add_exception_handler(RequestValidationError, validation_exception_handler)  # type: ignore[arg-type]
app.add_exception_handler(StarletteHTTPException, http_exception_handler)  # type: ignore[arg-type]
app.add_exception_handler(_Unauthorized, unauthorized_handler)  # type: ignore[arg-type]
app.add_exception_handler(Exception, unhandled_exception_handler)

# Observability state (§16): start time and cheap in-memory request counts.
# No DB or Redis, safe for tests which reuse the same process.
app.state.start_time = time.time()
request_counts: dict[tuple[str, str, str], int] = {}
app.state.request_counts = request_counts

# Structured JSON logging v1 (§16): stdlib only, no PII. LOG_LEVEL optional, default info.
setup_logging()
request_logger = logging.getLogger("su-tu.api")


@app.middleware("http")
async def _request_id(
    request: Request,
    call_next: Callable[[Request], Awaitable[Response]],
) -> Response:
    """Request ID plus JSON log plus metrics count (§16, fail-open).

    Generates uuid4 per request, respects incoming X-Request-ID when it is
    a valid UUID or 32 chars, else generates. Stores on request.state,
    echoes X-Request-ID on all responses, logs {request_id, method, path,
    status} with no PII. Never breaks the request on logging failure.
    """
    try:
        rid = resolve_request_id(request.headers.get("X-Request-ID"))
    except Exception:
        rid = str(uuid.uuid4())
    try:
        request.state.request_id = rid
    except Exception:
        pass
    token = None
    try:
        token = request_id_var.set(rid)
    except Exception:
        token = None
    response = None
    try:
        response = await call_next(request)
        return response
    except Exception:
        # Fail-open: handlers should have converted to response, but if
        # something escapes, return minimal 500 with request_id.
        try:
            from fastapi.responses import JSONResponse

            response = JSONResponse(
                status_code=500,
                content={
                    "type": "https://su-tu.cz/errors/server_error",
                    "title": "Internal Server Error",
                    "detail": "Unexpected error",
                    "code": "SERVER_ERROR",
                    "request_id": rid,
                },
                media_type="application/problem+json",
            )
            return response
        except Exception:
            raise
    finally:
        try:
            if response is not None:
                try:
                    response.headers["X-Request-ID"] = rid
                except Exception:
                    pass
                try:
                    status = str(response.status_code)
                    route_obj = request.scope.get("route")
                    route = getattr(route_obj, "path", None) or request.url.path
                    key = (str(route), request.method, status)
                    counts = request.app.state.request_counts
                    counts[key] = counts.get(key, 0) + 1
                except Exception:
                    pass
                try:
                    safe_status = response.status_code
                    if not isinstance(safe_status, int):
                        safe_status = 500
                    request_logger.info(
                        "request",
                        extra={
                            "request_id": rid,
                            "method": request.method,
                            "path": request.url.path,
                            "status": safe_status,
                        },
                    )
                except Exception:
                    pass
        except Exception:
            pass
        try:
            if token is not None:
                request_id_var.reset(token)
        except Exception:
            pass


# CORS - web + mobile (§18.1)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# v1 routers - Phase 1 slices (§13.1, §12, §13.3 POI read, §11 visits, §6.4 admin)
app.include_router(health_router, prefix="/api/v1")
app.include_router(auth_router, prefix="/api/v1/auth", tags=["auth"])
app.include_router(users_router, prefix="/api/v1", tags=["users"])
app.include_router(pois_router, prefix="/api/v1", tags=["pois", "categories"])
app.include_router(visits_router, prefix="/api/v1/visits", tags=["visits"])
app.include_router(visit_photos_router, prefix="/api/v1", tags=["visits"])
app.include_router(gamification_router, prefix="/api/v1", tags=["gamification"])
app.mount(
    "/badges",
    StaticFiles(
        directory=Path(__file__).resolve().parent / "modules" / "gamification" / "badge_art"
    ),
    name="badges",
)
app.include_router(admin_router, prefix="/api/v1/admin", tags=["admin"])
app.include_router(invitations_router, prefix="/api/v1/admin", tags=["admin", "invitations"])
app.include_router(admin_users_router, prefix="/api/v1/admin", tags=["admin", "users"])


@app.get("/", include_in_schema=False)
async def root() -> dict[str, str]:
    return {"name": "su-tu API", "version": "0.1.0", "docs": "/docs"}
