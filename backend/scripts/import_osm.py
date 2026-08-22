from __future__ import annotations

import argparse
import asyncio
from datetime import datetime, timezone
from pathlib import Path

import requests
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.config import get_settings
from app.database import Base
from app.models.category import Category
from app.models.ingestion_coverage import IngestionCoverage
from app.models.ingestion_run import IngestionRun
from app.models.point import Point

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
QUERIES_DIR = Path(__file__).parent.parent / "app" / "queries"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Import OSM confluence points into the database")
    parser.add_argument("--bbox", required=True, help="Bounding box in min_lat,min_lon,max_lat,max_lon format")
    parser.add_argument("--min-waterway-order", type=int, default=None, help="Minimum waterway order to keep")
    parser.add_argument("--query-version", default="v1.0", help="Query version identifier (e.g. v1.0, v2.0)")
    parser.add_argument("--query-file", default=None, help="Path to custom Overpass QL template file")
    parser.add_argument("--zoom-level", type=int, default=None, help="Zoom level for spatial grid indexing")
    parser.add_argument("--tile-key", default=None, help="Tile key identifier (e.g. 12/2145/1420)")
    parser.add_argument("--category-slug", default="confluence", help="Category slug to assign to imported points")
    parser.add_argument("--db-url", default=None, help="Database URL override")
    parser.add_argument("--limit", type=int, default=100, help="Maximum number of OSM elements to import")
    return parser.parse_args()


def normalize_async_db_url(db_url: str) -> str:
    if db_url.startswith("postgresql://"):
        return db_url.replace("postgresql://", "postgresql+asyncpg://", 1)
    if db_url.startswith("sqlite:///"):
        return db_url.replace("sqlite:///", "sqlite+aiosqlite:///", 1)
    return db_url


def parse_bbox(raw_bbox: str) -> tuple[float, float, float, float]:
    parts = [float(part.strip()) for part in raw_bbox.split(",")]
    if len(parts) != 4:
        raise ValueError("bbox must contain exactly four comma-separated values")
    return tuple(parts)  # type: ignore[return-value]


def load_query_template(category_slug: str, query_file: str | None = None) -> str:
    if query_file:
        file_path = Path(query_file)
        if file_path.exists():
            return file_path.read_text(encoding="utf-8")
        raise FileNotFoundError(f"Specified query file not found: {query_file}")

    category_query_path = QUERIES_DIR / f"{category_slug}.ql"
    if category_query_path.exists():
        return category_query_path.read_text(encoding="utf-8")

    # Default fallback template
    return '''[out:json][timeout:{{timeout}}];
(
  node["waterway"="confluence"]({{bbox}});
  way["waterway"="confluence"]({{bbox}});
  relation["waterway"="confluence"]({{bbox}});
);
out center tags {{limit}};
'''


def render_query_template(template_str: str, bbox_str: str, limit: int = 100, timeout: int = 90) -> str:
    rendered = template_str.replace("{{bbox}}", bbox_str)
    rendered = rendered.replace("{{timeout}}", str(timeout))
    rendered = rendered.replace("{{limit}}", str(limit) if limit > 0 else "")
    return rendered


def build_query(
    min_lat: float,
    min_lon: float,
    max_lat: float,
    max_lon: float,
    limit: int,
    category_slug: str = "confluence",
    query_file: str | None = None,
) -> str:
    bbox_str = f"{min_lat},{min_lon},{max_lat},{max_lon}"
    template = load_query_template(category_slug, query_file)
    return render_query_template(template, bbox_str, limit)


def element_matches_min_order(tags: dict[str, str], min_order: int | None) -> bool:
    if min_order is None:
        return True
    for key in ("stream_order", "waterway:stream_order", "network:level", "order"):
        raw_value = tags.get(key)
        if raw_value is None:
            continue
        try:
            return int(raw_value) >= min_order
        except ValueError:
            continue
    return False


def fetch_elements(query: str) -> list[dict]:
    response = requests.post(OVERPASS_URL, data={"data": query}, timeout=120)
    response.raise_for_status()
    payload = response.json()
    return payload.get("elements", [])


async def get_or_create_category(session: AsyncSession, slug: str) -> Category:
    category = (await session.execute(select(Category).where(Category.slug == slug))).scalar_one_or_none()
    if category:
        return category
    category = Category(name=slug.replace("-", " ").title(), slug=slug, description="Imported category")
    session.add(category)
    await session.commit()
    await session.refresh(category)
    return category


