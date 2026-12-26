"""POI router - Phase 1 read API per §13.1, §13.3, §5, §8, §10, §14."""

import hashlib
import json
import time as _time
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from geoalchemy2.shape import to_shape
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import problem_response
from app.core.redis import redis_client
from app.modules.auth.dependencies import get_optional_current_user
from app.modules.auth.models import User
from app.modules.pois import service
from app.modules.visits import service as visits_service

router = APIRouter()

# 5m cache per §10 - keyed by query
CACHE_TTL_SECONDS = 300

# In-memory fallback when Redis unavailable (e.g., local tests with host `redis` not resolvable).
# Keeps HIT/MISS semantics without requiring Docker network for `redis` hostname.
_memory_cache: dict[str, tuple[Any, float]] = {}


# ---------------------------------------------------------------------------
# Redis helpers - graceful fallback if Redis unavailable (§10 cache)
# ---------------------------------------------------------------------------
async def _cache_get(key: str) -> Any | None:  # noqa: ANN401
    # Memory first for fast path (avoids DNS timeout when host `redis` unreachable locally)
    item = _memory_cache.get(key)
    if item is not None:
        data, expires = item
        if expires > _time.time():
            return data
        _memory_cache.pop(key, None)
    # Try Redis (short timeout in redis_client)
    try:
        val = await redis_client.get(key)
        if val is not None:
            data = json.loads(val)
            _memory_cache[key] = (data, _time.time() + CACHE_TTL_SECONDS)
            return data
    except Exception:
        pass
    return None


async def _cache_set(key: str, value: Any, ttl: int = CACHE_TTL_SECONDS) -> None:  # noqa: ANN401
    # Also keep in memory
    _memory_cache[key] = (value, _time.time() + ttl)
    try:
        await redis_client.set(key, json.dumps(value, ensure_ascii=False), ex=ttl)
    except Exception:
        pass


def _memory_cache_clear() -> None:
    _memory_cache.clear()


def _cache_key(prefix: str, params: dict[str, Any]) -> str:
    # Deterministic key - sorted params, hash for length safety
    raw = "&".join(f"{k}={params[k]}" for k in sorted(params) if params[k] is not None)
    h = hashlib.sha256(raw.encode()).hexdigest()[:16]
    return f"{prefix}:{h}:{raw}"


_COLLECTED_VALUES = ("all", "collected", "not_collected")


def _resolve_collected(
    collected: str, current_user: User | None
) -> tuple[str, int | None, bool] | None:
    """Return (collected, user_id, cacheable), or None when the result is empty.

    Anonymous collected=collected can never match; anonymous not_collected is
    canonicalized to all because there is no user to compare against (§13.1).
    """
    if current_user is not None:
        return collected, current_user.id, collected == "all"
    if collected == "collected":
        return None
    return "all", None, True


