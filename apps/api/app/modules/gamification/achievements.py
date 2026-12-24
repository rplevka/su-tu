"""Computed achievement badges for profile honors and river completions.

Badges are derived on read from published POIs, visits, and the points ledger,
like the leaderboard. No achievement rows are persisted. River badges use a
curated catalog of major rivers selected by the documented confluence rule.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.auth.models import User
from app.modules.gamification import service as gamification_service
from app.modules.gamification.models import AchievementDefinition
from app.modules.pois.models import Category, Poi
from app.modules.visits.models import Visit

_NON_WORD_RE = re.compile(r"[^a-z0-9]+")
_COUNTRY_TIMEZONES: dict[str, ZoneInfo] = {
    "CZ": ZoneInfo("Europe/Prague"),
    "SK": ZoneInfo("Europe/Bratislava"),
}
_DEFAULT_TIMEZONE = _COUNTRY_TIMEZONES["CZ"]
_EARLY_VISIT_HOUR = 9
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


@dataclass(frozen=True)
class _ActivityStats:
    """Precomputed visit aggregates shared by the DB-defined activity rules."""

    unique_places: int
    total_visits: int
    first_finds: int
    categories: dict[str, int]
    countries: dict[str, int]
    best_daily_streak: int
    best_weekly_streak: int
    weekend_visit: bool
    early_visit: bool
    seasons: int
    monthly_visits: int


def _longest_consecutive_run(values: list[date], step: timedelta) -> int:
    longest = 0
    current = 0
    previous: date | None = None
    for value in values:
        if previous is not None and value - previous == step:
            current += 1
        else:
            current = 1
        longest = max(longest, current)
        previous = value
    return longest


def _season_for_month(month: int) -> int:
    if month in (12, 1, 2):
        return 1
    if month in (3, 4, 5):
        return 2
    if month in (6, 7, 8):
        return 3
    return 4


def _timezone_for_country(country: object) -> ZoneInfo:
    """Return the POI country's local timezone, falling back to Czech time."""
    if country is None:
        return _DEFAULT_TIMEZONE
    code = str(country).strip().upper()
    return _COUNTRY_TIMEZONES.get(code, _DEFAULT_TIMEZONE)


def _compute_activity_stats(rows: list[Any]) -> _ActivityStats:
    poi_ids: set[int] = set()
    category_pois: dict[str, set[int]] = defaultdict(set)
    country_pois: dict[str, set[int]] = defaultdict(set)
    local_dates: set[date] = set()
    local_weeks: set[date] = set()
    month_counts: Counter[tuple[int, int]] = Counter()
    seasons: set[int] = set()
    weekend_visit = False
    early_visit = False
    first_finds = 0

    for poi_id, visit_rank, visited_at, category_slug, country in rows:
        pid = int(poi_id)
        poi_ids.add(pid)
        if category_slug:
            category_pois[str(category_slug)].add(pid)
        country_code = str(country).strip().upper() if country else None
        if country_code:
            country_pois[country_code].add(pid)
        if visit_rank == 1:
            first_finds += 1

        if visited_at.tzinfo is None:
            visited_at = visited_at.replace(tzinfo=UTC)
        local = visited_at.astimezone(_timezone_for_country(country_code))
        local_date = local.date()
        local_dates.add(local_date)
        local_weeks.add(local_date - timedelta(days=local_date.weekday()))
        month_counts[(local.year, local.month)] += 1
        seasons.add(_season_for_month(local.month))
        if local.weekday() >= 5:
            weekend_visit = True
        if local.hour < _EARLY_VISIT_HOUR:
            early_visit = True

    return _ActivityStats(
        unique_places=len(poi_ids),
        total_visits=len(rows),
        first_finds=first_finds,
        categories={slug: len(ids) for slug, ids in category_pois.items()},
        countries={code: len(ids) for code, ids in country_pois.items()},
        best_daily_streak=_longest_consecutive_run(
            sorted(local_dates), timedelta(days=1)
        ),
        best_weekly_streak=_longest_consecutive_run(
            sorted(local_weeks), timedelta(days=7)
        ),
        weekend_visit=weekend_visit,
        early_visit=early_visit,
        seasons=len(seasons),
        monthly_visits=max(month_counts.values(), default=0),
    )


