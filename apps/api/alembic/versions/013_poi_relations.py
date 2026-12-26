"""Add generic POI-to-POI relations.

Revision ID: 013_poi_relations
Revises: 012_activity_local_time
Create Date: 2026-12-26
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "013_poi_relations"
down_revision: str | None = "012_activity_local_time"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "poi_relations",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("from_poi_id", sa.Integer(), nullable=False),
        sa.Column("to_poi_id", sa.Integer(), nullable=False),
        sa.Column("relation_type", sa.Text(), nullable=False),
        sa.Column(
            "metadata",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "from_poi_id <> to_poi_id", name="poi_relations_distinct_check"
        ),
        sa.ForeignKeyConstraint(["from_poi_id"], ["pois.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["to_poi_id"], ["pois.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "from_poi_id",
            "to_poi_id",
            "relation_type",
            name="uq_poi_relations_edge",
        ),
    )
    op.create_index(
        "ix_poi_relations_from_type",
        "poi_relations",
        ["from_poi_id", "relation_type"],
    )
    op.create_index("ix_poi_relations_to", "poi_relations", ["to_poi_id"])


def downgrade() -> None:
    op.drop_index("ix_poi_relations_to", table_name="poi_relations")
    op.drop_index("ix_poi_relations_from_type", table_name="poi_relations")
    op.drop_table("poi_relations")
