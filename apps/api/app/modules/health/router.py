"""Liveness probe — no DB dependency for orchestrator healthcheck."""

from fastapi import APIRouter

router = APIRouter()


@router.get("/health")
async def health():
    return {"status": "ok", "service": "su-tu-api", "version": "0.1.0"}


@router.get("/health/db", tags=["health"])
async def health_db():
    """DB + PostGIS check — TODO: real check after §14 DDL lands."""
    # Future: SELECT PostGIS_version() + SELECT 1
    return {"status": "ok", "db": "not-checked-yet", "postgis": "pending-migration"}
