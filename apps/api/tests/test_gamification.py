"""Gamification schema - migration 005 (§14 DDL, §5.3 config)."""

import pytest
from sqlalchemy import text

from app.modules.gamification.scoring import (
    PointsBreakdown,
    difficulty_multiplier,
    rank_bonus_pct,
    score_first_visit,
    score_revisit,
)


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


@pytest.mark.parametrize(
    ("elevation", "expected"),
    [(0, 1.0), (500, 1.3333), (1000, 1.5), (2000, 1.6667), (4000, 1.8), (8000, 1.8889)],
)
def test_elevation_multiplier_is_bounded(elevation, expected):
    assert difficulty_multiplier(elevation, None) == pytest.approx(expected, rel=1e-3)


def test_strahler_fallback_and_missing_metadata():
    assert difficulty_multiplier(None, 2) == pytest.approx(1.08)
    assert difficulty_multiplier(None, 7) == pytest.approx(1.48)
    assert difficulty_multiplier(None, 50) == pytest.approx(1.6)
    assert difficulty_multiplier(None, None) == 1.0


@pytest.mark.parametrize("elevation", [-500, -1000])
def test_negative_elevation_clamps_to_flat_difficulty(elevation):
    assert difficulty_multiplier(elevation, None) == 1.0


@pytest.mark.parametrize(
    ("rank", "pct"), [(1, 100), (2, 90), (3, 80), (10, 10), (11, 0), (None, 0)]
)
def test_rank_bonus(rank, pct):
    assert rank_bonus_pct(rank) == pct


def test_first_visit_breakdown_sums():
    result = score_first_visit(100, 200, None, 3)
    assert isinstance(result, PointsBreakdown)
    assert result.base_value == 117
    assert result.base_awarded == 117
    assert result.discovery_bonus == 94
    assert result.total == 211
    assert result.base_awarded + result.discovery_bonus + result.revisit_awarded == result.total


def test_revisit_breakdown_sums():
    result = score_revisit(100, 1400, None, 25)
    assert result.base_value == 158
    assert result.base_awarded == 0
    assert result.revisit_awarded == 40
    assert result.total == 40


def test_capped_revisit_is_zero():
    result = score_revisit(100, 1400, None, 25, capped=True)
    assert result.total == 0
    assert result.revisit_capped is True
