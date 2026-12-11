"""Gamification schema and visit awards - migration 005 (§14 DDL, §5.3 config)."""

import asyncio
import json
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from geoalchemy2.elements import WKTElement
from sqlalchemy import text

from app.modules.gamification.scoring import (
    DEFAULT_BASE_POINTS,
    PointsBreakdown,
    config_int,
    difficulty_multiplier,
    first_visit_value,
    poi_effort,
    rank_bonus_pct,
    score_first_visit,
    score_revisit,
)
from app.modules.pois.models import Poi


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


def _visit_payload(poi_id: int) -> dict:
    return {
        "poi_id": poi_id,
        "lat": 50.0,
        "lon": 14.4,
        "accuracy": 5,
        "timestamp": _now_iso(),
        "client_uuid": str(uuid.uuid4()),
    }


async def _register_and_login(client, prefix="gam"):
    email = f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"
    r = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "password123",
            "display_name": "Gamification Tester",
        },
    )
    assert r.status_code == 201, r.text
    r = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "password123"},
    )
    assert r.status_code == 200, r.text
    return (r.json().get("access_token") or r.json().get("access")), email


_CREATED_POI_IDS: list[int] = []


async def _make_poi(
    db_session,
    suffix: str,
    *,
    lon=14.4,
    lat=50.0,
    status="published",
    category_id: int = 1,
) -> int:
    poi = Poi(
        category_id=category_id,
        slug=f"test-gamification-{suffix}",
        name=f"Test gamification POI {suffix}",
        geom=WKTElement(f"POINT({lon} {lat})", srid=4326),
        source="manual",
        source_id=f"test:gamification:{suffix}",
        confidence="high",
        status=status,
        metadata_={"elevation_m": 200, "strahler_order": 3},
    )
    db_session.add(poi)
    await db_session.commit()
    await db_session.refresh(poi)
    _CREATED_POI_IDS.append(poi.id)
    return poi.id


@pytest.fixture(autouse=True)
async def _cleanup_gamification_pois(db_session):
    """Remove POIs made by these tests so seed-count assertions stay stable."""
    _CREATED_POI_IDS.clear()
    yield
    ids = list(_CREATED_POI_IDS)
    _CREATED_POI_IDS.clear()
    for poi_id in ids:
        await db_session.execute(
            text("delete from visits where poi_id=:p"), {"p": poi_id}
        )
        await db_session.execute(text("delete from pois where id=:p"), {"p": poi_id})
    if ids:
        await db_session.commit()


def _auth(access: str) -> dict:
    return {"Authorization": f"Bearer {access}"}


async def _user_id(db_session, email: str) -> int:
    result = await db_session.execute(
        text("select id from users where email=:email"), {"email": email}
    )
    return int(result.scalar_one())


async def _patch_category_config(db_session, category_id: int, patch: dict) -> dict:
    result = await db_session.execute(
        text("select config from categories where id=:i"), {"i": category_id}
    )
    original = dict(result.scalar_one())
    merged = {**original, **patch}
    await db_session.execute(
        text("update categories set config=CAST(:c AS jsonb) where id=:i"),
        {"c": json.dumps(merged), "i": category_id},
    )
    await db_session.commit()
    return original


async def _restore_category_config(db_session, category_id: int, original: dict) -> None:
    await db_session.execute(
        text("update categories set config=CAST(:c AS jsonb) where id=:i"),
        {"c": json.dumps(original), "i": category_id},
    )
    await db_session.commit()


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


def test_config_int_falls_back_on_malformed_values():
    assert config_int(None, "base_points", 100) == 100
    assert config_int({"base_points": 150}, "base_points", 100) == 150
    assert config_int({"base_points": "175"}, "base_points", 100) == 175
    assert config_int({"base_points": "nope"}, "base_points", 100) == 100
    assert config_int({"base_points": float("inf")}, "base_points", 100) == 100


def test_poi_effort_tolerates_malformed_metadata():
    assert poi_effort({"elevation_m": 200, "strahler_order": 3}) == (200.0, 3)
    assert poi_effort({"elevation_m": "800", "strahler_order": "4"}) == (800.0, 4)
    assert poi_effort({"elevation_m": "high", "strahler_order": "deep"}) == (None, None)
    assert poi_effort(
        {"elevation_m": float("nan"), "strahler_order": float("inf")}
    ) == (None, None)
    assert poi_effort({"strahler_order": 2}) == (None, 2)
    assert poi_effort(None) == (None, None)


