"""add ingestion_runs table and point lineage columns

Revision ID: 0002_ingestion_runs
Revises: 0001_initial
Create Date: 2026-08-23 00:00:00.000000
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "0002_ingestion_runs"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ingestion_runs",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("source_name", sa.String(length=50), nullable=False),
        sa.Column("query_version", sa.String(length=20), nullable=False),
        sa.Column("query_params", sa.JSON(), nullable=False),
        sa.Column("total_fetched", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("imported_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("deprecated_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_ingestion_runs_source_name", "ingestion_runs", ["source_name"], unique=False)

    op.add_column("points", sa.Column("created_run_id", sa.String(length=36), sa.ForeignKey("ingestion_runs.id", ondelete="SET NULL"), nullable=True))
    op.add_column("points", sa.Column("last_seen_run_id", sa.String(length=36), sa.ForeignKey("ingestion_runs.id", ondelete="SET NULL"), nullable=True))
    op.add_column("points", sa.Column("query_version", sa.String(length=20), nullable=True))


def downgrade() -> None:
    op.drop_column("points", "query_version")
    op.drop_column("points", "last_seen_run_id")
    op.drop_column("points", "created_run_id")
    op.drop_index("ix_ingestion_runs_source_name", table_name="ingestion_runs")
    op.drop_table("ingestion_runs")
