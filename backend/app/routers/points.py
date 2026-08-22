from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import get_settings
from app.database import get_db
from app.deps import get_current_user
from app.models.category import Category
from app.models.point import Point
from app.models.user import User
from app.schemas.point import PointCreate, PointResponse, PointStatsResponse, PointUpdate
from app.services.points import apply_point_filters, get_point_stats

router = APIRouter(prefix="/points", tags=["points"])


def _parse_bbox(bbox: str | None):
    if not bbox:
        return None
    try:
        min_lat, min_lon, max_lat, max_lon = [float(part.strip()) for part in bbox.split(",")]
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid bbox format") from exc
    return min_lat, min_lon, max_lat, max_lon


async def _get_category_by_slug(session: AsyncSession, slug: str) -> Category | None:
    result = await session.execute(select(Category).where(Category.slug == slug))
    return result.scalar_one_or_none()


async def _get_point_or_404(session: AsyncSession, point_id: str) -> Point:
    result = await session.execute(
        select(Point).options(selectinload(Point.category)).where(Point.id == point_id)
    )
    point = result.scalar_one_or_none()
    if not point:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Point not found")
    return point


@router.get("/", response_model=list[PointResponse])
async def list_points(
    session: AsyncSession = Depends(get_db),
    bbox: str | None = Query(default=None),
    min_lat: float | None = Query(default=None),
    min_lon: float | None = Query(default=None),
    max_lat: float | None = Query(default=None),
    max_lon: float | None = Query(default=None),
    category_slug: str | None = Query(default=None),
    source: str | None = Query(default=None),
    tag_key: str | None = Query(default=None),
    tag_value: str | None = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=1, le=500),
) -> list[Point]:
    parsed_bbox = _parse_bbox(bbox)
    if parsed_bbox:
        min_lat, min_lon, max_lat, max_lon = parsed_bbox

    stmt = select(Point).options(selectinload(Point.category)).where(Point.is_active.is_(True))
    stmt = apply_point_filters(
        stmt,
        min_lat=min_lat,
        min_lon=min_lon,
        max_lat=max_lat,
        max_lon=max_lon,
        category_slug=category_slug,
        source=source,
    )
    if tag_key:
        dialect_name = "sqlite" if get_settings().async_database_url.startswith("sqlite") else "postgresql"
        if dialect_name == "sqlite":
            tag_expr = func.json_extract(Point.tags, f"$.{tag_key}")
        else:
            tag_expr = Point.tags[tag_key].as_string()
        if tag_value is not None:
            stmt = stmt.where(tag_expr == tag_value)
        else:
            stmt = stmt.where(tag_expr.is_not(None))

    stmt = stmt.offset(skip).limit(limit)
    result = await session.execute(stmt)
    return result.scalars().all()


@router.get("/{point_id}/stats", response_model=PointStatsResponse)
async def point_stats(point_id: str, session: AsyncSession = Depends(get_db)) -> dict[str, float | int | str | None]:
    await _get_point_or_404(session, point_id)
    return await get_point_stats(session, point_id)


@router.get("/{point_id}", response_model=PointResponse)
async def get_point(point_id: str, session: AsyncSession = Depends(get_db)) -> Point:
    return await _get_point_or_404(session, point_id)


@router.post("/", response_model=PointResponse, status_code=status.HTTP_201_CREATED)
async def create_point(
    point_in: PointCreate,
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Point:
    category = await _get_category_by_slug(session, point_in.category_slug)
    if not category:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Category not found")

    point = Point(
        name=point_in.name,
        description=point_in.description,
        latitude=point_in.latitude,
        longitude=point_in.longitude,
        source=point_in.source,
        osm_id=point_in.osm_id,
        category_id=category.id,
        tags=point_in.tags,
        created_by=current_user.id,
    )
    session.add(point)
    await session.commit()
    result = await session.execute(
        select(Point).options(selectinload(Point.category)).where(Point.id == point.id)
    )
    return result.scalar_one()


@router.put("/{point_id}", response_model=PointResponse)
async def update_point(
    point_id: str,
    point_in: PointUpdate,
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Point:
    point = await _get_point_or_404(session, point_id)
    if point.created_by != current_user.id and not current_user.is_superuser:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not allowed to update this point")

    update_data = point_in.model_dump(exclude_unset=True)
    category_slug = update_data.pop("category_slug", None)
    if category_slug:
        category = await _get_category_by_slug(session, category_slug)
        if not category:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Category not found")
        point.category_id = category.id

    for key, value in update_data.items():
        setattr(point, key, value)

    await session.commit()
    result = await session.execute(
        select(Point).options(selectinload(Point.category)).where(Point.id == point.id)
    )
    return result.scalar_one()


@router.delete("/{point_id}")
async def delete_point(
    point_id: str,
    session: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, str]:
    point = await _get_point_or_404(session, point_id)
    if point.created_by != current_user.id and not current_user.is_superuser:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not allowed to delete this point")

    await session.delete(point)
    await session.commit()
    return {"detail": "Point deleted"}
