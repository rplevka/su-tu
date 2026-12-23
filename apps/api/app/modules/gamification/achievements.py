"""Computed achievement badges for profile honors and river completions.

Badges are derived on read from published POIs, visits, and the points ledger,
like the leaderboard. No achievement rows are persisted. River badges use a
curated catalog of major rivers selected by the documented confluence rule.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.gamification import service as gamification_service
from app.modules.pois.models import Category, Poi
from app.modules.visits.models import Visit

_NON_WORD_RE = re.compile(r"[^a-z0-9]+")
_PODIUM_IMAGES = {
    1: "/badges/podium-gold.svg",
    2: "/badges/podium-silver.svg",
    3: "/badges/podium-bronze.svg",
}


@dataclass(frozen=True)
class RiverBadge:
    """One eligible river achievement and its landmark artwork metadata."""

    key: str
    name: str
    name_en: str
    landmark: str
    landmark_en: str
    image_url: str
    aliases: tuple[str, ...] = ()


@dataclass(frozen=True)
class RegionBadge:
    """One collector honor region. Regions are CZ and SK for v1."""

    code: str
    name: str
    name_en: str
    image_url: str


# Selected 2026-12-23 from published CZ+SK soutok metadata: exclude generic
# creek/canal/ditch names, then keep rivers with at least 39 confluences.
# Names shared by several unrelated waterways are left out; Bečva groups its
# Vsetínská and Rožnovská Bečva branches. The expanded catalog has 32 rivers.
RIVER_BADGES: tuple[RiverBadge, ...] = (
    RiverBadge(
        "vltava",
        "Vltava",
        "Vltava",
        "Karlův most a Pražský hrad",
        "Charles Bridge and Prague Castle",
        "/badges/river-vltava.svg",
    ),
    RiverBadge(
        "labe",
        "Labe",
        "Elbe",
        "Hrad Střekov",
        "Střekov Castle",
        "/badges/river-labe.svg",
    ),
    RiverBadge(
        "morava",
        "Morava",
        "Morava",
        "Sloup Nejsvětější Trojice v Olomouci",
        "Holy Trinity Column in Olomouc",
        "/badges/river-morava.svg",
    ),
    RiverBadge(
        "sazava",
        "Sázava",
        "Sázava",
        "Český Šternberk",
        "Český Šternberk Castle",
        "/badges/river-sazava.svg",
    ),
    RiverBadge(
        "ohre",
        "Ohře",
        "Ohře",
        "Hrad Loket",
        "Loket Castle",
        "/badges/river-ohre.svg",
    ),
    RiverBadge(
        "odra",
        "Odra",
        "Oder",
        "Dolní Vítkovice",
        "Lower Vítkovice",
        "/badges/river-odra.svg",
    ),
    RiverBadge(
        "svratka",
        "Svratka",
        "Svratka",
        "Hrad Špilberk a Petrov",
        "Špilberk Castle and Petrov",
        "/badges/river-svratka.svg",
    ),
    RiverBadge(
        "becva",
        "Bečva",
        "Bečva",
        "Hrad Helfštýn",
        "Helfštýn Castle",
        "/badges/river-becva.svg",
        ("Vsetínská Bečva", "Rožnovská Bečva"),
    ),
    RiverBadge(
        "luznice",
        "Lužnice",
        "Lužnice",
        "Hrad Kotnov v Táboře",
        "Kotnov Castle in Tábor",
        "/badges/river-luznice.svg",
    ),
    RiverBadge(
        "jihlava",
        "Jihlava",
        "Jihlava",
        "Brána Matky Boží v Jihlavě",
        "Gate of the Mother of God in Jihlava",
        "/badges/river-jihlava.svg",
    ),
    RiverBadge(
        "jizera",
        "Jizera",
        "Jizera",
        "Suché skály",
        "Suché skály Rocks",
        "/badges/river-jizera.svg",
    ),
    RiverBadge(
        "berounka",
        "Berounka",
        "Berounka",
        "Hrad Karlštejn",
        "Karlštejn Castle",
        "/badges/river-berounka.svg",
    ),
    RiverBadge(
        "oslava",
        "Oslava",
        "Oslava",
        "Zámek Náměšť nad Oslavou",
        "Náměšť nad Oslavou Castle",
        "/badges/river-oslava.svg",
    ),
    RiverBadge(
        "svitava",
        "Svitava",
        "Svitava",
        "Zámek Blansko",
        "Blansko Castle",
        "/badges/river-svitava.svg",
    ),
    RiverBadge(
        "dyje",
        "Dyje",
        "Dyje",
        "Zámek Vranov nad Dyjí",
        "Vranov nad Dyjí Castle",
        "/badges/river-dyje.svg",
    ),
    RiverBadge(
        "ostravice",
        "Ostravice",
        "Ostravice",
        "Kostel sv. Bartoloměje v Ostravě",
        "St. Bartholomew Church in Ostrava",
        "/badges/river-ostravice.svg",
    ),
    RiverBadge(
        "otava",
        "Otava",
        "Otava",
        "Kamenný most v Písku",
        "Stone Bridge in Písek",
        "/badges/river-otava.svg",
    ),
    RiverBadge(
        "litava",
        "Litava",
        "Litava",
        "Bitva tří císařů u Slavkova",
        "Battle of the Three Emperors at Austerlitz",
        "/badges/river-litava.svg",
    ),
    RiverBadge(
        "hron",
        "Hron",
        "Hron",
        "Zvolenský zámok",
        "Zvolen Castle",
        "/badges/river-hron.svg",
    ),
    RiverBadge(
        "vah",
        "Váh",
        "Váh",
        "Trenčiansky hrad",
        "Trenčín Castle",
        "/badges/river-vah.svg",
    ),
    RiverBadge(
        "hornad",
        "Hornád",
        "Hornád",
        "Spišský hrad",
        "Spiš Castle",
        "/badges/river-hornad.svg",
    ),
    RiverBadge(
        "torysa",
        "Torysa",
        "Torysa",
        "Šarišský hrad",
        "Šariš Castle",
        "/badges/river-torysa.svg",
    ),
    RiverBadge(
        "topla",
        "Topľa",
        "Topľa",
        "Bardejov",
        "Bardejov",
        "/badges/river-topla.svg",
    ),
    RiverBadge(
        "poprad",
        "Poprad",
        "Poprad",
        "Kriváň a Popradské pleso",
        "Kriváň and Popradské pleso",
        "/badges/river-poprad.svg",
    ),
    RiverBadge(
        "turiec",
        "Turiec",
        "Turiec",
        "Matica slovenská v Martine",
        "Matica slovenská in Martin",
        "/badges/river-turiec.svg",
    ),
    RiverBadge(
        "nitra",
        "Nitra",
        "Nitra",
        "Bojnický zámok",
        "Bojnice Castle",
        "/badges/river-nitra.svg",
    ),
    RiverBadge(
        "slana",
        "Slaná",
        "Slaná",
        "Hrad Krásna Hôrka",
        "Krásna Hôrka Castle",
        "/badges/river-slana.svg",
    ),
    RiverBadge(
        "rimava",
        "Rimava",
        "Rimava",
        "Kostol sv. Jána Krstiteľa v Rimavskej Sobote",
        "St. John the Baptist Church in Rimavská Sobota",
        "/badges/river-rimava.svg",
    ),
    RiverBadge(
        "kysuca",
        "Kysuca",
        "Kysuca",
        "Budatínsky hrad",
        "Budatín Castle",
        "/badges/river-kysuca.svg",
    ),
    RiverBadge(
        "laborec",
        "Laborec",
        "Laborec",
        "Hrad Brekov",
        "Brekov Castle",
        "/badges/river-laborec.svg",
    ),
    RiverBadge(
        "slatina",
        "Slatina",
        "Slatina",
        "Pustý hrad pri Zvolene",
        "Pustý hrad ruins near Zvolen",
        "/badges/river-slatina.svg",
    ),
    RiverBadge(
        "hnilec",
        "Hnilec",
        "Hnilec",
        "Dobšinská ľadová jaskyňa",
        "Dobšiná Ice Cave",
        "/badges/river-hnilec.svg",
    ),
)

REGION_BADGES: dict[str, RegionBadge] = {
    "CZ": RegionBadge("CZ", "Česko", "Czechia", "/badges/region-cz.svg"),
    "SK": RegionBadge("SK", "Slovensko", "Slovakia", "/badges/region-sk.svg"),
}


def normalize_river_name(name: str) -> str:
    """Lowercase, strip diacritics, and collapse punctuation to spaces."""
    value = (
        unicodedata.normalize("NFKD", name or "")
        .encode("ascii", "ignore")
        .decode("ascii")
        .lower()
    )
    return _NON_WORD_RE.sub(" ", value).strip()


RIVER_BY_NAME: dict[str, RiverBadge] = {}
for _badge in RIVER_BADGES:
    for _alias in (_badge.key, _badge.name, _badge.name_en, *_badge.aliases):
        _key = normalize_river_name(_alias)
        if _key:
            RIVER_BY_NAME.setdefault(_key, _badge)


def _river_badge_for_metadata(metadata: object) -> tuple[RiverBadge, ...]:
    """Return every catalog river named as river_a or river_b on a POI."""
    if not isinstance(metadata, dict):
        return ()
    found: list[RiverBadge] = []
    seen: set[str] = set()
    for field in ("river_a", "river_b"):
        key = normalize_river_name(str(metadata.get(field) or ""))
        badge = RIVER_BY_NAME.get(key)
        if badge is not None and badge.key not in seen:
            seen.add(badge.key)
            found.append(badge)
    return tuple(found)


def _sort_river_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Order river badges by completion ratio, then collected count."""
    return sorted(
        rows,
        key=lambda row: (
            row["collected"] / row["total"] if row["total"] else 0.0,
            row["collected"],
        ),
        reverse=True,
    )