def _rule_threshold(rule: dict[str, Any]) -> int | None:
    value = rule.get("threshold")
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    threshold = int(value)
    return threshold if threshold > 0 else None


async def _active_user_count(session: AsyncSession) -> int:
    result = await session.execute(
        select(func.count()).select_from(User).where(User.is_active.is_(True))
    )
    return int(result.scalar_one())


def _earned_pct(earned_users: int, total_users: int) -> int:
    if total_users <= 0:
        return 0
    return round(100 * earned_users / total_users)


def _evaluate_activity_rule(
    rule: dict[str, Any], stats: _ActivityStats
) -> tuple[str, int, int] | None:
    """Return (metric, value, target) for a DB definition rule, or None if invalid."""
    metric = rule.get("metric")
    if not isinstance(metric, str):
        return None

    if metric == "unique_places":
        target = _rule_threshold(rule)
        return None if target is None else (metric, stats.unique_places, target)
    if metric == "total_visits":
        target = _rule_threshold(rule)
        return None if target is None else (metric, stats.total_visits, target)
    if metric == "first_finds":
        target = _rule_threshold(rule)
        return None if target is None else (metric, stats.first_finds, target)
    if metric == "category_unique":
        slug = rule.get("category_slug")
        target = _rule_threshold(rule)
        if not isinstance(slug, str) or target is None:
            return None
        return metric, stats.categories.get(slug, 0), target
    if metric == "country_both":
        visited = sum(1 for code in ("CZ", "SK") if stats.countries.get(code, 0) > 0)
        return metric, visited, 2
    if metric == "country_each":
        target = _rule_threshold(rule)
        if target is None:
            return None
        value = min(stats.countries.get("CZ", 0), stats.countries.get("SK", 0))
        return metric, value, target
    if metric == "weekly_streak":
        target = _rule_threshold(rule)
        return None if target is None else (metric, stats.best_weekly_streak, target)
    if metric == "daily_streak":
        target = _rule_threshold(rule)
        return None if target is None else (metric, stats.best_daily_streak, target)
    if metric == "weekend_visit":
        return metric, int(stats.weekend_visit), 1
    if metric == "early_visit":
        return metric, int(stats.early_visit), 1
    if metric == "four_seasons":
        return metric, stats.seasons, 4
    if metric == "monthly_visits":
        target = _rule_threshold(rule)
        return None if target is None else (metric, stats.monthly_visits, target)
    return None


