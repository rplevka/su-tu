# ruff: noqa: E501
"""Fix soutok-vltava-berounka coordinate to real confluence at Lahovice.

Revision ID: 004_fix_soutok_coord
Revises: 003_staging_source_version
Create Date: 2026-09-04

Seed 001 placed Soutok Vltavy a Berounky at 14.3571,49.9942 (forest near
Lochkov/Radotin, ~3.2km WNW of the real mouth). Correct to 14.40139,49.99528
per Wikipedia Berounka mouth 49d59'43"N 14d24'5"E at Lahovice (§14).
Idempotent - only touches rows still on the old value.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "004_fix_soutok_coord"
down_revision: str | None = "003_staging_source_version"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE pois
            SET geom = ST_GeogFromText('SRID=4326;POINT(14.40139 49.99528)')
            WHERE slug = 'soutok-vltava-berounka'
            """
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            """
            UPDATE pois
            SET geom = ST_GeogFromText('SRID=4326;POINT(14.3571 49.9942)')
            WHERE slug = 'soutok-vltava-berounka'
            """
        )
    )
