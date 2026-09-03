"""Add staging_pois.source_version for traceability per 6.4 14.

Revision ID: 003_staging_source_version
Revises: 002_fix_pramen_typo
Create Date: 2026-09-03

ETL dry-run writes source_id plus source_version to staging_pois so admin
review can trace OSM/DIBAVOD origin and ODbL compliance per 6.4.
pois already has source_version, staging was missing it.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "003_staging_source_version"
down_revision: str | None = "002_fix_pramen_typo"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("staging_pois", sa.Column("source_version", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("staging_pois", "source_version")