def test_first_visit_value_matches_award_and_falls_back():
    breakdown = score_first_visit(DEFAULT_BASE_POINTS, 200, None, 1)
    assert (
        first_visit_value(DEFAULT_BASE_POINTS, {"elevation_m": 200})
        == breakdown.base_value
    )
    assert first_visit_value(DEFAULT_BASE_POINTS, {}) == DEFAULT_BASE_POINTS
    assert (
        first_visit_value(DEFAULT_BASE_POINTS, {"elevation_m": "bad"})
        == DEFAULT_BASE_POINTS
    )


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


@pytest.mark.parametrize("base_points", [-100, -1])
def test_negative_base_points_clamp_to_zero(base_points):
    first = score_first_visit(base_points, 200, None, 1)
    assert first.base_points == 0
    assert first.base_value == 0
    assert first.base_awarded == 0
    assert first.discovery_bonus == 0
    assert first.total == 0
    revisit = score_revisit(base_points, 200, None, 25)
    assert revisit.base_points == 0
    assert revisit.base_value == 0
    assert revisit.revisit_awarded == 0
    assert revisit.total == 0
    assert first_visit_value(base_points, {"elevation_m": 200}) == 0


@pytest.mark.parametrize("revisit_pct", [-25, 101, 500])
def test_revisit_pct_clamps_to_valid_range(revisit_pct):
    result = score_revisit(100, 0, None, revisit_pct)
    assert result.revisit_awarded >= 0
    assert result.revisit_awarded <= result.base_value
    if revisit_pct < 0:
        assert result.revisit_awarded == 0
    else:
        assert result.revisit_awarded == result.base_value