# ---------------------------------------------------------------------------
# Categories - §13.1 GET /categories, GET /categories/{slug}
# ---------------------------------------------------------------------------
@router.get("/categories")
async def list_categories(
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    key = "categories:list"
    cached = await _cache_get(key)
    if cached is not None:
        return JSONResponse(content=cached, headers={"X-Cache": "HIT"})

    cats = await service.list_categories(session)
    payload = [
        {
            "id": c.id,
            "slug": c.slug,
            "name": c.name,
            "name_en": c.name_en,
            "icon": c.icon,
            "color": c.color,
            "sort_order": c.sort_order,
            "config": c.config,
            "is_enabled": c.is_enabled,
        }
        for c in cats
    ]
    # categories rarely change - cache 5m as well (§10)
    await _cache_set(key, payload)
    return JSONResponse(content=payload, headers={"X-Cache": "MISS"})


@router.get("/categories/{slug}")
async def get_category(
    slug: str, session: AsyncSession = Depends(get_session)  # noqa: B008
) -> Any:
    # Validate slug pattern similar to DB constraint (§14)
    cat = await service.get_category_by_slug(session, slug)
    if cat is None:
        return problem_response(404, "Not Found", f"Category '{slug}' not found", "NOT_FOUND")
    return {
        "id": cat.id,
        "slug": cat.slug,
        "name": cat.name,
        "name_en": cat.name_en,
        "icon": cat.icon,
        "color": cat.color,
        "sort_order": cat.sort_order,
        "config": cat.config,
        "is_enabled": cat.is_enabled,
    }


# ---------------------------------------------------------------------------
# POIs - §13.1, §13.3, §10
# ---------------------------------------------------------------------------
@router.get("/pois")
async def list_pois(
    request: Request,
    bbox: str | None = Query(None, description="minLon,minLat,maxLon,maxLat"),
    category: str | None = Query(None, description="category slug filter"),
    status: str = Query("published", description="status filter, default published"),
    search: str | None = Query(None, description="search term ILIKE on name/alt_names"),
    collected: str = Query("all", description="all|collected|not_collected"),
    limit: int = Query(20, ge=1, le=100, description="limit <=100"),
    offset: int = Query(0, ge=0, description="offset"),
    current_user: User | None = Depends(get_optional_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    # Validate status allowed values (§14 check)
    if status not in ("published", "hidden", "pending"):
        detail = "status must be one of published, hidden, pending"
        return problem_response(422, "Validation Error", detail, "VALIDATION_ERROR")
    if collected not in _COLLECTED_VALUES:
        detail = "collected must be one of all, collected, not_collected"
        return problem_response(422, "Validation Error", detail, "VALIDATION_ERROR")

    resolved = _resolve_collected(collected, current_user)
    if resolved is None:
        if bbox is not None:
            try:
                service.parse_bbox(bbox)
            except ValueError as e:
                return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")
        payload: dict[str, Any] = {
            "type": "FeatureCollection",
            "features": [],
            "total": 0,
            "limit": limit,
            "offset": offset,
        }
        return JSONResponse(content=payload, headers={"X-Cache": "BYPASS"})
    effective_collected, user_id, cacheable = resolved

    # Build cache key from query params (sorted)
    cache_params = {
        "bbox": bbox,
        "category": category,
        "status": status,
        "search": search,
        "collected": effective_collected,
        "limit": limit,
        "offset": offset,
    }
    if cacheable:
        ck = _cache_key("pois:list", cache_params)
        cached = await _cache_get(ck)
        if cached is not None:
            return JSONResponse(content=cached, headers={"X-Cache": "HIT"})

    try:
        features, total = await service.list_pois(
            session,
            bbox=bbox,
            category_slug=category,
            status=status,
            search=search,
            limit=limit,
            offset=offset,
            collected=effective_collected,
            user_id=user_id,
        )
    except ValueError as e:
        return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")

    payload = {
        "type": "FeatureCollection",
        "features": features,
        "total": total,
        "limit": limit,
        "offset": offset,
    }
    if not cacheable:
        return JSONResponse(content=payload, headers={"X-Cache": "BYPASS"})
    await _cache_set(ck, payload)
    return JSONResponse(content=payload, headers={"X-Cache": "MISS"})


@router.get("/pois/near")
async def pois_near(
    lat: float = Query(..., ge=-90, le=90, description="latitude WGS84"),
    lon: float = Query(..., ge=-180, le=180, description="longitude WGS84"),
    radius_m: float = Query(  # noqa: E501
        1000, gt=0, le=500000, description="radius in meters, default 1000, max 500000"
    ),
    category: str | None = Query(None, description="category slug filter"),
    status: str = Query("published"),
    search: str | None = Query(None),
    collected: str = Query("all", description="all|collected|not_collected"),
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
    current_user: User | None = Depends(get_optional_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    if status not in ("published", "hidden", "pending"):
        detail = "status must be one of published, hidden, pending"
        return problem_response(422, "Validation Error", detail, "VALIDATION_ERROR")
    if collected not in _COLLECTED_VALUES:
        detail = "collected must be one of all, collected, not_collected"
        return problem_response(422, "Validation Error", detail, "VALIDATION_ERROR")

    resolved = _resolve_collected(collected, current_user)
    if resolved is None:
        payload: dict[str, Any] = {
            "type": "FeatureCollection",
            "features": [],
            "total": 0,
            "limit": limit,
            "offset": offset,
        }
        return JSONResponse(content=payload, headers={"X-Cache": "BYPASS"})
    effective_collected, user_id, cacheable = resolved

    cache_params = {
        "lat": lat,
        "lon": lon,
        "radius_m": radius_m,
        "category": category,
        "status": status,
        "search": search,
        "collected": effective_collected,
        "limit": limit,
        "offset": offset,
    }
    if cacheable:
        ck = _cache_key("pois:near", cache_params)
        cached = await _cache_get(ck)
        if cached is not None:
            return JSONResponse(content=cached, headers={"X-Cache": "HIT"})

    try:
        features, total = await service.list_pois_near(
            session,
            lat=lat,
            lon=lon,
            radius_m=radius_m,
            category_slug=category,
            status=status,
            search=search,
            limit=limit,
            offset=offset,
            collected=effective_collected,
            user_id=user_id,
        )
    except ValueError as e:
        return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")

    payload = {
        "type": "FeatureCollection",
        "features": features,
        "total": total,
        "limit": limit,
        "offset": offset,
    }
    if not cacheable:
        return JSONResponse(content=payload, headers={"X-Cache": "BYPASS"})
    await _cache_set(ck, payload)
    return JSONResponse(content=payload, headers={"X-Cache": "MISS"})


@router.get("/pois/map")
async def pois_map(
    bbox: str = Query(..., description="minLon,minLat,maxLon,maxLat"),
    zoom: int = Query(..., ge=0, le=22, description="map zoom level 0-22"),
    category: str | None = Query(None, description="category slug filter"),
    status: str = Query("published", description="status filter, default published"),
    collected: str = Query("all", description="all|collected|not_collected"),
    current_user: User | None = Depends(get_optional_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    if status not in ("published", "hidden", "pending"):
        detail = "status must be one of published, hidden, pending"
        return problem_response(422, "Validation Error", detail, "VALIDATION_ERROR")
    if collected not in _COLLECTED_VALUES:
        detail = "collected must be one of all, collected, not_collected"
        return problem_response(422, "Validation Error", detail, "VALIDATION_ERROR")

    resolved = _resolve_collected(collected, current_user)
    if resolved is None:
        try:
            service.parse_bbox(bbox, max_deg=None)
        except ValueError as e:
            return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")
        payload: dict[str, Any] = {
            "type": "FeatureCollection",
            "mode": "points",
            "features": [],
            "total": 0,
            "bbox": bbox,
            "zoom": zoom,
            "truncated": False,
        }
        return JSONResponse(content=payload, headers={"X-Cache": "BYPASS"})
    effective_collected, user_id, cacheable = resolved

    cache_params = {
        "bbox": bbox,
        "zoom": zoom,
        "category": category,
        "status": status,
        "collected": effective_collected,
    }
    if cacheable:
        ck = _cache_key("pois:map", cache_params)
        cached = await _cache_get(ck)
        if cached is not None:
            return JSONResponse(content=cached, headers={"X-Cache": "HIT"})

    try:
        payload = await service.list_pois_map(
            session,
            bbox=bbox,
            zoom=zoom,
            category_slug=category,
            status=status,
            collected=effective_collected,
            user_id=user_id,
        )
    except ValueError as e:
        return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")

    if not cacheable:
        return JSONResponse(content=payload, headers={"X-Cache": "BYPASS"})
    await _cache_set(ck, payload)
    return JSONResponse(content=payload, headers={"X-Cache": "MISS"})


@router.get("/pois/{poi_id}/visits")
async def get_poi_visit_book(
    poi_id: int,
    current_user: User | None = Depends(get_optional_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    viewer_id = current_user.id if current_user is not None else None
    book = await visits_service.get_poi_visit_book(session, poi_id, viewer_id)
    if book is None:
        return problem_response(404, "Not Found", f"POI {poi_id} not found", "NOT_FOUND")
    return JSONResponse(content=book)


@router.get("/pois/{poi_id}/river-springs")
async def get_poi_river_springs(
    poi_id: int, session: AsyncSession = Depends(get_session)  # noqa: B008
) -> Any:
    items = await service.get_river_springs(session, poi_id)
    if items is None:
        return problem_response(404, "Not Found", f"POI {poi_id} not found", "NOT_FOUND")
    return JSONResponse(content={"items": items})


@router.get("/pois/{poi_id}")
async def get_poi(
    poi_id: int, session: AsyncSession = Depends(get_session)  # noqa: B008
) -> Any:
    result = await service.get_poi_by_id(session, poi_id)
    if result is None:
        return problem_response(404, "Not Found", f"POI {poi_id} not found", "NOT_FOUND")
    poi, cat_slug = result
    category = await service.get_category_by_id(session, poi.category_id)
    shape = to_shape(poi.geom)
    feature: dict[str, Any] = {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [shape.x, shape.y]},
        "properties": {
            "id": poi.id,
            "slug": poi.slug,
            "name": poi.name,
            "alt_names": poi.alt_names,
            "description": poi.description,
            "category_id": poi.category_id,
            "category_slug": cat_slug,
            "source": poi.source,
            "confidence": poi.confidence,
            "status": poi.status,
            "metadata": poi.metadata_,
            "accuracy_m": poi.accuracy_m,
            "points_value": service.poi_points_value(poi, category),
        },
        "id": poi.id,
    }
    return JSONResponse(content=feature)
