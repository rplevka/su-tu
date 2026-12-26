"""POI service - queries via geography(Point,4326) + GIST (§8, §10, §14)."""

import re
import unicodedata
from typing import Any

from geoalchemy2 import Geometry
from geoalchemy2.shape import to_shape
from sqlalchemy import and_, cast, exists, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.gamification.scoring import (
    DEFAULT_BASE_POINTS,
    config_int,
    first_visit_value,
)
from app.modules.pois.models import Category, Poi
from app.modules.visits.models import Visit

# Map aggregation (§10, §13.1): points under this count or at/above this zoom,
# otherwise a MAP_CLUSTER_CELLS x MAP_CLUSTER_CELLS grid of clusters.
MAP_POINT_LIMIT = 1000
MAP_CLUSTER_CELLS = 24
MAP_POINT_ZOOM = 14


# ---------------------------------------------------------------------------
# Categories - data-driven taxonomy (§5.2)
# ---------------------------------------------------------------------------
async def list_categories(session: AsyncSession) -> list[Category]:
    result = await session.execute(select(Category).order_by(Category.sort_order, Category.id))
    return list(result.scalars().all())


async def get_category_by_slug(session: AsyncSession, slug: str) -> Category | None:
    result = await session.execute(select(Category).where(Category.slug == slug))
    return result.scalar_one_or_none()


async def get_category_by_id(session: AsyncSession, category_id: int) -> Category | None:
    result = await session.execute(select(Category).where(Category.id == category_id))
    return result.scalar_one_or_none()


# ---------------------------------------------------------------------------
# BBox validation (§8.5, §13.3: minLon,minLat,maxLon,maxLat, max ~2deg)
# ---------------------------------------------------------------------------
def parse_bbox(
    bbox: str, *, max_deg: float | None = 2.0
) -> tuple[float, float, float, float]:
    """Parse and validate bbox string. Raises ValueError with detail if invalid."""
    parts = bbox.split(",")
    if len(parts) != 4:
        raise ValueError("bbox must be 'minLon,minLat,maxLon,maxLat' (4 comma-separated numbers)")
    try:
        min_lon = float(parts[0].strip())
        min_lat = float(parts[1].strip())
        max_lon = float(parts[2].strip())
        max_lat = float(parts[3].strip())
    except ValueError as e:
        raise ValueError(f"bbox values must be numeric: {e}") from e

    # §8.5 numeric ranges
    if not (-180 <= min_lon <= 180) or not (-180 <= max_lon <= 180):
        raise ValueError("bbox longitude must be in [-180, 180]")
    if not (-90 <= min_lat <= 90) or not (-90 <= max_lat <= 90):
        raise ValueError("bbox latitude must be in [-90, 90]")

    # order/min<max
    if not (min_lon < max_lon):
        raise ValueError("bbox minLon must be < maxLon")
    if not (min_lat < max_lat):
        raise ValueError("bbox minLat must be < maxLat")

    # max ~2deg per §13.3 to avoid full-table scans
    if max_deg is not None:
        width = max_lon - min_lon
        height = max_lat - min_lat
        if width > max_deg or height > max_deg:
            raise ValueError(
                f"bbox too large: max {max_deg:g} degrees width/height (per §13.3)"
            )

    return min_lon, min_lat, max_lon, max_lat


def bbox_wkt(min_lon: float, min_lat: float, max_lon: float, max_lat: float) -> str:
    """Polygon WKT for geography envelope - uses ST_GeogFromText."""
    return (
        f"SRID=4326;POLYGON(({min_lon} {min_lat}, {max_lon} {min_lat}, "
        f"{max_lon} {max_lat}, {min_lon} {max_lat}, {min_lon} {min_lat}))"
    )


# ---------------------------------------------------------------------------
# POI helpers - GeoJSON conversion
# ---------------------------------------------------------------------------
def _category_base_points(category: Category) -> int:
    return config_int(category.config, "base_points", DEFAULT_BASE_POINTS)


def poi_points_value(poi: Poi, category: Category | None) -> int | None:
    """Public first-visit value for a POI, or None when its category is unknown."""
    if category is None:
        return None
    return first_visit_value(_category_base_points(category), poi.metadata_)


