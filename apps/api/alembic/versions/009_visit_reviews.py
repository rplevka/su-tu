"""Add visit ratings and comments for the per-POI visit book.

Revision ID: 009_visit_reviews
Revises: 008_search_unaccent
Create Date: 2026-12-18
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "009_visit_reviews"
down_revision: str | None = "008_search_unaccent"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("visits", sa.Column("rating", sa.SmallInteger(), nullable=True))
    op.add_column("visits", sa.Column("comment", sa.Text(), nullable=True))
    op.add_column(
        "visits", sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.create_check_constraint(
        "visits_rating_check",
        "visits",
        "rating IS NULL OR (rating >= 1 AND rating <= 5)",
    )
    op.create_check_constraint(
        "visits_comment_check",
        "visits",
        "comment IS NULL OR char_length(comment) <= 500",
    )
    op.create_index(
        "ix_visits_poi_id_visited_at",
        "visits",
        ["poi_id", sa.text("visited_at DESC")],
    )


def downgrade() -> None:
    op.drop_index("ix_visits_poi_id_visited_at", table_name="visits")
    op.drop_constraint("visits_comment_check", "visits", type_="check")
    op.drop_constraint("visits_rating_check", "visits", type_="check")
    op.drop_column("visits", "reviewed_at")
    op.drop_column("visits", "comment")
    op.drop_column("visits", "rating")
