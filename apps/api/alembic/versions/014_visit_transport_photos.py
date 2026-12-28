"""Add visit transport vote and visit photos.

Revision ID: 014_visit_transport_photos
Revises: 013_poi_relations
Create Date: 2026-12-28
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "014_visit_transport_photos"
down_revision: str | None = "013_poi_relations"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("visits", sa.Column("transport", sa.Text(), nullable=True))
    op.create_check_constraint(
        "visits_transport_check",
        "visits",
        "transport IS NULL OR transport IN ('walk','bike','car','raft')",
    )
    op.create_table(
        "visit_photos",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("visit_id", sa.Integer(), nullable=False),
        sa.Column("sort_order", sa.SmallInteger(), nullable=False),
        sa.Column("image_data", sa.LargeBinary(), nullable=False),
        sa.Column(
            "mime",
            sa.Text(),
            server_default=sa.text("'image/jpeg'"),
            nullable=False,
        ),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "sort_order >= 0 AND sort_order <= 4",
            name="visit_photos_sort_order_check",
        ),
        sa.CheckConstraint(
            "width > 0 AND height > 0",
            name="visit_photos_dimensions_check",
        ),
        sa.CheckConstraint("byte_size > 0", name="visit_photos_byte_size_check"),
        sa.CheckConstraint("mime = 'image/jpeg'", name="visit_photos_mime_check"),
        sa.ForeignKeyConstraint(["visit_id"], ["visits.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_visit_photos_visit_order",
        "visit_photos",
        ["visit_id", "sort_order"],
    )


def downgrade() -> None:
    op.drop_index("ix_visit_photos_visit_order", table_name="visit_photos")
    op.drop_table("visit_photos")
    op.drop_constraint("visits_transport_check", "visits", type_="check")
    op.drop_column("visits", "transport")
