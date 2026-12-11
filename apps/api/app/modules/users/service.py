"""Users service - stats computation on read per §14, §4, §13.1."""

from typing import Any

from sqlalchemy import distinct, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.pois.models import Category, Poi
from app.modules.visits.models import Visit


async def get_user_stats(session: AsyncSession, user_id: int) -> dict[str, Any]:
    """Compute stats for user - by_category, total, completion% per §13.1 + §4.

    Stats are computed on read for v1 (no materialized view). Returns dict with:
    - total, total_pois, collected, total_collected, completion_pct
    - by_category list with per-category totals
    Keeps shape compatible with spec {by_category, total, completion_pct}.
    """
    # Categories enabled, ordered
    cat_result = await session.execute(
        select(Category)
        .where(Category.is_enabled.is_(True))
        .order_by(Category.sort_order, Category.id)
    )
    categories: list[Category] = list(cat_result.scalars().all())
    # Fallback if no enabled flag? include all if empty
    if not categories:
        q = select(Category).order_by(Category.sort_order, Category.id)
        cat_result = await session.execute(q)
        categories = list(cat_result.scalars().all())

    # Total pois per category where published
    totals_by_cat: dict[int, int] = {}
    total_pois = 0
    if categories:
        # Query for all published pois grouped by category
        t_stmt = (
            select(Poi.category_id, func.count().label("cnt"))
            .where(Poi.status == "published")
            .group_by(Poi.category_id)
        )
        t_res = await session.execute(t_stmt)
        for row in t_res.all():
            cid, cnt = row
            totals_by_cat[int(cid)] = int(cnt)
            total_pois += int(cnt)

    # Collected per category for user - join visits -> pois
    collected_by_cat: dict[int, int] = {}
    total_collected = 0
    # Count visits where poi is published? For completion we only count published visits.
    # Use join to ensure poi status = published
    v_stmt = (
        select(Poi.category_id, func.count(distinct(Visit.poi_id)).label("cnt"))
        .select_from(Visit)
        .join(Poi, Visit.poi_id == Poi.id)
        .where(Visit.user_id == user_id)
        .where(Visit.deleted_at.is_(None))
        .where(Poi.status == "published")
        .group_by(Poi.category_id)
    )
    v_res = await session.execute(v_stmt)
    for row in v_res.all():
        cid, cnt = row
        collected_by_cat[int(cid)] = int(cnt)
        total_collected += int(cnt)

    # Also need total visits count irrespective of poi status? Use published filtered for now.
    # If user visited hidden pois, they still count as history but not towards completion.
    # total_collected above already counts only published visits.

    # Overall completion
    completion_pct = 0.0
    if total_pois > 0:
        completion_pct = round((total_collected / total_pois) * 100, 2)

    by_category = []
    for cat in categories:
        tot = totals_by_cat.get(cat.id, 0)
        coll = collected_by_cat.get(cat.id, 0)
        pct = 0.0
        if tot > 0:
            pct = round((coll / tot) * 100, 2)
        by_category.append(
            {
                "category_id": cat.id,
                "slug": cat.slug,
                "name": cat.name,
                "name_en": cat.name_en,
                "icon": cat.icon,
                "color": cat.color,
                "total": tot,
                "total_in_category": tot,
                "collected": coll,
                "completion_pct": pct,
            }
        )

    # Shape per §13.1: {by_category, total, completion_pct} + extended fields for UI
    return {
        "total": total_collected,
        "total_collected": total_collected,
        "collected": total_collected,
        "total_pois": total_pois,
        "total_published": total_pois,
        "completion_pct": completion_pct,
        "completion": completion_pct,
        "by_category": by_category,
    }
