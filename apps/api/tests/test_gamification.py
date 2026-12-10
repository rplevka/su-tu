"""Gamification schema - migration 005 (§14 DDL, §5.3 config)."""

import pytest
from sqlalchemy import text

pytestmark = pytest.mark.asyncio


async def test_gamification_tables_and_visit_columns(db_session):
    tables = {
        row[0]
        for row in await db_session.execute(
            text("select tablename from pg_tables where schemaname='public'")
        )
    }
    assert "point_events" in tables
    columns = {
        row[0]
        for row in await db_session.execute(
            text(
                "select column_name from information_schema.columns "
                "where table_name='visits'"
            )
        )
    }
    assert "poi_visit_rank" in columns
    assert "deleted_at" in columns


async def test_visit_unique_constraint_is_gone(db_session):
    constraints = {
        row[0]
        for row in await db_session.execute(
            text("select conname from pg_constraint where conrelid='visits'::regclass")
        )
    }
    assert "uq_visits_user_poi" not in constraints


async def test_category_gamification_defaults(db_session):
    row = await db_session.execute(text("select config from categories where slug='soutok'"))
    config = row.scalar_one()
    assert config["base_points"] == 100
    assert config["revisit_cooldown_days"] == 30
    assert config["revisit_points_pct"] == 25
    assert config["max_paid_revisits_per_year"] == 4
