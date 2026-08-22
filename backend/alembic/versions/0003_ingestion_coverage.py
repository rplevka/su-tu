"""add ingestion_coverages table

Revision ID: 0003_ingestion_coverage
Revises: 0002_ingestion_runs
Create Date: 2026-08-23 00:00:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "0003_ingestion_coverage"
down_revision = "0002_ingestion_runs"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ingestion_coverages",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("ingestion_run_id", sa.String(length=36), sa.ForeignKey("ingestion_runs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("source_name", sa.String(length=50), nullable=False),
        sa.Column("query_version", sa.String(length=20), nullable=False),
        sa.Column("min_lat", sa.Float(), nullable=False),
        sa.Column("min_lon", sa.Float(), nullable=False),
        sa.Column("max_lat", sa.Float(), nullable=False),
        sa.Column("max_lon", sa.Float(), nullable=False),
        sa.Column("zoom_level", sa.Integer(), nullable=True),
        sa.Column("tile_key", sa.String(length=50), nullable=True),
        sa.Column("scanned_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_ingestion_coverages_ingestion_run_id", "ingestion_coverages", ["ingestion_run_id"], unique=False)
    op.create_index("ix_ingestion_coverages_source_name", "ingestion_coverages", ["source_name"], unique=False)
    op.create_index("ix_ingestion_coverages_query_version", "ingestion_coverages", ["query_version"], unique=False)
    op.create_index("ix_ingestion_coverages_tile_key", "ingestion_coverages", ["tile_key"], unique=False)


def downgrade() -> None:
    op.drop_index("ix_ingestion_coverages_tile_key", table_name="ingestion_coverages")
    op.drop_index("ix_ingestion_coverages_query_version", table_name="ingestion_coverages")
    op.drop_index("ix_ingestion_coverages_source_name", table_name="ingestion_coverages")
    op.drop_index("ix_ingestion_coverages_ingestion_run_id", table_name="ingestion_coverages")
    op.drop_table("ingestion_coverages")
