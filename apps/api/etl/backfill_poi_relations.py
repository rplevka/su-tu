"""Backfill generic POI relations for named river springs (§14, §21).

Usage:
    uv run --frozen python -m etl.backfill_poi_relations
"""

import asyncio
import json
import re
import unicodedata
from typing import Any

from geoalchemy2.shape import to_shape
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import AsyncSessionLocal
from app.modules.pois.models import Category, Poi

_CONFIDENCE_RANK = {"high": 0, "medium": 1, "low": 2}
_SPRING_PREFIXES = ("pramen rieky ", "pramen reky ", "pramen ", "studanka ")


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
        if raw.endswith(("ica", "uca")):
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
        f"{prefix}{form}" for form in forms for prefix in _SPRING_PREFIXES
    }


def _best_spring_for_river(
    confluence: Poi,
    river: str,
    springs_by_name: dict[str, list[Poi]],
    used_spring_ids: set[int],
) -> Poi | None:
    metadata = confluence.metadata_ or {}
    target_shape = to_shape(confluence.geom)
    target_country = str(metadata.get("country") or "").upper()
    best: tuple[tuple[int, int, float, int], Poi] | None = None
    for spring_name in _river_spring_names(river):
        for spring in springs_by_name.get(spring_name, []):
            if spring.id in used_spring_ids:
                continue
            spring_meta = spring.metadata_ or {}
            spring_country = str(spring_meta.get("country") or "").upper()
            country_rank = 0 if target_country and spring_country == target_country else 1
            shape = to_shape(spring.geom)
            distance_score = (shape.x - target_shape.x) ** 2 + (
                shape.y - target_shape.y
            ) ** 2
            score = (
                country_rank,
                _CONFIDENCE_RANK.get(spring.confidence, 9),
                distance_score,
                spring.id,
            )
            if best is None or score < best[0]:
                best = (score, spring)
    return best[1] if best is not None else None


async def backfill_poi_relations(session: AsyncSession) -> int:
    """Upsert river spring relations for all published confluences."""
    categories = {
        category.slug: category
        for category in (
            await session.execute(
                select(Category).where(Category.slug.in_(("soutok", "pramen")))
            )
        ).scalars()
    }
    soutok = categories.get("soutok")
    pramen = categories.get("pramen")
    if soutok is None or pramen is None:
        return 0

    confluences = list(
        (
            await session.execute(
                select(Poi).where(Poi.category_id == soutok.id, Poi.status == "published")
            )
        ).scalars()
    )
    springs = list(
        (
            await session.execute(
                select(Poi).where(Poi.category_id == pramen.id, Poi.status == "published")
            )
        ).scalars()
    )
    springs_by_name: dict[str, list[Poi]] = {}
    for spring in springs:
        springs_by_name.setdefault(_normalize_name(spring.name), []).append(spring)

    rows: list[dict[str, Any]] = []
    for confluence in confluences:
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
        used_spring_ids: set[int] = set()
        for river in rivers:
            matched_spring = _best_spring_for_river(
                confluence, river, springs_by_name, used_spring_ids
            )
            if matched_spring is None:
                continue
            used_spring_ids.add(matched_spring.id)
            rows.append(
                {
                    "from_poi_id": confluence.id,
                    "to_poi_id": matched_spring.id,
                    "relation_type": "river_spring",
                    "metadata": json.dumps({"river": river}, ensure_ascii=False),
                }
            )

    if rows:
        await session.execute(
            text(
                """
                INSERT INTO poi_relations
                  (from_poi_id, to_poi_id, relation_type, metadata)
                VALUES
                  (:from_poi_id, :to_poi_id, :relation_type, CAST(:metadata AS jsonb))
                ON CONFLICT (from_poi_id, to_poi_id, relation_type)
                DO UPDATE SET metadata = EXCLUDED.metadata
                """
            ),
            rows,
        )
        await session.commit()
    return len(rows)


async def main() -> None:
    async with AsyncSessionLocal() as session:
        count = await backfill_poi_relations(session)
    print(f"Backfilled {count} river spring relation(s)")


if __name__ == "__main__":
    asyncio.run(main())
