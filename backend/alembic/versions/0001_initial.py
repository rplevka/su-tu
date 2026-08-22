"""initial schema

Revision ID: 0001_initial
Revises:
Create Date: 2026-08-22 00:00:00.000000
"""
from __future__ import annotations

import uuid

from alembic import op
import sqlalchemy as sa


revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "categories",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("name", sa.String(length=100), nullable=False, unique=True),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("slug", sa.String(length=100), nullable=False, unique=True),
    )
    op.create_index("ix_categories_slug", "categories", ["slug"], unique=True)

    op.create_table(
        "users",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("username", sa.String(length=50), nullable=False, unique=True),
        sa.Column("email", sa.String(length=255), nullable=False, unique=True),
        sa.Column("hashed_password", sa.String(length=255), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("is_superuser", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_users_username", "users", ["username"], unique=True)
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    op.create_table(
        "points",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("latitude", sa.Float(), nullable=False),
        sa.Column("longitude", sa.Float(), nullable=False),
        sa.Column("source", sa.String(length=20), nullable=False),
        sa.Column("osm_id", sa.BigInteger(), nullable=True),
        sa.Column("category_id", sa.String(length=36), sa.ForeignKey("categories.id", ondelete="RESTRICT"), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("created_by", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.create_index("ix_points_latitude", "points", ["latitude"], unique=False)
    op.create_index("ix_points_longitude", "points", ["longitude"], unique=False)
    op.create_index("ix_points_osm_id", "points", ["osm_id"], unique=False)

    op.create_table(
        "visits",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("point_id", sa.String(length=36), sa.ForeignKey("points.id", ondelete="CASCADE"), nullable=False),
        sa.Column("visited_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("accessibility_rating", sa.Integer(), nullable=True),
        sa.Column("popularity_rating", sa.Integer(), nullable=True),
        sa.Column("transport_mode", sa.String(length=20), nullable=True),
        sa.Column("weather", sa.String(length=100), nullable=True),
        sa.Column("distance_from_point", sa.Float(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("accessibility_rating >= 1 AND accessibility_rating <= 5", name="ck_visits_accessibility_rating"),
        sa.CheckConstraint("popularity_rating >= 1 AND popularity_rating <= 5", name="ck_visits_popularity_rating"),
    )

    op.create_table(
        "photos",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("visit_id", sa.String(length=36), sa.ForeignKey("visits.id", ondelete="CASCADE"), nullable=False),
        sa.Column("filename", sa.String(length=255), nullable=False),
        sa.Column("original_filename", sa.String(length=255), nullable=False),
        sa.Column("file_path", sa.String(length=500), nullable=False),
        sa.Column("file_size", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )

    category_table = sa.table(
        "categories",
        sa.column("id", sa.String(length=36)),
        sa.column("name", sa.String(length=100)),
        sa.column("description", sa.Text()),
        sa.column("slug", sa.String(length=100)),
    )
    op.bulk_insert(
        category_table,
        [
            {
                "id": str(uuid.uuid4()),
                "name": "Streams",
                "description": "Flowing waterway points such as stream landmarks.",
                "slug": "stream",
            },
            {
                "id": str(uuid.uuid4()),
                "name": "River Confluences",
                "description": "Points where two or more waterways meet.",
                "slug": "confluence",
            },
        ],
    )


def downgrade() -> None:
    op.drop_table("photos")
    op.drop_table("visits")
    op.drop_index("ix_points_osm_id", table_name="points")
    op.drop_index("ix_points_longitude", table_name="points")
    op.drop_index("ix_points_latitude", table_name="points")
    op.drop_table("points")
    op.drop_index("ix_users_email", table_name="users")
    op.drop_index("ix_users_username", table_name="users")
    op.drop_table("users")
    op.drop_index("ix_categories_slug", table_name="categories")
    op.drop_table("categories")
