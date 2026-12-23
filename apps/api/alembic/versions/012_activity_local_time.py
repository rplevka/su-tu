"""Use local POI country time in time-bound achievement descriptions.

Revision ID: 012_activity_local_time
Revises: 011_achievement_descriptions
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "012_activity_local_time"
down_revision: str | None = "011_achievement_descriptions"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE achievement_definitions "
            "SET description = :description, description_en = :description_en, "
            "updated_at = now() WHERE key = 'fun_early_bird'"
        ),
        {
            "description": "Navštivte místo před 9:00 místního času.",
            "description_en": "Visit a place before 09:00 local time.",
        },
    )


def downgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE achievement_definitions "
            "SET description = :description, description_en = :description_en, "
            "updated_at = now() WHERE key = 'fun_early_bird'"
        ),
        {
            "description": "Navštivte místo před 9:00 pražského času.",
            "description_en": "Visit a place before 09:00 Prague time.",
        },
    )
