"""Add DB-backed achievement definitions for visit and streak badges.

Revision ID: 010_achievement_definitions
Revises: 009_visit_reviews
Create Date: 2026-12-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "010_achievement_definitions"
down_revision: str | None = "009_visit_reviews"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DEFINITIONS = [
    (
        "unique_places_1",
        "unique_places",
        "První úlovek",
        "First Catch",
        "/badges/achievement-unique-places.svg",
        {"metric": "unique_places", "threshold": 1},
    ),
    (
        "unique_places_10",
        "unique_places",
        "Deset bodů, nula omluv",
        "Ten Points, Zero Excuses",
        "/badges/achievement-unique-places.svg",
        {"metric": "unique_places", "threshold": 10},
    ),
    (
        "unique_places_25",
        "unique_places",
        "Skoro domorodec",
        "Almost a Local",
        "/badges/achievement-unique-places.svg",
        {"metric": "unique_places", "threshold": 25},
    ),
    (
        "unique_places_50",
        "unique_places",
        "Padesát odstínů soutoku",
        "Fifty Shades of Confluence",
        "/badges/achievement-unique-places.svg",
        {"metric": "unique_places", "threshold": 50},
    ),
    (
        "unique_places_100",
        "unique_places",
        "Stovkař bez navigace",
        "Century Without a Map",
        "/badges/achievement-unique-places.svg",
        {"metric": "unique_places", "threshold": 100},
    ),
    (
        "unique_places_250",
        "unique_places",
        "Kartograf v ohrožení",
        "Cartographer in Danger",
        "/badges/achievement-unique-places.svg",
        {"metric": "unique_places", "threshold": 250},
    ),
    (
        "visits_10",
        "visits",
        "Teploměr zahřátý",
        "GPS Warm-Up",
        "/badges/achievement-visits.svg",
        {"metric": "total_visits", "threshold": 10},
    ),
    (
        "visits_25",
        "visits",
        "Věrný zákazník přírody",
        "Nature's Regular",
        "/badges/achievement-visits.svg",
        {"metric": "total_visits", "threshold": 25},
    ),
    (
        "visits_50",
        "visits",
        "Padesát razítek v botě",
        "Fifty Stamps in the Boot",
        "/badges/achievement-visits.svg",
        {"metric": "total_visits", "threshold": 50},
    ),
    (
        "visits_100",
        "visits",
        "Noční můra bot",
        "Bot's Nightmare",
        "/badges/achievement-visits.svg",
        {"metric": "total_visits", "threshold": 100},
    ),
    (
        "visits_250",
        "visits",
        "Sériový výletník",
        "Serial Excursionist",
        "/badges/achievement-visits.svg",
        {"metric": "total_visits", "threshold": 250},
    ),
    (
        "visits_500",
        "visits",
        "Legenda okresních silnic",
        "District Road Legend",
        "/badges/achievement-visits.svg",
        {"metric": "total_visits", "threshold": 500},
    ),
    (
        "first_finder_1",
        "first_finder",
        "Rychlý prst",
        "Quick Finger",
        "/badges/achievement-first-finder.svg",
        {"metric": "first_finds", "threshold": 1},
    ),
    (
        "first_finder_10",
        "first_finder",
        "Desetkrát dřív než mapa",
        "Ten Steps Ahead of the Map",
        "/badges/achievement-first-finder.svg",
        {"metric": "first_finds", "threshold": 10},
    ),
    (
        "first_finder_25",
        "first_finder",
        "Kartografův nepřítel",
        "Cartographer's Enemy",
        "/badges/achievement-first-finder.svg",
        {"metric": "first_finds", "threshold": 25},
    ),
    (
        "first_finder_50",
        "first_finder",
        "Kdo dřív přijde, ten bere",
        "Early Bird Gets the Point",
        "/badges/achievement-first-finder.svg",
        {"metric": "first_finds", "threshold": 50},
    ),
    (
        "springs_10",
        "springs",
        "Studánkový someliér",
        "Spring Sommelier",
        "/badges/achievement-springs.svg",
        {"metric": "category_unique", "category_slug": "pramen", "threshold": 10},
    ),
    (
        "springs_50",
        "springs",
        "Vodní znalec",
        "Water Connoisseur",
        "/badges/achievement-springs.svg",
        {"metric": "category_unique", "category_slug": "pramen", "threshold": 50},
    ),
    (
        "springs_100",
        "springs",
        "Hydro-detektiv",
        "Hydro Detective",
        "/badges/achievement-springs.svg",
        {"metric": "category_unique", "category_slug": "pramen", "threshold": 100},
    ),
    (
        "confluences_10",
        "confluences",
        "Soutokový učeň",
        "Confluence Apprentice",
        "/badges/achievement-confluences.svg",
        {"metric": "category_unique", "category_slug": "soutok", "threshold": 10},
    ),
    (
        "confluences_50",
        "confluences",
        "Doktor Soutok",
        "Doctor Confluence",
        "/badges/achievement-confluences.svg",
        {"metric": "category_unique", "category_slug": "soutok", "threshold": 50},
    ),
    (
        "confluences_100",
        "confluences",
        "Pán soutoků",
        "Lord of the Confluences",
        "/badges/achievement-confluences.svg",
        {"metric": "category_unique", "category_slug": "soutok", "threshold": 100},
    ),
    (
        "countries_both",
        "countries",
        "Dvounárodní turista",
        "Two-Country Tourist",
        "/badges/achievement-countries.svg",
        {"metric": "country_both"},
    ),
    (
        "countries_10_each",
        "countries",
        "Přeshraniční pendler",
        "Cross-Border Commuter",
        "/badges/achievement-countries.svg",
        {"metric": "country_each", "threshold": 10},
    ),
    (
        "countries_50_each",
        "countries",
        "Celník v důchodu",
        "Retired Customs Officer",
        "/badges/achievement-countries.svg",
        {"metric": "country_each", "threshold": 50},
    ),
    (
        "countries_100_each",
        "countries",
        "Legenda dvou republik",
        "Legend of Two Republics",
        "/badges/achievement-countries.svg",
        {"metric": "country_each", "threshold": 100},
    ),
    (
        "weekly_streak_2",
        "weekly_streak",
        "Dvoutýdenní nadšení",
        "Two-Week Enthusiasm",
        "/badges/achievement-weekly-streak.svg",
        {"metric": "weekly_streak", "threshold": 2},
    ),
    (
        "weekly_streak_4",
        "weekly_streak",
        "Měsíc bez výmluv",
        "Month of No Excuses",
        "/badges/achievement-weekly-streak.svg",
        {"metric": "weekly_streak", "threshold": 4},
    ),
    (
        "weekly_streak_8",
        "weekly_streak",
        "Osmina roku v terénu",
        "Eight Weeks Outdoors",
        "/badges/achievement-weekly-streak.svg",
        {"metric": "weekly_streak", "threshold": 8},
    ),
    (
        "weekly_streak_12",
        "weekly_streak",
        "Čtvrt roku bez gauče",
        "Quarter Year Off the Couch",
        "/badges/achievement-weekly-streak.svg",
        {"metric": "weekly_streak", "threshold": 12},
    ),
    (
        "weekly_streak_26",
        "weekly_streak",
        "Půl roku na cestách",
        "Half-Year Rambler",
        "/badges/achievement-weekly-streak.svg",
        {"metric": "weekly_streak", "threshold": 26},
    ),
    (
        "weekly_streak_52",
        "weekly_streak",
        "Rok v botách",
        "A Year in Boots",
        "/badges/achievement-weekly-streak.svg",
        {"metric": "weekly_streak", "threshold": 52},
    ),
    (
        "daily_streak_3",
        "daily_streak",
        "Třídenní jiskra",
        "Three-Day Spark",
        "/badges/achievement-daily-streak.svg",
        {"metric": "daily_streak", "threshold": 3},
    ),
    (
        "daily_streak_7",
        "daily_streak",
        "Týden bez gauče",
        "Week Off the Couch",
        "/badges/achievement-daily-streak.svg",
        {"metric": "daily_streak", "threshold": 7},
    ),
    (
        "daily_streak_14",
        "daily_streak",
        "Čtrnáct dní na nohou",
        "Two Weeks on Foot",
        "/badges/achievement-daily-streak.svg",
        {"metric": "daily_streak", "threshold": 14},
    ),
    (
        "daily_streak_30",
        "daily_streak",
        "Měsíc v botách",
        "A Month in Boots",
        "/badges/achievement-daily-streak.svg",
        {"metric": "daily_streak", "threshold": 30},
    ),
    (
        "daily_streak_100",
        "daily_streak",
        "Boty si zaslouží důchod",
        "Boots Deserve a Pension",
        "/badges/achievement-daily-streak.svg",
        {"metric": "daily_streak", "threshold": 100},
    ),
    (
        "fun_weekend",
        "fun",
        "Sobota je taky den",
        "Saturday Counts Too",
        "/badges/achievement-weekend.svg",
        {"metric": "weekend_visit"},
    ),
    (
        "fun_early_bird",
        "fun",
        "Před snídaní",
        "Before Breakfast",
        "/badges/achievement-early-bird.svg",
        {"metric": "early_visit"},
    ),
    (
        "fun_four_seasons",
        "fun",
        "Čtyři roční období, jedna bota",
        "Four Seasons, One Boot",
        "/badges/achievement-four-seasons.svg",
        {"metric": "four_seasons"},
    ),
    (
        "fun_monthly_5",
        "fun",
        "Kvůli soutoku bez večeře",
        "Missed Dinner for a Confluence",
        "/badges/achievement-monthly.svg",
        {"metric": "monthly_visits", "threshold": 5},
    ),
]


def upgrade() -> None:
    op.create_table(
        "achievement_definitions",
        sa.Column("key", sa.Text(), primary_key=True),
        sa.Column("group_key", sa.Text(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("name_en", sa.Text(), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("description_en", sa.Text(), nullable=True),
        sa.Column("image_url", sa.Text(), nullable=False),
        sa.Column(
            "rule",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    definitions_table = sa.table(
        "achievement_definitions",
        sa.column("key", sa.Text()),
        sa.column("group_key", sa.Text()),
        sa.column("name", sa.Text()),
        sa.column("name_en", sa.Text()),
        sa.column("image_url", sa.Text()),
        sa.column("rule", postgresql.JSONB()),
        sa.column("sort_order", sa.Integer()),
        sa.column("is_active", sa.Boolean()),
    )
    op.bulk_insert(
        definitions_table,
        [
            {
                "key": key,
                "group_key": group_key,
                "name": name,
                "name_en": name_en,
                "image_url": image_url,
                "rule": rule,
                "sort_order": (index + 1) * 10,
                "is_active": True,
            }
            for index, (key, group_key, name, name_en, image_url, rule) in enumerate(
                _DEFINITIONS
            )
        ],
    )


def downgrade() -> None:
    op.drop_table("achievement_definitions")