def _poi_to_feature(  # noqa: E501
    poi: Poi,
    category_slug: str,
    lon: float | None = None,
    lat: float | None = None,
    distance_m: float | None = None,
    base_points: int | None = None,
) -> dict[str, Any]:
    """Convert Poi ORM to GeoJSON Feature. Extract lon/lat via to_shape if not provided."""
    if lon is None or lat is None:
        shape = to_shape(poi.geom)
        lon = shape.x
        lat = shape.y
    props: dict[str, Any] = {
        "id": poi.id,
        "slug": poi.slug,
        "name": poi.name,
        "alt_names": poi.alt_names,
        "description": poi.description,
        "category_id": poi.category_id,
        "category_slug": category_slug,
        "source": poi.source,
        "confidence": poi.confidence,
        "status": poi.status,
        "metadata": poi.metadata_,
        "accuracy_m": poi.accuracy_m,
    }
    if base_points is not None:
        props["points_value"] = first_visit_value(base_points, poi.metadata_)
    if distance_m is not None:
        props["distance_m"] = distance_m
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "properties": props,
        "id": poi.id,
    }


# ---------------------------------------------------------------------------
# Collected filter - EXISTS on non-deleted visits (§13.1, §14)
# ---------------------------------------------------------------------------
def _collected_filter(collected: str, user_id: int | None) -> Any | None:
    """SQL predicate for collected state, or None when it does not filter.

    Uses ix_visits_user_poi_visited and ignores soft-deleted visits.
    """
    if collected not in ("all", "collected", "not_collected"):
        raise ValueError("collected must be one of all, collected, not_collected")
    if collected == "all" or user_id is None:
        return None
    visit_exists = exists().where(
        Visit.user_id == user_id,
        Visit.poi_id == Poi.id,
        Visit.deleted_at.is_(None),
    )
    return visit_exists if collected == "collected" else ~visit_exists


# ---------------------------------------------------------------------------
# Search - diacritic-insensitive ILIKE with literal wildcards (§13.3)
# ---------------------------------------------------------------------------
def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _search_filter(search: str) -> Any:
    pattern = f"%{_escape_like(search.strip())}%"
    return or_(
        func.unaccent(Poi.name).ilike(func.unaccent(pattern), escape="\\"),
        func.unaccent(func.array_to_string(Poi.alt_names, ",")).ilike(
            func.unaccent(pattern), escape="\\"
        ),
    )


# ---------------------------------------------------------------------------
# POI listing - filtering, search (unaccent ILIKE), pagination (§13.3)
# ---------------------------------------------------------------------------
async def list_pois(
    session: AsyncSession,
    *,
    bbox: str | None = None,
    category_slug: str | None = None,
    status: str = "published",
    search: str | None = None,
    limit: int = 20,
    offset: int = 0,
    collected: str = "all",
    user_id: int | None = None,
) -> tuple[list[dict[str, Any]], int]:
    """Return (features, total). Features are GeoJSON dicts ready for FeatureCollection."""
    # Validate pagination (§13.3 limit<=100)
    if limit < 1 or limit > 100:
        raise ValueError("limit must be between 1 and 100")
    if offset < 0:
        raise ValueError("offset must be >= 0")

    # Build filters
    filters: list[Any] = [Poi.status == status]

    # Category filter by slug - resolve to id
    category_id: int | None = None
    categories_by_id: dict[int, Category] = {}
    if category_slug:
        cat = await get_category_by_slug(session, category_slug)
        if cat is None:
            # unknown category -> empty result (no POIs match)
            return [], 0
        category_id = cat.id
        categories_by_id[cat.id] = cat
        filters.append(Poi.category_id == category_id)

    # Search on name / alt_names, unaccented (§13.3)
    if search is not None and search.strip():
        filters.append(_search_filter(search))

    # BBox filter via PostGIS geography ST_Intersects - uses GIST (§14 ix_pois_geom)
    bbox_params: tuple[float, float, float, float] | None = None
    wkt: str | None = None
    if bbox is not None:
        bbox_params = parse_bbox(bbox)
        min_lon, min_lat, max_lon, max_lat = bbox_params
        wkt = bbox_wkt(min_lon, min_lat, max_lon, max_lat)
        # ST_Intersects(geom, ST_GeogFromText(:wkt))
        filters.append(func.ST_Intersects(Poi.geom, func.ST_GeogFromText(wkt)))

    collected_filter = _collected_filter(collected, user_id)
    if collected_filter is not None:
        filters.append(collected_filter)

    # We need category slug and base points for each POI for properties
    if category_id is None:
        categories_by_id = {c.id: c for c in await list_categories(session)}

    # Total count - same filters, without limit/offset
    count_stmt = select(func.count()).select_from(Poi).where(  # noqa: E501
        and_(*filters)
    ) if filters else select(func.count()).select_from(Poi)
    total_result = await session.execute(count_stmt)
    total = int(total_result.scalar() or 0)

    # Items query - ordered by id for deterministic pagination
    stmt = select(Poi).where(and_(*filters)).order_by(Poi.id).limit(limit).offset(offset)
    poi_result = await session.execute(stmt)
    pois: list[Poi] = list(poi_result.scalars().all())

    features = []
    for poi in pois:
        category = categories_by_id.get(poi.category_id)
        slug = category.slug if category is not None else (category_slug or "")
        base_points = _category_base_points(category) if category is not None else None
        # Extract lon/lat
        shape = to_shape(poi.geom)
        features.append(
            _poi_to_feature(
                poi, slug, lon=shape.x, lat=shape.y, base_points=base_points
            )
        )

    return features, total


