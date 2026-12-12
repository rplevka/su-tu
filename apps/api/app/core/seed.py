# ruff: noqa: E501
"""Idempotent seed for Phase 0 - categories + sample POIs (§5.3, §14).

Usage:
    uv run python -m app.core.seed
    uv run python -c "import asyncio; from app.core.seed import seed; asyncio.run(seed())"

Categories are data, not code (§5.2): adding a new category is a row, not migration.
This module mirrors the INSERTs in the initial alembic migration for local/dev re-seed
and for tests that use a fresh DB without running alembic.
"""

import asyncio
import json
from typing import Any

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import AsyncSessionLocal, Base, engine
from app.modules.auth.models import RefreshToken, User  # noqa: F401 - ensure tables registered
from app.modules.pois.models import Category, Poi, StagingPoi  # noqa: F401
from app.modules.visits.models import Visit  # noqa: F401

# §5.3 full config JSONB per category - matches migration seed
CATEGORIES: list[dict[str, Any]] = [
    {
        "slug": "soutok",
        "name": "Soutok",
        "name_en": "Confluence",
        "icon": "confluence",
        "color": "#1e40af",
        "sort_order": 1,
        "config": {
            "default_radius_m": 50,
            "max_accuracy_m": 50,
            "max_age_seconds": 300,
            "requires_proof": None,
            "clustering": True,
            "icon": "confluence",
            "color": "#1e40af",
            "metadata_schema": {
                "type": "object",
                "properties": {
                    "river_a": {"type": "string"},
                    "river_b": {"type": "string"},
                    "strahler_order": {"type": "integer"},
                },
                "required": ["river_a", "river_b"],
            },
        },
    },
    {
        "slug": "pramen",
        "name": "Pramen",
        "name_en": "Spring",
        "icon": "droplet",
        "color": "#0e7490",
        "sort_order": 2,
        "config": {
            "default_radius_m": 30,
            "max_accuracy_m": 50,
            "max_age_seconds": 300,
            "requires_proof": None,
            "clustering": True,
            "icon": "droplet",
            "color": "#0e7490",
            "metadata_schema": {
                "type": "object",
                "properties": {
                    "elevation_m": {"type": "integer"},
                    "permanence": {
                        "type": "string",
                        "enum": ["perennial", "seasonal", "intermittent"],
                    },
                    "spring_type": {"type": "string"},
                },
            },
        },
    },
]

# 5 sample POIs - 2 soutok + 3 pramen, realistic CZ coords (§14)
POIS: list[dict[str, Any]] = [
    {
        "category_slug": "soutok",
        "slug": "soutok-vltava-berounka",
        "name": "Soutok Vltavy a Berounky",
        "alt_names": ["Soutok Vltavy s Berounkou"],
        "description": "Soutok Vltavy a Berounky u Lahovic, Praha - významná pražská soutoková lokalita.",  # noqa: E501
        "lon": 14.40139,
        "lat": 49.99528,
        "source": "dibavod",
        "source_id": "dibavod:soutok:vltava-berounka",
        "confidence": "high",
        "status": "published",
        "metadata": {"river_a": "Vltava", "river_b": "Berounka", "strahler_order": 5},
    },
    {
        "category_slug": "soutok",
        "slug": "soutok-labe-vltava",
        "name": "Soutok Labe a Vltavy",
        "alt_names": ["Mělnický soutok"],
        "description": "Soutok Labe a Vltavy u Mělníka - největší český soutok.",
        "lon": 14.4745,
        "lat": 50.3489,
        "source": "dibavod",
        "source_id": "dibavod:soutok:labe-vltava",
        "confidence": "high",
        "status": "published",
        "metadata": {"river_a": "Labe", "river_b": "Vltava", "strahler_order": 7},
    },
    {
        "category_slug": "pramen",
        "slug": "pramen-labe",
        "name": "Pramen Labe",
        "alt_names": ["Pramen Labe"],
        "description": "Pramen Labe na Labské louce v Krkonoších.",
        "lon": 15.5381,
        "lat": 50.7743,
        "source": "osm",
        "source_id": "osm:node:pramen-labe",
        "confidence": "high",
        "status": "published",
        "metadata": {"elevation_m": 1384, "permanence": "perennial", "spring_type": "mountain"},
    },
    {
        "category_slug": "pramen",
        "slug": "pramen-vltava",
        "name": "Pramen Vltavy",
        "alt_names": ["Pramen Teplé Vltavy"],
        "description": "Pramen Teplé Vltavy u Černé hory na Šumavě.",
        "lon": 13.5613,
        "lat": 48.9746,
        "source": "osm",
        "source_id": "osm:node:pramen-vltava",
        "confidence": "high",
        "status": "published",
        "metadata": {"elevation_m": 1172, "permanence": "perennial", "spring_type": "peat_bog"},
    },
    {
        "category_slug": "pramen",
        "slug": "pramen-moravy",
        "name": "Pramen Moravy",
        "alt_names": ["Pramen řeky Moravy"],
        "description": "Pramen Moravy pod Králickým Sněžníkem.",
        "lon": 16.845,
        "lat": 50.2056,
        "source": "osm",
        "source_id": "osm:node:pramen-moravy",
        "confidence": "medium",
        "status": "published",
        "metadata": {"elevation_m": 1380, "permanence": "perennial", "spring_type": "mountain"},
    },
]


