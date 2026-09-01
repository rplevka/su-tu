# ruff: noqa: E501
"""Fix Prameň Labe typo to Pramen Labe (alt_names).

Revision ID: 002_fix_pramen_typo
Revises: 001_initial_schema
Create Date: 2026-09-01

Fixes alt_names typo §14 seed — Prameň (Slovak) -> Pramen (Czech).
Also corrects existing DB if already seeded with typo via 001.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "002_fix_pramen_typo"
down_revision: str | None = "001_initial_schema"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Update pois alt_names typo for pramen-labe
    # Idempotent — only affects rows with old value
    op.execute(
        sa.text(
            """
            UPDATE pois
            SET alt_names = ARRAY['Pramen Labe']
            WHERE slug = 'pramen-labe'
              AND alt_names = ARRAY['Prameň Labe']
            """
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE pois
            SET alt_names = ARRAY['Prameň Labe']
            WHERE slug = 'pramen-labe'
              AND alt_names = ARRAY['Pramen Labe']
            """
        )
    )