# ---------------------------------------------------------------------------
# Map view - points or server-side clusters (§10, §13.1)
# ---------------------------------------------------------------------------
async def list_pois_map(
    session: AsyncSession,
    *,
    bbox: str,
    zoom: int,
    category_slug: str | None = None,
    status: str = "published",
    collected: str = "all",
    user_id: int | None = None,
) -> dict[str, Any]:
    """Aggregated map payload: points at close zooms, grid clusters otherwise.

    `collected` narrows to POIs the given user has (not) visited (§13.1).
    """
    min_lon, min_lat, max_lon, max_lat = parse_bbox(bbox, max_deg=None)

    def empty_payload() -> dict[str, Any]:
        return {
            "type": "FeatureCollection",
            "mode": "points",
            "features": [],
            "total": 0,
            "bbox": bbox,
            "zoom": zoom,
            "truncated": False,
        }

    filters: list[Any] = [Poi.status == status]
    if category_slug:
        cat = await get_category_by_slug(session, category_slug)
        if cat is None:
            return empty_payload()
        filters.append(Poi.category_id == cat.id)

    # Skip the bbox predicate for world-sized boxes: the geography ring
    # orientation is ambiguous there and the CZ-only dataset is small (§10).
    width = max_lon - min_lon
    height = max_lat - min_lat
    if width < 180 and height < 90:
        wkt = bbox_wkt(min_lon, min_lat, max_lon, max_lat)
        filters.append(func.ST_Intersects(Poi.geom, func.ST_GeogFromText(wkt)))

    collected_filter = _collected_filter(collected, user_id)
    if collected_filter is not None:
        filters.append(collected_filter)

    total_result = await session.execute(
        select(func.count()).select_from(Poi).where(and_(*filters))
    )
    total = int(total_result.scalar() or 0)

    if zoom >= MAP_POINT_ZOOM or total <= MAP_POINT_LIMIT:
        categories_by_id = {c.id: c for c in await list_categories(session)}
        stmt = select(Poi).where(and_(*filters)).order_by(Poi.id).limit(MAP_POINT_LIMIT)
        poi_result = await session.execute(stmt)
        pois: list[Poi] = list(poi_result.scalars().all())

        features: list[dict[str, Any]] = []
        for poi in pois:
            category = categories_by_id.get(poi.category_id)
            slug = category.slug if category is not None else ""
            base_points = _category_base_points(category) if category is not None else None
            shape = to_shape(poi.geom)
            features.append(
                _poi_to_feature(
                    poi, slug, lon=shape.x, lat=shape.y, base_points=base_points
                )
            )
        mode = "points"
        truncated = total > MAP_POINT_LIMIT
    else:
        cell = max(width, height) / MAP_CLUSTER_CELLS
        # +1e-9 cell units snaps float8 rounding noise on exact cell edges.
        gx_expr = func.floor(
            (func.ST_X(cast(Poi.geom, Geometry)) - min_lon) / cell + 1e-9
        )
        gy_expr = func.floor(
            (func.ST_Y(cast(Poi.geom, Geometry)) - min_lat) / cell + 1e-9
        )
        gx = func.least(MAP_CLUSTER_CELLS - 1, func.greatest(0, gx_expr)).label("gx")
        gy = func.least(MAP_CLUSTER_CELLS - 1, func.greatest(0, gy_expr)).label("gy")

        cluster_stmt = (
            select(gx, gy, Category.slug, func.count().label("count"))
            .select_from(Poi)
            .join(Category, Poi.category_id == Category.id)
            .where(and_(*filters))
            .group_by(gx, gy, Category.slug)
        )
        rows = (await session.execute(cluster_stmt)).all()

        cells: dict[tuple[int, int], dict[str, Any]] = {}
        for gx_val, gy_val, slug, count in rows:
            key = (int(gx_val), int(gy_val))
            bucket = cells.setdefault(key, {"count": 0, "category_counts": {}})
            bucket["count"] += int(count)
            bucket["category_counts"][slug] = (
                bucket["category_counts"].get(slug, 0) + int(count)
            )

        features = []
        for (gx_val, gy_val), bucket in sorted(cells.items()):
            features.append(
                {
                    "type": "Feature",
                    "geometry": {
                        "type": "Point",
                        "coordinates": [
                            min_lon + (gx_val + 0.5) * cell,
                            min_lat + (gy_val + 0.5) * cell,
                        ],
                    },
                    "properties": {
                        "cell_id": f"{gx_val}:{gy_val}",
                        "cluster": True,
                        "count": bucket["count"],
                        "category_counts": bucket["category_counts"],
                    },
                }
            )
        mode = "clusters"
        truncated = False

    return {
        "type": "FeatureCollection",
        "mode": mode,
        "features": features,
        "total": total,
        "bbox": bbox,
        "zoom": zoom,
        "truncated": truncated,
    }