def extract_coordinates(element: dict) -> tuple[float, float] | None:
    if "lat" in element and "lon" in element:
        return float(element["lat"]), float(element["lon"])
    center = element.get("center")
    if center and "lat" in center and "lon" in center:
        return float(center["lat"]), float(center["lon"])
    return None


async def import_points(args: argparse.Namespace) -> None:
    min_lat, min_lon, max_lat, max_lon = parse_bbox(args.bbox)
    db_url = normalize_async_db_url(args.db_url or get_settings().async_database_url)
    engine = create_async_engine(db_url)
    SessionLocal = async_sessionmaker(engine, expire_on_commit=False)

    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)

    query = build_query(
        min_lat,
        min_lon,
        max_lat,
        max_lon,
        args.limit,
        category_slug=args.category_slug,
        query_file=args.query_file,
    )
    print("Querying Overpass API...")
    elements = fetch_elements(query)
    print(f"Received {len(elements)} candidate elements")

    async with SessionLocal() as session:
        category = await get_or_create_category(session, args.category_slug)

        run = IngestionRun(
            source_name="osm_confluence_importer",
            query_version=args.query_version,
            query_params={
                "bbox": args.bbox,
                "min_waterway_order": args.min_waterway_order,
                "limit": args.limit,
                "category_slug": args.category_slug,
                "query_file": args.query_file,
                "zoom_level": args.zoom_level,
                "tile_key": args.tile_key,
                "query_text": query,
            },
            total_fetched=len(elements),
            started_at=datetime.now(timezone.utc),
        )
        session.add(run)
        await session.flush()

        coverage = IngestionCoverage(
            ingestion_run_id=run.id,
            source_name="osm_confluence_importer",
            query_version=args.query_version,
            min_lat=min_lat,
            min_lon=min_lon,
            max_lat=max_lat,
            max_lon=max_lon,
            zoom_level=args.zoom_level,
            tile_key=args.tile_key,
            scanned_at=datetime.now(timezone.utc),
        )
        session.add(coverage)

        imported = 0
        updated = 0
        skipped = 0

        for index, element in enumerate(elements, start=1):
            tags = element.get("tags", {})
            if not element_matches_min_order(tags, args.min_waterway_order):
                skipped += 1
                continue

            coordinates = extract_coordinates(element)
            if coordinates is None:
                skipped += 1
                continue

            osm_id = element.get("id")
            existing = (await session.execute(
                select(Point).where(Point.source == "osm", Point.osm_id == osm_id)
            )).scalar_one_or_none()

            latitude, longitude = coordinates
            name = tags.get("name") or f"Confluence {osm_id}"

            if existing:
                existing.name = name
                existing.latitude = latitude
                existing.longitude = longitude
                existing.description = tags.get("description") or existing.description
                existing.last_seen_run_id = run.id
                existing.query_version = args.query_version
                existing.tags = tags
                existing.is_active = True
                updated += 1
                print(f"[{index}/{len(elements)}] updated {name} ({latitude}, {longitude})")
            else:
                point = Point(
                    name=name,
                    description=tags.get("description") or "Imported from OpenStreetMap",
                    latitude=latitude,
                    longitude=longitude,
                    source="osm",
                    osm_id=osm_id,
                    category_id=category.id,
                    tags=tags,
                    created_run_id=run.id,
                    last_seen_run_id=run.id,
                    query_version=args.query_version,
                    is_active=True,
                )
                session.add(point)
                imported += 1
                print(f"[{index}/{len(elements)}] imported {name} ({latitude}, {longitude})")

        # Soft-deprecate points strictly inside current bbox that were not seen in this run
        deprecated = 0
        bbox_points = (await session.execute(
            select(Point).where(
                Point.source == "osm",
                Point.category_id == category.id,
                Point.latitude >= min_lat,
                Point.latitude <= max_lat,
                Point.longitude >= min_lon,
                Point.longitude <= max_lon,
            )
        )).scalars().all()

        for point in bbox_points:
            if point.last_seen_run_id != run.id and point.is_active:
                point.is_active = False
                deprecated += 1

        run.imported_count = imported
        run.updated_count = updated
        run.deprecated_count = deprecated
        run.finished_at = datetime.now(timezone.utc)

        await session.commit()

    await engine.dispose()

    print(
        f"Import complete: run_id={run.id}, imported={imported}, updated={updated}, "
        f"deprecated={deprecated}, skipped={skipped}, total={len(elements)}"
    )


if __name__ == "__main__":
    asyncio.run(import_points(parse_args()))