# ---------------------------------------------------------------------------
# Visit flow - first visit, ranks, cooldown, cap, undo
# ---------------------------------------------------------------------------
async def test_first_visit_awards_full_bonus(client, db_session):
    access, _ = await _register_and_login(client)
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    r = await client.post(
        "/api/v1/visits",
        headers=_auth(access),
        json={
            "poi_id": poi_id,
            "lat": 50.0,
            "lon": 14.4,
            "accuracy": 5,
            "timestamp": _now_iso(),
            "client_uuid": str(uuid.uuid4()),
        },
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["visit_rank"] == 1
    assert body["points_breakdown"]["discovery_bonus"] > 0
    assert (
        body["points_breakdown"]["base_awarded"]
        + body["points_breakdown"]["discovery_bonus"]
        + body["points_breakdown"]["revisit_awarded"]
        == body["points_awarded"]
    )
    assert body["revisit_capped"] is False
    assert body["total_points"] == body["points_awarded"]
    assert body["next_revisit_at"] is not None


async def test_second_visit_before_cooldown_returns_409(client, db_session):
    access, _ = await _register_and_login(client)
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    headers = _auth(access)
    first = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
    assert first.status_code == 200, first.text
    second = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
    assert second.status_code == 409
    assert second.json()["code"] == "REVISIT_COOLDOWN"
    assert second.json()["next_revisit_at"] == first.json()["next_revisit_at"]


async def test_second_visitor_gets_next_rank(client, db_session):
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    access_a, _ = await _register_and_login(client, prefix="rank_a")
    access_b, _ = await _register_and_login(client, prefix="rank_b")
    first = await client.post(
        "/api/v1/visits", headers=_auth(access_a), json=_visit_payload(poi_id)
    )
    second = await client.post(
        "/api/v1/visits", headers=_auth(access_b), json=_visit_payload(poi_id)
    )
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert first.json()["visit_rank"] == 1
    assert second.json()["visit_rank"] == 2
    assert (
        second.json()["points_breakdown"]["discovery_bonus"]
        < first.json()["points_breakdown"]["discovery_bonus"]
    )


async def test_revisit_after_cooldown_awards_partial_points(client, db_session):
    original = await _patch_category_config(db_session, 1, {"revisit_cooldown_days": 0})
    try:
        access, _ = await _register_and_login(client, prefix="revisit")
        poi_id = await _make_poi(db_session, uuid.uuid4().hex)
        headers = _auth(access)
        first = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
        assert first.status_code == 200, first.text
        second = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
        assert second.status_code == 200, second.text
        body = second.json()
        assert body["visit_rank"] is None
        assert body["points_breakdown"]["base_awarded"] == 0
        assert body["points_breakdown"]["discovery_bonus"] == 0
        assert body["points_breakdown"]["revisit_awarded"] > 0
        assert body["points_awarded"] == body["points_breakdown"]["revisit_awarded"]
    finally:
        await _restore_category_config(db_session, 1, original)


async def test_fifth_paid_revisit_is_capped(client, db_session):
    original = await _patch_category_config(db_session, 1, {"revisit_cooldown_days": 0})
    try:
        access, _ = await _register_and_login(client, prefix="cap")
        poi_id = await _make_poi(db_session, uuid.uuid4().hex)
        headers = _auth(access)
        first = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
        assert first.status_code == 200, first.text
        for _ in range(4):
            paid = await client.post(
                "/api/v1/visits", headers=headers, json=_visit_payload(poi_id)
            )
            assert paid.status_code == 200, paid.text
            assert paid.json()["revisit_capped"] is False
            assert paid.json()["points_awarded"] > 0
        capped = await client.post(
            "/api/v1/visits", headers=headers, json=_visit_payload(poi_id)
        )
        assert capped.status_code == 200, capped.text
        assert capped.json()["revisit_capped"] is True
        assert capped.json()["points_awarded"] == 0
    finally:
        await _restore_category_config(db_session, 1, original)


async def test_client_uuid_retry_returns_same_points_without_duplicate_events(client, db_session):
    access, _ = await _register_and_login(client, prefix="uuid")
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    headers = _auth(access)
    payload = _visit_payload(poi_id)
    first = await client.post("/api/v1/visits", headers=headers, json=payload)
    assert first.status_code == 200, first.text
    visit_id = first.json()["id"]
    event_count = (
        await db_session.execute(
            text("select count(*) from point_events where visit_id=:v"), {"v": visit_id}
        )
    ).scalar_one()
    assert event_count >= 1
    retry = await client.post("/api/v1/visits", headers=headers, json=payload)
    assert retry.status_code == 200, retry.text
    assert retry.json()["id"] == visit_id
    assert retry.json()["was_already_collected"] is True
    assert retry.json()["points_awarded"] == first.json()["points_awarded"]
    assert retry.json()["points_breakdown"] == first.json()["points_breakdown"]
    retry_count = (
        await db_session.execute(
            text("select count(*) from point_events where visit_id=:v"), {"v": visit_id}
        )
    ).scalar_one()
    assert retry_count == event_count


async def test_undo_reverses_points_and_keeps_rank(client, db_session):
    access, email = await _register_and_login(client, prefix="undo")
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    headers = _auth(access)
    payload = _visit_payload(poi_id)
    created = await client.post("/api/v1/visits", headers=headers, json=payload)
    assert created.status_code == 200, created.text
    visit_id = created.json()["id"]
    deleted = await client.delete(f"/api/v1/visits/{visit_id}", headers=headers)
    assert deleted.status_code == 200, deleted.text
    total = (
        await db_session.execute(
            text(
                "select coalesce(sum(points),0) from point_events "
                "where user_id = (select id from users where email=:email)"
            ),
            {"email": email},
        )
    ).scalar_one()
    assert total == 0
    # The row is soft-deleted and the first-visit rank is kept.
    row = (
        await db_session.execute(
            text("select deleted_at, poi_visit_rank from visits where id=:i"), {"i": visit_id}
        )
    ).one()
    assert row[0] is not None
    assert row[1] == 1
    again = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
    assert again.status_code == 409
    assert again.json()["code"] == "REVISIT_COOLDOWN"
    # Replaying the undone visit by client_uuid reports it as undone.
    replay = await client.post(
        "/api/v1/visits",
        headers=headers,
        json={
            "poi_id": poi_id,
            "lat": 50.0,
            "lon": 14.4,
            "accuracy": 5,
            "timestamp": _now_iso(),
            "client_uuid": payload["client_uuid"],
        },
    )
    assert replay.status_code == 410
    assert replay.json()["code"] == "VISIT_UNDONE"


async def test_hidden_and_pending_pois_reject_visit(client, db_session):
    access, _ = await _register_and_login(client, prefix="status")
    headers = _auth(access)
    for status in ("hidden", "pending"):
        poi_id = await _make_poi(db_session, uuid.uuid4().hex, status=status)
        r = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
        assert r.status_code == 404, (status, r.text)
        assert r.json()["code"] == "NOT_FOUND"


async def test_concurrent_first_visits_get_distinct_ranks(client, db_session):
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    access_a, _ = await _register_and_login(client, prefix="conc_a")
    access_b, _ = await _register_and_login(client, prefix="conc_b")
    first, second = await asyncio.gather(
        client.post("/api/v1/visits", headers=_auth(access_a), json=_visit_payload(poi_id)),
        client.post("/api/v1/visits", headers=_auth(access_b), json=_visit_payload(poi_id)),
    )
    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    ranks = sorted([first.json()["visit_rank"], second.json()["visit_rank"]])
    assert ranks == [1, 2]


async def test_concurrent_same_user_visits_cannot_both_pass_cooldown(client, db_session):
    access, email = await _register_and_login(client, prefix="conc_same")
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    headers = _auth(access)
    first, second = await asyncio.gather(
        client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id)),
        client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id)),
    )
    statuses = sorted([first.status_code, second.status_code])
    assert statuses == [200, 409]
    user_id = await _user_id(db_session, email)
    count = (
        await db_session.execute(
            text("select count(*) from visits where user_id=:u and poi_id=:p"),
            {"u": user_id, "p": poi_id},
        )
    ).scalar_one()
    assert count == 1


