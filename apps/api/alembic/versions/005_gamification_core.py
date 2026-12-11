# ruff: noqa: E501
"""Gamification core - points ledger, visit rank, soft delete, category defaults.

Revision ID: 005_gamification_core
Revises: 004_fix_soutok_coord
Create Date: 2026-12-10

§14 DDL: drop `uq_visits_user_poi`, add `poi_visit_rank` and `deleted_at`, add the
revisit lookup index, create the append-only `point_events` ledger, and merge the
gamification defaults into existing category configs. Existing visits are ranked
by first visit, but no points are awarded retroactively.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "005_gamification_core"
down_revision: str | None = "004_fix_soutok_coord"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Revisits become normal visit rows; client_uuid keeps idempotency (§14).
    op.drop_constraint("uq_visits_user_poi", "visits", type_="unique")

    op.add_column("visits", sa.Column("poi_visit_rank", sa.Integer(), nullable=True))
    op.add_column(
        "visits", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True)
    )

    # Backfill first-visit ranks. One row per user and POI gets a rank; repeat visits stay null.
    op.execute(
        sa.text(
            """
            WITH firsts AS (
              SELECT id, row_number() OVER (PARTITION BY poi_id ORDER BY visited_at, id) AS rn
              FROM (
                SELECT DISTINCT ON (poi_id, user_id) id, poi_id, visited_at
                FROM visits
                ORDER BY poi_id, user_id, visited_at, id
              ) AS per_user
            )
            UPDATE visits AS v SET poi_visit_rank = f.rn FROM firsts AS f WHERE v.id = f.id;
            """
        )
    )

    op.execute(
        sa.text(
            "CREATE INDEX ix_visits_user_poi_visited "
            "ON visits (user_id, poi_id, visited_at DESC)"
        )
    )

    op.create_table(
        "point_events",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("poi_id", sa.Integer(), nullable=True),
        sa.Column("visit_id", sa.Integer(), nullable=True),
        sa.Column("reverses_event_id", sa.Integer(), nullable=True),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("points", sa.Integer(), nullable=False),
        sa.Column(
            "metadata", JSONB(), nullable=False, server_default=sa.text("'{}'::jsonb")
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint(
            "kind IN ('visit','discovery_bonus','revisit','reversal','achievement','adjustment')",
            name="point_events_kind_check",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["poi_id"], ["pois.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["visit_id"], ["visits.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(
            ["reverses_event_id"], ["point_events.id"], ondelete="SET NULL"
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute(
        sa.text(
            "CREATE INDEX ix_point_events_user_created "
            "ON point_events (user_id, created_at DESC)"
        )
    )
    op.execute(
        sa.text(
            "CREATE INDEX ix_point_events_poi_created "
            "ON point_events (poi_id, created_at DESC)"
        )
    )
    op.execute(
        sa.text(
            "CREATE UNIQUE INDEX uq_point_events_visit_kind "
            "ON point_events (visit_id, kind) "
            "WHERE visit_id IS NOT NULL AND reverses_event_id IS NULL"
        )
    )
    op.execute(
        sa.text(
            "CREATE UNIQUE INDEX uq_point_events_reverses_event_id "
            "ON point_events (reverses_event_id) WHERE reverses_event_id IS NOT NULL"
        )
    )

    # Merge defaults into existing category configs. The gamification keys are new,
    # so `||` only adds them and leaves the rest of the config untouched.
    op.execute(
        sa.text(
            """
            UPDATE categories
            SET config = config || '{
              "base_points": 100,
              "revisit_cooldown_days": 30,
              "revisit_points_pct": 25,
              "max_paid_revisits_per_year": 4
            }'::jsonb
            WHERE slug IN ('soutok', 'pramen')
            """
        )
    )


def downgrade() -> None:
    op.execute(
        sa.text(
            "UPDATE categories SET config = config - 'base_points' "
            "- 'revisit_cooldown_days' - 'revisit_points_pct' "
            "- 'max_paid_revisits_per_year' "
            "WHERE slug IN ('soutok', 'pramen')"
        )
    )

    op.drop_table("point_events")

    op.drop_index("ix_visits_user_poi_visited", table_name="visits")
    op.drop_column("visits", "deleted_at")
    op.drop_column("visits", "poi_visit_rank")

    # Downgrade fails if revisits were created after 005; that is intentional because
    # the unique constraint cannot represent repeated visits.
    op.create_unique_constraint(
        "uq_visits_user_poi", "visits", ["user_id", "poi_id"]
    )
