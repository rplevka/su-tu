"""Add localized requirement descriptions to seeded activity badges.

Revision ID: 011_achievement_descriptions
Revises: 010_achievement_definitions
Create Date: 2026-12-23
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "011_achievement_descriptions"
down_revision: str | None = "010_achievement_definitions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DESCRIPTIONS: list[tuple[str, str, str]] = [
    ("unique_places_1", "Navštivte alespoň jedno místo.", "Visit at least one place."),
    ("unique_places_10", "Navštivte 10 různých míst.", "Visit 10 unique places."),
    ("unique_places_25", "Navštivte 25 různých míst.", "Visit 25 unique places."),
    ("unique_places_50", "Navštivte 50 různých míst.", "Visit 50 unique places."),
    ("unique_places_100", "Navštivte 100 různých míst.", "Visit 100 unique places."),
    ("unique_places_250", "Navštivte 250 různých míst.", "Visit 250 unique places."),
    (
        "visits_10",
        "Zapište 10 návštěv. Opakované návštěvy se počítají.",
        "Log 10 visits. Revisits count.",
    ),
    (
        "visits_25",
        "Zapište 25 návštěv. Opakované návštěvy se počítají.",
        "Log 25 visits. Revisits count.",
    ),
    (
        "visits_50",
        "Zapište 50 návštěv. Opakované návštěvy se počítají.",
        "Log 50 visits. Revisits count.",
    ),
    (
        "visits_100",
        "Zapište 100 návštěv. Opakované návštěvy se počítají.",
        "Log 100 visits. Revisits count.",
    ),
    (
        "visits_250",
        "Zapište 250 návštěv. Opakované návštěvy se počítají.",
        "Log 250 visits. Revisits count.",
    ),
    (
        "visits_500",
        "Zapište 500 návštěv. Opakované návštěvy se počítají.",
        "Log 500 visits. Revisits count.",
    ),
    (
        "first_finder_1",
        "Buďte prvním návštěvníkem jednoho místa.",
        "Be the first visitor at one place.",
    ),
    (
        "first_finder_10",
        "Buďte prvním návštěvníkem 10 míst.",
        "Be the first visitor at 10 places.",
    ),
    (
        "first_finder_25",
        "Buďte prvním návštěvníkem 25 míst.",
        "Be the first visitor at 25 places.",
    ),
    (
        "first_finder_50",
        "Buďte prvním návštěvníkem 50 míst.",
        "Be the first visitor at 50 places.",
    ),
    ("springs_10", "Navštivte 10 různých pramenů.", "Visit 10 unique springs."),
    ("springs_50", "Navštivte 50 různých pramenů.", "Visit 50 unique springs."),
    ("springs_100", "Navštivte 100 různých pramenů.", "Visit 100 unique springs."),
    (
        "confluences_10",
        "Navštivte 10 různých soutoků.",
        "Visit 10 unique confluences.",
    ),
    (
        "confluences_50",
        "Navštivte 50 různých soutoků.",
        "Visit 50 unique confluences.",
    ),
    (
        "confluences_100",
        "Navštivte 100 různých soutoků.",
        "Visit 100 unique confluences.",
    ),
    (
        "countries_both",
        "Navštivte alespoň jedno místo v Česku a jedno na Slovensku.",
        "Visit at least one place in Czechia and one in Slovakia.",
    ),
    (
        "countries_10_each",
        "Navštivte 10 různých míst v Česku a 10 na Slovensku.",
        "Visit 10 unique places in Czechia and 10 in Slovakia.",
    ),
    (
        "countries_50_each",
        "Navštivte 50 různých míst v Česku a 50 na Slovensku.",
        "Visit 50 unique places in Czechia and 50 in Slovakia.",
    ),
    (
        "countries_100_each",
        "Navštivte 100 různých míst v Česku a 100 na Slovensku.",
        "Visit 100 unique places in Czechia and 100 in Slovakia.",
    ),
    (
        "weekly_streak_2",
        "Zapište návštěvu alespoň jednou týdně 2 týdny po sobě.",
        "Log a visit at least once a week for 2 weeks in a row.",
    ),
    (
        "weekly_streak_4",
        "Zapište návštěvu alespoň jednou týdně 4 týdny po sobě.",
        "Log a visit at least once a week for 4 weeks in a row.",
    ),
    (
        "weekly_streak_8",
        "Zapište návštěvu alespoň jednou týdně 8 týdnů po sobě.",
        "Log a visit at least once a week for 8 weeks in a row.",
    ),
    (
        "weekly_streak_12",
        "Zapište návštěvu alespoň jednou týdně 12 týdnů po sobě.",
        "Log a visit at least once a week for 12 weeks in a row.",
    ),
    (
        "weekly_streak_26",
        "Zapište návštěvu alespoň jednou týdně 26 týdnů po sobě.",
        "Log a visit at least once a week for 26 weeks in a row.",
    ),
    (
        "weekly_streak_52",
        "Zapište návštěvu alespoň jednou týdně 52 týdnů po sobě.",
        "Log a visit at least once a week for 52 weeks in a row.",
    ),
    (
        "daily_streak_3",
        "Navštivte alespoň jedno místo 3 dny po sobě.",
        "Visit at least one place 3 days in a row.",
    ),
    (
        "daily_streak_7",
        "Navštivte alespoň jedno místo 7 dní po sobě.",
        "Visit at least one place 7 days in a row.",
    ),
    (
        "daily_streak_14",
        "Navštivte alespoň jedno místo 14 dní po sobě.",
        "Visit at least one place 14 days in a row.",
    ),
    (
        "daily_streak_30",
        "Navštivte alespoň jedno místo 30 dní po sobě.",
        "Visit at least one place 30 days in a row.",
    ),
    (
        "daily_streak_100",
        "Navštivte alespoň jedno místo 100 dní po sobě.",
        "Visit at least one place 100 days in a row.",
    ),
    (
        "fun_weekend",
        "Navštivte místo v sobotu nebo v neděli.",
        "Visit a place on Saturday or Sunday.",
    ),
    (
        "fun_early_bird",
        "Navštivte místo před 9:00 pražského času.",
        "Visit a place before 09:00 Prague time.",
    ),
    (
        "fun_four_seasons",
        "Navštivte místo ve všech čtyřech ročních obdobích.",
        "Visit a place in all four seasons.",
    ),
    (
        "fun_monthly_5",
        "Zapište 5 návštěv v jednom kalendářním měsíci.",
        "Log 5 visits in one calendar month.",
    ),
]


def upgrade() -> None:
    conn = op.get_bind()
    stmt = sa.text(
        "UPDATE achievement_definitions "
        "SET description = :description, description_en = :description_en, "
        "updated_at = now() WHERE key = :key"
    )
    for key, description, description_en in _DESCRIPTIONS:
        conn.execute(
            stmt,
            {
                "key": key,
                "description": description,
                "description_en": description_en,
            },
        )


def downgrade() -> None:
    conn = op.get_bind()
    stmt = sa.text(
        "UPDATE achievement_definitions "
        "SET description = NULL, description_en = NULL, updated_at = now() "
        "WHERE key = :key"
    )
    for key, _description, _description_en in _DESCRIPTIONS:
        conn.execute(stmt, {"key": key})