async def test_soft_deleted_first_visit_leaves_rank_gap(client, db_session):
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    access_a, _ = await _register_and_login(client, prefix="gap_a")
    access_b, _ = await _register_and_login(client, prefix="gap_b")
    first = await client.post(
        "/api/v1/visits", headers=_auth(access_a), json=_visit_payload(poi_id)
    )
    assert first.status_code == 200, first.text
    assert first.json()["visit_rank"] == 1
    deleted = await client.delete(
        f"/api/v1/visits/{first.json()['id']}", headers=_auth(access_a)
    )
    assert deleted.status_code == 200, deleted.text
    second = await client.post(
        "/api/v1/visits", headers=_auth(access_b), json=_visit_payload(poi_id)
    )
    assert second.status_code == 200, second.text
    # The undone rank 1 is not reused: the next first visit gets rank 2.
    assert second.json()["visit_rank"] == 2


async def test_rank_eleven_awards_base_only(client, db_session):
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    for index in range(10):
        access, _ = await _register_and_login(client, prefix=f"rank11_{index}")
        r = await client.post(
            "/api/v1/visits", headers=_auth(access), json=_visit_payload(poi_id)
        )
        assert r.status_code == 200, r.text
        assert r.json()["visit_rank"] == index + 1
    access, _ = await _register_and_login(client, prefix="rank11_target")
    r = await client.post("/api/v1/visits", headers=_auth(access), json=_visit_payload(poi_id))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["visit_rank"] == 11
    assert body["points_breakdown"]["discovery_bonus"] == 0
    assert body["points_breakdown"]["base_awarded"] > 0
    assert body["points_awarded"] == body["points_breakdown"]["base_awarded"]
    bonus_rows = (
        await db_session.execute(
            text(
                "select count(*) from point_events "
                "where visit_id=:v and kind='discovery_bonus'"
            ),
            {"v": body["id"]},
        )
    ).scalar_one()
    assert bonus_rows == 0


async def test_capped_revisit_does_not_consume_next_paid_slot(client, db_session):
    original = await _patch_category_config(db_session, 1, {"revisit_cooldown_days": 0})
    try:
        access, _ = await _register_and_login(client, prefix="cap_slot")
        poi_id = await _make_poi(db_session, uuid.uuid4().hex)
        headers = _auth(access)
        first = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
        assert first.status_code == 200, first.text
        for _ in range(4):
            paid = await client.post(
                "/api/v1/visits", headers=headers, json=_visit_payload(poi_id)
            )
            assert paid.status_code == 200, paid.text
            assert paid.json()["revisit_capped"] is False
            assert paid.json()["points_awarded"] > 0
        capped = await client.post(
            "/api/v1/visits", headers=headers, json=_visit_payload(poi_id)
        )
        assert capped.status_code == 200, capped.text
        assert capped.json()["revisit_capped"] is True
        assert capped.json()["points_awarded"] == 0
        # Raise the cap. The zero-point capped row must not count as a paid slot,
        # so the next visit is paid again (4 paid, cap 5).
        await _patch_category_config(db_session, 1, {"max_paid_revisits_per_year": 5})
        paid_again = await client.post(
            "/api/v1/visits", headers=headers, json=_visit_payload(poi_id)
        )
        assert paid_again.status_code == 200, paid_again.text
        assert paid_again.json()["revisit_capped"] is False
        assert paid_again.json()["points_awarded"] > 0
    finally:
        await _restore_category_config(db_session, 1, original)


async def test_revisit_does_not_consume_top_ten_slot(client, db_session):
    original = await _patch_category_config(db_session, 1, {"revisit_cooldown_days": 0})
    try:
        poi_id = await _make_poi(db_session, uuid.uuid4().hex)
        access_a, _ = await _register_and_login(client, prefix="slot_a")
        access_b, _ = await _register_and_login(client, prefix="slot_b")
        first = await client.post(
            "/api/v1/visits", headers=_auth(access_a), json=_visit_payload(poi_id)
        )
        assert first.status_code == 200, first.text
        assert first.json()["visit_rank"] == 1
        revisit = await client.post(
            "/api/v1/visits", headers=_auth(access_a), json=_visit_payload(poi_id)
        )
        assert revisit.status_code == 200, revisit.text
        assert revisit.json()["visit_rank"] is None
        second = await client.post(
            "/api/v1/visits", headers=_auth(access_b), json=_visit_payload(poi_id)
        )
        assert second.status_code == 200, second.text
        # The revisit used no rank, so the next first find is rank 2, not 3.
        assert second.json()["visit_rank"] == 2
    finally:
        await _restore_category_config(db_session, 1, original)


