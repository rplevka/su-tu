"""FastAPI app factory - lean monolith (§7, §16 observability)."""

import time

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import settings
from app.core.errors import (
    http_exception_handler,
    unhandled_exception_handler,
    validation_exception_handler,
)
from app.modules.auth.dependencies import _Unauthorized, unauthorized_handler
from app.modules.auth.router import router as auth_router
from app.modules.health.router import router as health_router
from app.modules.ingestion.router import router as admin_router
from app.modules.pois.router import router as pois_router
from app.modules.users.router import router as users_router
from app.modules.visits.router import router as visits_router

app = FastAPI(
    title="su-tu API",
    version="0.1.0",
    description="Czech sibling to hory.app — soutoky & prameny (§1 Goals).",
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
)

# RFC 7807 handlers (§8.4) plus catch-all unhandled alert (§16)
app.add_exception_handler(RequestValidationError, validation_exception_handler)  # type: ignore[arg-type]
app.add_exception_handler(StarletteHTTPException, http_exception_handler)  # type: ignore[arg-type]
app.add_exception_handler(_Unauthorized, unauthorized_handler)  # type: ignore[arg-type]
app.add_exception_handler(Exception, unhandled_exception_handler)  # type: ignore[arg-type]

# Observability state (§16): start time and cheap in-memory request counts.
# No DB or Redis, safe for tests which reuse the same process.
app.state.start_time = time.time()
app.state.request_counts: dict[tuple[str, str, str], int] = {}


@app.middleware("http")
async def _count_requests(request: Request, call_next):
    response = None
    try:
        response = await call_next(request)
        return response
    finally:
        try:
            status = str(response.status_code) if response is not None else "500"
            route_obj = request.scope.get("route")
            route = getattr(route_obj, "path", None) or request.url.path
            key = (str(route), request.method, status)
            counts = request.app.state.request_counts
            counts[key] = counts.get(key, 0) + 1
        except Exception:
            pass


# CORS — web + mobile (§18.1)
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
app.include_router(admin_router, prefix="/api/v1/admin", tags=["admin"])


@app.get("/", include_in_schema=False)
async def root():
    return {"name": "su-tu API", "version": "0.1.0", "docs": "/docs"}
