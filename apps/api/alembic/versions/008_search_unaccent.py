"""Enable the unaccent extension for diacritic-insensitive POI search.

Revision ID: 008_search_unaccent
Revises: 007_invitations
Create Date: 2026-12-12

§13.3 Filtering & Pagination: `search` matches names and alt names without
regard to Czech diacritics. `unaccent` is not indexed here; a sequential scan
on the small CZ dataset is acceptable.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "008_search_unaccent"
down_revision: str | None = "007_invitations"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS unaccent")


def downgrade() -> None:
    pass