# ---------------------------------------------------------------------------
# Leaderboard, points history, and POI point values
# ---------------------------------------------------------------------------
async def _insert_point_event(
    db_session,
    user_id: int,
    points: int,
    *,
    created_at: datetime | None = None,
    kind: str = "visit",
    poi_id: int | None = None,
) -> int:
    result = await db_session.execute(
        text(
            "insert into point_events (user_id, poi_id, kind, points, metadata, created_at) "
            "values (:u, :poi, :k, :p, '{}'::jsonb, coalesce(:c, now())) returning id"
        ),
        {"u": user_id, "poi": poi_id, "k": kind, "p": points, "c": created_at},
    )
    event_id = int(result.scalar_one())
    await db_session.commit()
    return event_id


async def test_leaderboard_orders_by_points(client, db_session):
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    access_a, email_a = await _register_and_login(client, prefix="board_a")
    access_b, email_b = await _register_and_login(client, prefix="board_b")
    user_a = await _user_id(db_session, email_a)
    user_b = await _user_id(db_session, email_b)
    first = await client.post(
        "/api/v1/visits", headers=_auth(access_a), json=_visit_payload(poi_id)
    )
    assert first.status_code == 200, first.text
    second = await client.post(
        "/api/v1/visits", headers=_auth(access_b), json=_visit_payload(poi_id)
    )
    assert second.status_code == 200, second.text

    # Compare the two known users through /me, so the assertion does not depend
    # on point rows left in the shared test DB by earlier runs.
    me_a = await client.get("/api/v1/leaderboard/me", headers=_auth(access_a))
    assert me_a.status_code == 200, me_a.text
    me_b = await client.get("/api/v1/leaderboard/me", headers=_auth(access_b))
    assert me_b.status_code == 200, me_b.text
    assert me_a.json()["points"] > me_b.json()["points"]
    assert me_a.json()["rank"] < me_b.json()["rank"]
    assert me_a.json()["poi_count"] >= 1
    assert me_a.json()["first_finds"] >= 1

    # Public page shape stays valid and is ordered by rank, points descending.
    r = await client.get("/api/v1/leaderboard", params={"limit": 100})
    assert r.status_code == 200, r.text
    body = r.json()
    items = body["items"]
    assert len(items) >= 2
    assert body["total"] >= 2
    assert [row["rank"] for row in items] == list(range(1, len(items) + 1))
    for higher, lower in zip(items, items[1:], strict=False):
        assert higher["points"] >= lower["points"]
    assert "first_finds" in items[0]
    assert "poi_count" in items[0]

    # A rank can be paged to directly, independent of how many users exist.
    page_a = await client.get(
        "/api/v1/leaderboard",
        params={"limit": 1, "offset": me_a.json()["rank"] - 1},
    )
    assert page_a.status_code == 200, page_a.text
    assert page_a.json()["items"][0]["user_id"] == user_a
    assert page_a.json()["items"][0]["points"] == me_a.json()["points"]

    page_b = await client.get(
        "/api/v1/leaderboard",
        params={"limit": 1, "offset": me_b.json()["rank"] - 1},
    )
    assert page_b.status_code == 200, page_b.text
    assert page_b.json()["items"][0]["user_id"] == user_b
    assert page_b.json()["items"][0]["points"] == me_b.json()["points"]


async def test_leaderboard_ties_break_by_user_id(client, db_session):
    access_a, email_a = await _register_and_login(client, prefix="tie_a")
    access_b, email_b = await _register_and_login(client, prefix="tie_b")
    user_a = await _user_id(db_session, email_a)
    user_b = await _user_id(db_session, email_b)
    low, high = sorted((user_a, user_b))
    access_by_id = {user_a: access_a, user_b: access_b}
    access_low = access_by_id[low]
    access_high = access_by_id[high]
    tie_a = await _insert_point_event(db_session, low, 7, kind="adjustment")
    tie_b = await _insert_point_event(db_session, high, 7, kind="adjustment")
    try:
        me_low = await client.get(
            "/api/v1/leaderboard/me", headers=_auth(access_low)
        )
        assert me_low.status_code == 200, me_low.text
        me_high = await client.get(
            "/api/v1/leaderboard/me", headers=_auth(access_high)
        )
        assert me_high.status_code == 200, me_high.text
        # Equal points and rank counts higher ranks plus lower ids, so the
        # lower id must come first without depending on other users.
        assert me_low.json()["points"] == me_high.json()["points"]
        assert me_low.json()["rank"] < me_high.json()["rank"]
    finally:
        for event_id in (tie_a, tie_b):
            await db_session.execute(
                text("delete from point_events where id=:i"), {"i": event_id}
            )
        await db_session.commit()