async def seed(session: AsyncSession | None = None) -> None:
    """Idempotently insert categories + POIs if missing."""
    close_session = False
    if session is None:
        session = AsyncSessionLocal()
        close_session = True

    try:
        # Categories
        for cat in CATEGORIES:
            existing = await session.execute(
                select(Category).where(Category.slug == cat["slug"])
            )
            if existing.scalar_one_or_none() is not None:
                continue
            session.add(Category(**cat))

        await session.flush()  # need category ids for FK

        # Build slug -> id map
        result = await session.execute(select(Category.slug, Category.id))
        cat_id_by_slug: dict[str, int] = {slug: cid for slug, cid in result.all()}  # noqa: C416

        for poi in POIS:
            existing = await session.execute(select(Poi).where(Poi.slug == poi["slug"]))
            if existing.scalar_one_or_none() is not None:
                continue
            lon = poi.pop("lon")
            lat = poi.pop("lat")
            category_slug = poi.pop("category_slug")
            meta = poi.pop("metadata")
            # Use raw SQL for geography point to avoid WKBElement serialization complexity in seed
            # Insert via text with ST_GeogFromText
            await session.execute(
                text(
                    """
                    INSERT INTO pois (category_id, slug, name, alt_names, description, geom, source, source_id, confidence, status, metadata)
                    VALUES (:category_id, :slug, :name, :alt_names, :description, ST_GeogFromText(:wkt), :source, :source_id, :confidence, :status, CAST(:metadata AS jsonb))
                    """
                ),
                {
                    "category_id": cat_id_by_slug[category_slug],
                    "slug": poi["slug"],
                    "name": poi["name"],
                    "alt_names": poi.get("alt_names"),
                    "description": poi.get("description"),
                    "wkt": f"SRID=4326;POINT({lon} {lat})",
                    "source": poi["source"],
                    "source_id": poi.get("source_id"),
                    "confidence": poi["confidence"],
                    "status": poi["status"],
                    "metadata": json.dumps(meta),
                },
            )
            # Restore for potential reuse if called twice in same process (not needed but keep structure intact for idempotency checks)
            poi["lon"] = lon
            poi["lat"] = lat
            poi["category_slug"] = category_slug
            poi["metadata"] = meta

        await session.commit()
    except Exception:
        await session.rollback()
        raise
    finally:
        if close_session:
            await session.close()


async def main() -> None:
    # Ensure tables exist - if running against a fresh DB without alembic, create via Base.metadata
    # In normal dev via alembic this is no-op (tables already exist)
    async with engine.begin() as conn:
        # Create PostGIS extension if missing (requires superuser in some setups; ignore failure)
        try:
            await conn.execute(text("CREATE EXTENSION IF NOT EXISTS postgis"))
            await conn.execute(text("CREATE EXTENSION IF NOT EXISTS pg_trgm"))
            await conn.execute(text("CREATE EXTENSION IF NOT EXISTS unaccent"))
        except Exception:
            pass
        await conn.run_sync(Base.metadata.create_all)
    await seed()
    print("Seed complete: 2 categories, 5 POIs")


if __name__ == "__main__":
    asyncio.run(main())