_CONFIDENCE_RANK = {"high": 0, "medium": 1, "low": 2}
_SPRING_PREFIXES = ("pramen rieky ", "pramen reky ", "pramen ")


def _normalize_name(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    ascii_text = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    ascii_text = ascii_text.encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", " ", ascii_text).strip()


def _river_genitive_forms(river: str) -> set[str]:
    raw = re.sub(r"\s+", " ", river.strip().lower())
    if not raw:
        return set()
    forms = {raw}
    last = raw[-1]
    if last == "á":
        forms.add(raw[:-1] + "é")
        forms.add(raw[:-1] + "ej")
    elif last == "a":
        forms.add(raw[:-1] + "y")
        if raw.endswith("ca"):
            forms.add(raw[:-1] + "e")
    elif raw.endswith("ec"):
        forms.add(raw[:-1] + "e")
        forms.add(raw[:-2] + "ca")
    elif raw.endswith("eľ"):
        forms.add(raw[:-2] + "ľa")
    elif last not in "aeiouyáéíóúůäô":
        forms.update({raw + "a", raw + "u", raw + "e"})
    return {normalized for normalized in (_normalize_name(form) for form in forms) if normalized}


def _river_spring_names(river: str) -> set[str]:
    forms = _river_genitive_forms(river)
    return set(forms) | {
        f"{prefix}{form}"
        for form in forms
        for prefix in _SPRING_PREFIXES
    }


async def get_poi_by_id(session: AsyncSession, poi_id: int) -> tuple[Poi, str] | None:
    """Fetch single POI + its category_slug."""
    stmt = select(Poi, Category.slug).join(Category, Poi.category_id == Category.id).where(  # noqa: E501
        Poi.id == poi_id
    )
    result = await session.execute(stmt)
    row = result.first()
    if row is None:
        return None
    poi, cat_slug = row
    return poi, cat_slug


async def get_river_springs(
    session: AsyncSession, poi_id: int
) -> list[dict[str, Any]] | None:
    """Find published DB spring POIs for the rivers named by a confluence."""
    target = await get_poi_by_id(session, poi_id)
    if target is None:
        return None
    confluence, category_slug = target
    if category_slug != "soutok":
        return []
    metadata = confluence.metadata_ or {}
    rivers: list[str] = []
    seen: set[str] = set()
    for key in ("river_a", "river_b"):
        value = metadata.get(key)
        if not isinstance(value, str):
            continue
        river = value.strip()
        normalized = _normalize_name(river)
        if river and normalized and normalized not in seen:
            seen.add(normalized)
            rivers.append(river)
    if not rivers:
        return []
    pramen_category = await get_category_by_slug(session, "pramen")
    if pramen_category is None:
        return []

    allowed: dict[str, int] = {}
    for index, river in enumerate(rivers):
        for spring_name in _river_spring_names(river):
            allowed.setdefault(spring_name, index)
    if not allowed:
        return []

    normalized_name = func.btrim(
        func.regexp_replace(func.lower(func.unaccent(Poi.name)), r"\s+", " ", "g")
    )
    rows = (
        await session.execute(
            select(Poi, normalized_name.label("norm_name")).where(
                Poi.category_id == pramen_category.id,
                Poi.status == "published",
                normalized_name.in_(allowed),
            )
        )
    ).all()

    target_shape = to_shape(confluence.geom)
    target_country = str(metadata.get("country") or "").upper()
    best_by_river: dict[int, tuple[tuple[int, int, float, int], Poi, Any]] = {}
    for spring, norm_name in rows:
        river_index = allowed.get(str(norm_name))
        if river_index is None:
            continue
        shape = to_shape(spring.geom)
        spring_meta = spring.metadata_ or {}
        spring_country = str(spring_meta.get("country") or "").upper()
        country_rank = 0 if target_country and spring_country == target_country else 1
        distance_score = (shape.x - target_shape.x) ** 2 + (shape.y - target_shape.y) ** 2
        score = (
            country_rank,
            _CONFIDENCE_RANK.get(spring.confidence, 9),
            distance_score,
            spring.id,
        )
        current = best_by_river.get(river_index)
        if current is None or score < current[0]:
            best_by_river[river_index] = (score, spring, shape)

    base_points = _category_base_points(pramen_category)
    items: list[dict[str, Any]] = []
    for index, river in enumerate(rivers):
        selected = best_by_river.get(index)
        if selected is None:
            continue
        _, spring, shape = selected
        items.append(
            {
                "river": river,
                "spring": _poi_to_feature(
                    spring,
                    "pramen",
                    lon=shape.x,
                    lat=shape.y,
                    base_points=base_points,
                ),
            }
        )
    return items


async def list_pois_near(
    session: AsyncSession,
    *,
    lat: float,
    lon: float,
    radius_m: float = 1000,
    category_slug: str | None = None,
    status: str = "published",
    search: str | None = None,
    limit: int = 20,
    offset: int = 0,
    collected: str = "all",
    user_id: int | None = None,
) -> tuple[list[dict[str, Any]], int]:
    """Alternative list view via ST_DWithin / ST_Distance geography(Point,4326)."""
    if not (-90 <= lat <= 90):
        raise ValueError("lat must be in [-90, 90]")
    if not (-180 <= lon <= 180):
        raise ValueError("lon must be in [-180, 180]")
    if radius_m <= 0 or radius_m > 500000:
        raise ValueError("radius_m must be >0 and <=500000")
    if limit < 1 or limit > 100:
        raise ValueError("limit must be between 1 and 100")
    if offset < 0:
        raise ValueError("offset must be >= 0")

    # Base filters
    filters: list[Any] = [Poi.status == status]

    if category_slug:
        cat = await get_category_by_slug(session, category_slug)
        if cat is None:
            return [], 0
        filters.append(Poi.category_id == cat.id)

    if search is not None and search.strip():
        filters.append(_search_filter(search))

    # Geography point for query
    # ST_MakePoint(:lon, :lat)::geography
    # Use func.ST_MakePoint + cast via text? Use ST_GeogFromText for point
    point_wkt = f"SRID=4326;POINT({lon} {lat})"
    point_geog = func.ST_GeogFromText(point_wkt)

    # ST_DWithin filter - uses GIST
    filters.append(func.ST_DWithin(Poi.geom, point_geog, radius_m))

    collected_filter = _collected_filter(collected, user_id)
    if collected_filter is not None:
        filters.append(collected_filter)

    # Category map
    categories_by_id = {c.id: c for c in await list_categories(session)}

    # Total
    count_stmt = select(func.count()).select_from(Poi).where(and_(*filters))
    total_result = await session.execute(count_stmt)
    total = int(total_result.scalar() or 0)

    # Distance expression
    distance_expr = func.ST_Distance(Poi.geom, point_geog)

    stmt = (
        select(Poi, distance_expr.label("distance_m"))
        .where(and_(*filters))
        .order_by(distance_expr)
        .limit(limit)
        .offset(offset)
    )
    result = await session.execute(stmt)
    rows = result.all()

    features: list[dict[str, Any]] = []
    for poi, dist in rows:
        category = categories_by_id.get(poi.category_id)
        slug = category.slug if category is not None else ""
        base_points = _category_base_points(category) if category is not None else None
        shape = to_shape(poi.geom)
        features.append(
            _poi_to_feature(
                poi,
                slug,
                lon=shape.x,
                lat=shape.y,
                distance_m=float(dist) if dist is not None else None,
                base_points=base_points,
            )
        )

    return features, total
