"""Admin service - staging review, publish, POI edit, category config (§6.4, §13.1, §14)."""

import logging
from typing import Any

from geoalchemy2.shape import to_shape
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.pois.models import Category, Poi, StagingPoi

logger = logging.getLogger(__name__)


def log_admin_action(user_id: int, action: str, target: str, diff: dict[str, Any]) -> None:
    """Audit log for §16 - user_id plus staging or poi id plus diff."""
    logger.info(
        "admin_action user_id=%s action=%s target=%s diff=%s", user_id, action, target, diff
    )


def staging_to_dict(row: StagingPoi) -> dict[str, Any]:
    shape = to_shape(row.geom)
    return {
        "id": row.id,
        "category_slug": row.category_slug,
        "name": row.name,
        "lon": shape.x,
        "lat": shape.y,
        "geometry": {"type": "Point", "coordinates": [shape.x, shape.y]},
        "source": row.source,
        "source_id": row.source_id,
        "source_version": row.source_version,
        "confidence": row.confidence,
        "metadata": row.metadata_,
        "status": row.status,
        "reason": row.reason,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def poi_to_dict(poi: Poi, category_slug: str) -> dict[str, Any]:
    shape = to_shape(poi.geom)
    return {
        "id": poi.id,
        "category_slug": category_slug,
        "category_id": poi.category_id,
        "slug": poi.slug,
        "name": poi.name,
        "lon": shape.x,
        "lat": shape.y,
        "geometry": {"type": "Point", "coordinates": [shape.x, shape.y]},
        "source": poi.source,
        "source_id": poi.source_id,
        "source_version": poi.source_version,
        "confidence": poi.confidence,
        "status": poi.status,
        "metadata": poi.metadata_,
        "created_at": poi.created_at.isoformat() if poi.created_at else None,
    }


async def list_staging(
    session: AsyncSession,
    *,
    status: str = "pending",
    limit: int = 20,
    offset: int = 0,
) -> tuple[list[StagingPoi], int]:
    if limit < 1 or limit > 100:
        raise ValueError("limit must be between 1 and 100")
    if offset < 0:
        raise ValueError("offset must be >= 0")
    filters = [StagingPoi.status == status]
    count_stmt = select(func.count()).select_from(StagingPoi).where(*filters)
    total = int((await session.execute(count_stmt)).scalar() or 0)
    stmt = (
        select(StagingPoi).where(*filters).order_by(StagingPoi.id).limit(limit).offset(offset)
    )
    rows = list((await session.execute(stmt)).scalars().all())
    return rows, total


async def get_staging_by_id(session: AsyncSession, staging_id: int) -> StagingPoi | None:
    result = await session.execute(select(StagingPoi).where(StagingPoi.id == staging_id))
    return result.scalar_one_or_none()


async def get_poi_by_id(session: AsyncSession, poi_id: int) -> Poi | None:
    result = await session.execute(select(Poi).where(Poi.id == poi_id))
    return result.scalar_one_or_none()


async def get_category_by_slug(session: AsyncSession, slug: str) -> Category | None:
    result = await session.execute(select(Category).where(Category.slug == slug))
    return result.scalar_one_or_none()


async def get_category_slug_by_id(session: AsyncSession, category_id: int) -> str:
    result = await session.execute(select(Category.slug).where(Category.id == category_id))
    slug = result.scalar_one_or_none()
    return slug or ""