async def test_leaderboard_category_filter(client, db_session):
    category_rows = (
        await db_session.execute(
            text("select id, slug from categories order by id limit 2")
        )
    ).all()
    if len(category_rows) < 2:
        pytest.skip("need two categories")
    cat_a_id, cat_a_slug = category_rows[0]
    cat_b_id, cat_b_slug = category_rows[1]

    access, email = await _register_and_login(client, prefix="board_category")
    user_id = await _user_id(db_session, email)
    poi_a = await _make_poi(db_session, uuid.uuid4().hex, category_id=cat_a_id)
    poi_b = await _make_poi(db_session, uuid.uuid4().hex, category_id=cat_b_id)
    visit_a = await client.post(
        "/api/v1/visits", headers=_auth(access), json=_visit_payload(poi_a)
    )
    assert visit_a.status_code == 200, visit_a.text
    visit_b = await client.post(
        "/api/v1/visits", headers=_auth(access), json=_visit_payload(poi_b)
    )
    assert visit_b.status_code == 200, visit_b.text

    me_a = await client.get(
        "/api/v1/leaderboard/me",
        headers=_auth(access),
        params={"category": cat_a_slug},
    )
    assert me_a.status_code == 200, me_a.text
    assert me_a.json()["points"] == visit_a.json()["points_awarded"]
    assert me_a.json()["poi_count"] == 1
    assert me_a.json()["first_finds"] == 1

    only_a = await client.get(
        "/api/v1/leaderboard",
        params={
            "category": cat_a_slug,
            "limit": 1,
            "offset": me_a.json()["rank"] - 1,
        },
    )
    assert only_a.status_code == 200, only_a.text
    assert only_a.json()["items"][0]["user_id"] == user_id
    assert only_a.json()["items"][0]["poi_count"] >= 1

    me_b = await client.get(
        "/api/v1/leaderboard/me",
        headers=_auth(access),
        params={"category": cat_b_slug},
    )
    assert me_b.status_code == 200, me_b.text
    assert me_b.json()["points"] == visit_b.json()["points_awarded"]

    only_b = await client.get(
        "/api/v1/leaderboard",
        params={
            "category": cat_b_slug,
            "limit": 1,
            "offset": me_b.json()["rank"] - 1,
        },
    )
    assert only_b.status_code == 200, only_b.text
    assert only_b.json()["items"][0]["user_id"] == user_id
    assert only_b.json()["items"][0]["poi_count"] == 1

    unknown = await client.get(
        "/api/v1/leaderboard", params={"category": "no-such-category"}
    )
    assert unknown.status_code == 200, unknown.text
    assert unknown.json()["items"] == []
    assert unknown.json()["total"] == 0


async def test_leaderboard_me_returns_current_user(client, db_session):
    access, email = await _register_and_login(client, prefix="me_board")
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    visit = await client.post(
        "/api/v1/visits", headers=_auth(access), json=_visit_payload(poi_id)
    )
    assert visit.status_code == 200, visit.text

    r = await client.get("/api/v1/leaderboard/me", headers=_auth(access))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["points"] == visit.json()["points_awarded"]
    assert isinstance(body["rank"], int)
    assert body["rank"] >= 1
    assert body["user_id"] == await _user_id(db_session, email)
    assert body["poi_count"] == 1
    assert body["first_finds"] == 1


async def test_leaderboard_me_without_points_has_zero_and_no_rank(client, db_session):
    access, _ = await _register_and_login(client, prefix="me_board_zero")
    r = await client.get("/api/v1/leaderboard/me", headers=_auth(access))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["points"] == 0
    assert body["rank"] is None
    assert body["poi_count"] == 0
    assert body["first_finds"] == 0


async def test_leaderboard_me_requires_auth(client):
    r = await client.get("/api/v1/leaderboard/me")
    assert r.status_code == 401


