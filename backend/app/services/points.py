from __future__ import annotations

from sqlalchemy import Select, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.category import Category
from app.models.point import Point
from app.models.visit import Visit


def apply_point_filters(
    stmt: Select,
    *,
    min_lat: float | None = None,
    min_lon: float | None = None,
    max_lat: float | None = None,
    max_lon: float | None = None,
    category_slug: str | None = None,
    source: str | None = None,
):
    if None not in (min_lat, min_lon, max_lat, max_lon):
        stmt = stmt.where(
            Point.latitude >= min_lat,
            Point.latitude <= max_lat,
            Point.longitude >= min_lon,
            Point.longitude <= max_lon,
        )
    if category_slug:
        stmt = stmt.join(Point.category).where(Category.slug == category_slug)
    if source:
        stmt = stmt.where(Point.source == source)
    return stmt


async def get_point_stats(session: AsyncSession, point_id: str) -> dict[str, float | int | str | None]:
    result = await session.execute(
        select(
            func.count(Visit.id),
            func.avg(Visit.accessibility_rating),
            func.avg(Visit.popularity_rating),
        ).where(Visit.point_id == point_id)
    )
    count, avg_accessibility, avg_popularity = result.one()
    return {
        "point_id": point_id,
        "visit_count": int(count or 0),
        "avg_accessibility_rating": float(avg_accessibility) if avg_accessibility is not None else None,
        "avg_popularity_rating": float(avg_popularity) if avg_popularity is not None else None,
    }