async def _river_progress(
    session: AsyncSession,
    user_id: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    totals = {badge.key: 0 for badge in RIVER_BADGES}
    collected = {badge.key: 0 for badge in RIVER_BADGES}
    latest: dict[str, datetime] = {}

    visit_rows = await session.execute(
        select(Visit.poi_id, func.max(Visit.visited_at))
        .where(Visit.user_id == user_id, Visit.deleted_at.is_(None))
        .group_by(Visit.poi_id)
    )
    visited_by_poi = {int(poi_id): visited_at for poi_id, visited_at in visit_rows.all()}

    poi_rows = await session.execute(
        select(Poi.id, Poi.metadata_)
        .join(Category, Category.id == Poi.category_id)
        .where(
            Category.slug == "soutok",
            Poi.status == "published",
            Poi.metadata_["country"].astext.in_(("CZ", "SK")),
        )
    )
    for poi_id, metadata in poi_rows.all():
        for badge in _river_badge_for_metadata(metadata):
            totals[badge.key] += 1
            visited_at = visited_by_poi.get(int(poi_id))
            if visited_at is not None:
                collected[badge.key] += 1
                current = latest.get(badge.key)
                if current is None or visited_at > current:
                    latest[badge.key] = visited_at

    river_rows: list[dict[str, Any]] = []
    earned_rows: list[dict[str, Any]] = []
    for badge in RIVER_BADGES:
        total = totals[badge.key]
        got = collected[badge.key]
        earned = total > 0 and got == total
        earned_at = latest.get(badge.key) if earned else None
        river_rows.append(
            {
                "key": badge.key,
                "name": badge.name,
                "name_en": badge.name_en,
                "landmark": badge.landmark,
                "landmark_en": badge.landmark_en,
                "image_url": badge.image_url,
                "collected": got,
                "total": total,
                "earned": earned,
                "earned_at": earned_at,
            }
        )
        if earned:
            earned_rows.append(
                {
                    "key": f"river:{badge.key}",
                    "kind": "river_completion",
                    "name": badge.name,
                    "name_en": badge.name_en,
                    "image_url": badge.image_url,
                    "earned_at": earned_at,
                    "collected": got,
                    "total": total,
                }
            )
    return _sort_river_rows(river_rows), earned_rows


async def _region_top_points(session: AsyncSession) -> dict[str, tuple[int, int]]:
    # Each region's all-time points leader; ties use lower user id like the board.
    result = await session.execute(
        text(
            """
            WITH totals AS (
              SELECT p.metadata->>'country' AS region,
                     e.user_id,
                     SUM(e.points) AS points
              FROM point_events e
              JOIN pois p ON p.id = e.poi_id
              WHERE p.metadata->>'country' IN ('CZ', 'SK')
              GROUP BY 1, 2
              HAVING SUM(e.points) > 0
            )
            SELECT DISTINCT ON (region) region, user_id, points
            FROM totals
            ORDER BY region, points DESC, user_id ASC
            """
        )
    )
    return {
        str(region): (int(user_id), int(points))
        for region, user_id, points in result.all()
    }


async def get_user_achievements(
    session: AsyncSession,
    *,
    user_id: int,
) -> dict[str, Any]:
    """Compute the profile badge payload for one user."""
    river_rows, river_earned = await _river_progress(session, user_id)

    honor_rows: list[dict[str, Any]] = []
    leaderboard, _total = await gamification_service.get_leaderboard(
        session,
        period="all",
        category_slug=None,
        limit=1,
        offset=0,
    )
    top_points: int | None = None
    if leaderboard and leaderboard[0].user_id == user_id and leaderboard[0].points > 0:
        top_points = leaderboard[0].points
        honor_rows.append(
            {
                "key": "top_collector",
                "kind": "top_collector",
                "name": "Top collector",
                "name_en": "Top collector",
                "image_url": "/badges/top-collector.svg",
                "points": top_points,
            }
        )

    region_leaders = await _region_top_points(session)
    region_top: list[str] = []
    for code in sorted(REGION_BADGES):
        leader = region_leaders.get(code)
        if leader is None or leader[0] != user_id:
            continue
        badge = REGION_BADGES[code]
        region_top.append(code)
        honor_rows.append(
            {
                "key": f"region_top:{code}",
                "kind": "region_top",
                "name": badge.name,
                "name_en": badge.name_en,
                "image_url": badge.image_url,
                "region": code,
                "points": leader[1],
            }
        )

    podium_rows = await session.execute(
        select(Visit.poi_id, Poi.name, Visit.poi_visit_rank, Visit.visited_at)
        .join(Poi, Poi.id == Visit.poi_id)
        .where(
            Visit.user_id == user_id,
            Visit.deleted_at.is_(None),
            Visit.poi_visit_rank.in_((1, 2, 3)),
        )
        .order_by(Visit.visited_at.desc().nullslast(), Visit.id.desc())
    )
    podium_earned: list[dict[str, Any]] = []
    for poi_id, poi_name, tier, visited_at in podium_rows.all():
        rank = int(tier)
        podium_earned.append(
            {
                "key": f"poi_podium:{int(poi_id)}:{rank}",
                "kind": "poi_podium",
                "name": str(poi_name),
                "name_en": str(poi_name),
                "image_url": _PODIUM_IMAGES[rank],
                "earned_at": visited_at,
                "tier": rank,
                "poi_id": int(poi_id),
                "poi_name": str(poi_name),
            }
        )

    earned = [*honor_rows, *river_earned, *podium_earned]
    return {
        "earned": earned,
        "rivers": river_rows,
        "summary": {
            "total_earned": len(earned),
            "river_badges": len(river_earned),
            "rivers_completed": len(river_earned),
            "rivers_total": len(RIVER_BADGES),
            "podium_badges": len(podium_earned),
            "top_collector": top_points is not None,
            "region_top": region_top,
        },
    }