async def test_leaderboard_period_filter_uses_event_time(client, db_session):
    access_old, email_old = await _register_and_login(client, prefix="period_old")
    access_new, email_new = await _register_and_login(client, prefix="period_new")
    old_id = await _user_id(db_session, email_old)
    new_id = await _user_id(db_session, email_new)
    old_event = await _insert_point_event(
        db_session,
        old_id,
        5,
        created_at=datetime.now(UTC) - timedelta(days=400),
        kind="adjustment",
    )
    new_event = await _insert_point_event(db_session, new_id, 5, kind="adjustment")
    try:
        old_month = await client.get(
            "/api/v1/leaderboard/me",
            headers=_auth(access_old),
            params={"period": "month"},
        )
        assert old_month.status_code == 200, old_month.text
        assert old_month.json()["points"] == 0
        assert old_month.json()["rank"] is None

        old_all = await client.get(
            "/api/v1/leaderboard/me",
            headers=_auth(access_old),
            params={"period": "all"},
        )
        assert old_all.status_code == 200, old_all.text
        assert old_all.json()["points"] == 5
        assert isinstance(old_all.json()["rank"], int)

        new_month = await client.get(
            "/api/v1/leaderboard/me",
            headers=_auth(access_new),
            params={"period": "month"},
        )
        assert new_month.status_code == 200, new_month.text
        assert new_month.json()["points"] == 5
        assert isinstance(new_month.json()["rank"], int)

        # The public month page at the new rank returns the new user, and the
        # old event does not create a month rank at all.
        month_page = await client.get(
            "/api/v1/leaderboard",
            params={
                "period": "month",
                "limit": 1,
                "offset": new_month.json()["rank"] - 1,
            },
        )
        assert month_page.status_code == 200, month_page.text
        assert month_page.json()["items"][0]["user_id"] == new_id
    finally:
        for event_id in (old_event, new_event):
            await db_session.execute(
                text("delete from point_events where id=:i"), {"i": event_id}
            )
        await db_session.commit()


async def test_leaderboard_rejects_unknown_period(client):
    r = await client.get("/api/v1/leaderboard", params={"period": "week"})
    assert r.status_code == 422


async def test_points_history_lists_events(client, db_session):
    access, _ = await _register_and_login(client, prefix="points_history")
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    visit = await client.post(
        "/api/v1/visits", headers=_auth(access), json=_visit_payload(poi_id)
    )
    assert visit.status_code == 200, visit.text

    r = await client.get("/api/v1/points/me", headers=_auth(access))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["total"] >= 1
    assert body["items"][0]["kind"] in ("visit", "discovery_bonus")
    assert body["items"][0]["points"] > 0
    assert body["items"][0]["poi_id"] == poi_id
    assert body["items"][0]["poi_name"].startswith("Test gamification POI")
    assert body["items"][0]["visit_id"] == visit.json()["id"]


async def test_points_history_includes_reversals(client, db_session):
    access, _ = await _register_and_login(client, prefix="points_reversal")
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    visit = await client.post(
        "/api/v1/visits", headers=_auth(access), json=_visit_payload(poi_id)
    )
    assert visit.status_code == 200, visit.text
    deleted = await client.delete(
        f"/api/v1/visits/{visit.json()['id']}", headers=_auth(access)
    )
    assert deleted.status_code == 200, deleted.text

    r = await client.get("/api/v1/points/me", headers=_auth(access))
    assert r.status_code == 200, r.text
    kinds = [row["kind"] for row in r.json()["items"]]
    assert "reversal" in kinds
    net = sum(row["points"] for row in r.json()["items"])
    assert net == 0


async def test_points_history_requires_auth(client):
    r = await client.get("/api/v1/points/me")
    assert r.status_code == 401


async def test_poi_feature_has_points_value(client, db_session):
    await _register_and_login(client, prefix="poi_points")
    poi_id = await _make_poi(db_session, "points_value", lon=14.4, lat=50.0)
    r = await client.get(f"/api/v1/pois/{poi_id}")
    assert r.status_code == 200, r.text
    properties = r.json()["properties"]
    assert isinstance(properties["points_value"], int)
    # Default base 100, elevation 200 m gives 1 + 200 / 1200.
    assert properties["points_value"] == round(100 * (1 + 200 / 1200))


async def test_poi_points_value_matches_award_with_malformed_metadata(client, db_session):
    access, _ = await _register_and_login(client, prefix="poi_bad_meta")
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    await db_session.execute(
        text("update pois set metadata=CAST(:m AS jsonb) where id=:i"),
        {
            "m": json.dumps({"elevation_m": "high", "strahler_order": "deep"}),
            "i": poi_id,
        },
    )
    await db_session.commit()

    visit = await client.post(
        "/api/v1/visits", headers=_auth(access), json=_visit_payload(poi_id)
    )
    assert visit.status_code == 200, visit.text
    assert visit.json()["points_breakdown"]["base_value"] == 100

    r = await client.get(f"/api/v1/pois/{poi_id}")
    assert r.status_code == 200, r.text
    assert r.json()["properties"]["points_value"] == 100


async def test_poi_list_feature_has_points_value(client, db_session):
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    r = await client.get(
        "/api/v1/pois", params={"bbox": "14.3,49.9,14.5,50.1", "limit": 100}
    )
    assert r.status_code == 200, r.text
    match = [f for f in r.json()["features"] if f["properties"]["id"] == poi_id]
    assert match
    assert isinstance(match[0]["properties"]["points_value"], int)
    assert match[0]["properties"]["points_value"] > 0