async def _activity_progress(
    session: AsyncSession,
    user_id: int,
    *,
    total_users: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    definition_rows = await session.execute(
        select(AchievementDefinition)
        .where(AchievementDefinition.is_active.is_(True))
        .order_by(AchievementDefinition.sort_order, AchievementDefinition.key)
    )
    definitions = list(definition_rows.scalars().all())
    if not definitions:
        return [], []

    visit_rows = await session.execute(
        select(
            Visit.user_id,
            Visit.poi_id,
            Visit.poi_visit_rank,
            Visit.visited_at,
            Category.slug,
            Poi.metadata_["country"].astext,
        )
        .select_from(Visit)
        .join(User, User.id == Visit.user_id)
        .join(Poi, Poi.id == Visit.poi_id)
        .join(Category, Category.id == Poi.category_id)
        .where(
            Visit.deleted_at.is_(None),
            Poi.status == "published",
            User.is_active.is_(True),
        )
    )
    rows_by_user: dict[int, list[Any]] = defaultdict(list)
    for row in visit_rows.all():
        rows_by_user[int(row[0])].append(
            (row[1], row[2], row[3], row[4], row[5])
        )
    stats_by_user = {
        uid: _compute_activity_stats(rows) for uid, rows in rows_by_user.items()
    }
    stats = stats_by_user.get(user_id) or _compute_activity_stats([])

    activity_rows: list[dict[str, Any]] = []
    earned_rows: list[dict[str, Any]] = []
    for definition in definitions:
        rule = definition.rule_ if isinstance(definition.rule_, dict) else {}
        evaluated = _evaluate_activity_rule(rule, stats)
        if evaluated is None:
            continue
        metric, value, target = evaluated
        earned = value >= target
        earned_users = 0
        for other_stats in stats_by_user.values():
            other = _evaluate_activity_rule(rule, other_stats)
            if other is not None and other[1] >= other[2]:
                earned_users += 1
        activity_rows.append(
            {
                "key": definition.key,
                "group_key": definition.group_key,
                "name": definition.name,
                "name_en": definition.name_en,
                "description": definition.description,
                "description_en": definition.description_en,
                "image_url": definition.image_url,
                "metric": metric,
                "value": value,
                "target": target,
                "earned": earned,
                "earned_pct": _earned_pct(earned_users, total_users),
                "earned_at": None,
            }
        )
        if earned:
            earned_rows.append(
                {
                    "key": f"activity:{definition.key}",
                    "kind": "activity",
                    "name": definition.name,
                    "name_en": definition.name_en,
                    "image_url": definition.image_url,
                    "earned_at": None,
                }
            )
    return activity_rows, earned_rows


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
    *,
    total_users: int,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    totals = {badge.key: 0 for badge in RIVER_BADGES}
    collected = {badge.key: 0 for badge in RIVER_BADGES}
    latest: dict[str, datetime] = {}
    poi_badges: dict[int, tuple[RiverBadge, ...]] = {}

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
        badges = _river_badge_for_metadata(metadata)
        poi_badges[int(poi_id)] = badges
        for badge in badges:
            totals[badge.key] += 1
            visited_at = visited_by_poi.get(int(poi_id))
            if visited_at is not None:
                collected[badge.key] += 1
                current = latest.get(badge.key)
                if current is None or visited_at > current:
                    latest[badge.key] = visited_at

    cohort_rows = await session.execute(
        select(Visit.user_id, Visit.poi_id)
        .distinct()
        .join(User, User.id == Visit.user_id)
        .join(Poi, Poi.id == Visit.poi_id)
        .join(Category, Category.id == Poi.category_id)
        .where(
            Visit.deleted_at.is_(None),
            Category.slug == "soutok",
            Poi.status == "published",
            Poi.metadata_["country"].astext.in_(("CZ", "SK")),
            User.is_active.is_(True),
        )
    )
    cohort_counts: dict[int, Counter[str]] = defaultdict(Counter)
    for cohort_user_id, cohort_poi_id in cohort_rows.all():
        for badge in poi_badges.get(int(cohort_poi_id), ()):
            cohort_counts[int(cohort_user_id)][badge.key] += 1

    river_rows: list[dict[str, Any]] = []
    earned_rows: list[dict[str, Any]] = []
    for badge in RIVER_BADGES:
        total = totals[badge.key]
        got = collected[badge.key]
        earned = total > 0 and got == total
        earned_at = latest.get(badge.key) if earned else None
        earned_users = 0
        if total > 0:
            earned_users = sum(
                1
                for counts in cohort_counts.values()
                if counts.get(badge.key, 0) == total
            )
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
                "earned_pct": _earned_pct(earned_users, total_users),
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
    total_users = await _active_user_count(session)
    river_rows, river_earned = await _river_progress(
        session, user_id, total_users=total_users
    )
    activity_rows, activity_earned = await _activity_progress(
        session, user_id, total_users=total_users
    )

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
        if tier is None:
            continue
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

    earned = [*honor_rows, *river_earned, *podium_earned, *activity_earned]
    return {
        "earned": earned,
        "rivers": river_rows,
        "activities": activity_rows,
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