async def test_pois_near_feature_has_points_value(client, db_session):
    await _register_and_login(client, prefix="near_points")
    lon, lat = 14.4123, 50.0456
    poi_id = await _make_poi(db_session, uuid.uuid4().hex, lon=lon, lat=lat)
    r = await client.get(
        "/api/v1/pois/near",
        params={"lat": lat, "lon": lon, "radius_m": 100},
    )
    assert r.status_code == 200, r.text
    match = [f for f in r.json()["features"] if f["properties"]["id"] == poi_id]
    assert match
    assert isinstance(match[0]["properties"]["points_value"], int)
    # Default base 100, elevation 200 m gives 1 + 200 / 1200.
    assert match[0]["properties"]["points_value"] == round(100 * (1 + 200 / 1200))


async def test_hidden_poi_points_still_count_on_leaderboard(client, db_session):
    access, email = await _register_and_login(client, prefix="hidden_points")
    user_id = await _user_id(db_session, email)
    poi_id = await _make_poi(db_session, uuid.uuid4().hex, status="hidden")
    event_id = await _insert_point_event(db_session, user_id, 42, poi_id=poi_id)
    try:
        r = await client.get("/api/v1/leaderboard/me", headers=_auth(access))
        assert r.status_code == 200, r.text
        assert r.json()["points"] == 42
        assert isinstance(r.json()["rank"], int)
    finally:
        await db_session.execute(
            text("delete from point_events where id=:i"), {"i": event_id}
        )
        await db_session.commit()


async def test_leaderboard_first_finds_excludes_soft_deleted_visits(client, db_session):
    access, _ = await _register_and_login(client, prefix="first_finds_undo")
    headers = _auth(access)
    poi_a = await _make_poi(db_session, uuid.uuid4().hex)
    poi_b = await _make_poi(db_session, uuid.uuid4().hex)
    visit_a = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_a))
    assert visit_a.status_code == 200, visit_a.text
    visit_b = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_b))
    assert visit_b.status_code == 200, visit_b.text

    before = await client.get("/api/v1/leaderboard/me", headers=headers)
    assert before.status_code == 200, before.text
    assert before.json()["poi_count"] == 2
    assert before.json()["first_finds"] == 2

    deleted = await client.delete(
        f"/api/v1/visits/{visit_b.json()['id']}", headers=headers
    )
    assert deleted.status_code == 200, deleted.text

    after = await client.get("/api/v1/leaderboard/me", headers=headers)
    assert after.status_code == 200, after.text
    assert after.json()["poi_count"] == 1
    assert after.json()["first_finds"] == 1


async def test_concurrent_undo_returns_one_success_and_one_not_found(client, db_session):
    access, _ = await _register_and_login(client, prefix="undo_race")
    headers = _auth(access)
    poi_id = await _make_poi(db_session, uuid.uuid4().hex)
    created = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
    assert created.status_code == 200, created.text
    visit_id = created.json()["id"]

    first, second = await asyncio.gather(
        client.delete(f"/api/v1/visits/{visit_id}", headers=headers),
        client.delete(f"/api/v1/visits/{visit_id}", headers=headers),
    )
    statuses = sorted([first.status_code, second.status_code])
    assert statuses == [200, 404], (first.text, second.text)

    rows = (
        await db_session.execute(
            text(
                "select p.id, count(r.id) from point_events p "
                "left join point_events r on r.reverses_event_id = p.id "
                "where p.visit_id=:v and p.points > 0 "
                "and p.reverses_event_id is null group by p.id"
            ),
            {"v": visit_id},
        )
    ).all()
    assert rows
    assert all(int(count) == 1 for _, count in rows)


async def test_list_defaults_are_fifty(client):
    access, _ = await _register_and_login(client, prefix="default_limit")
    board = await client.get("/api/v1/leaderboard")
    assert board.status_code == 200, board.text
    assert board.json()["limit"] == 50
    points = await client.get("/api/v1/points/me", headers=_auth(access))
    assert points.status_code == 200, points.text
    assert points.json()["limit"] == 50


async def test_export_omits_soft_deleted_visits(client, db_session):
    access, _ = await _register_and_login(client, prefix="export_undo")
    headers = _auth(access)
    poi_a = await _make_poi(db_session, uuid.uuid4().hex)
    poi_b = await _make_poi(db_session, uuid.uuid4().hex)
    visit_a = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_a))
    assert visit_a.status_code == 200, visit_a.text
    visit_b = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_b))
    assert visit_b.status_code == 200, visit_b.text
    deleted = await client.delete(
        f"/api/v1/visits/{visit_b.json()['id']}", headers=headers
    )
    assert deleted.status_code == 200, deleted.text

    export = await client.get("/api/v1/me/export", headers=headers)
    assert export.status_code == 200, export.text
    ids = [row["id"] for row in export.json()["visits"]]
    assert ids == [visit_a.json()["id"]]
