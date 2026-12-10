"""Gamification schema and visit awards - migration 005 (§14 DDL, §5.3 config)."""

import asyncio
import json
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from geoalchemy2.elements import WKTElement
from sqlalchemy import text

from app.modules.gamification.scoring import (
    PointsBreakdown,
    difficulty_multiplier,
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

    # The shared test DB keeps points from earlier runs, so push these two to
    # the top with adjustment rows. Cleanup keeps later runs deterministic.
    top_a = await _insert_point_event(db_session, user_a, 1_000_000, kind="adjustment")
    top_b = await _insert_point_event(db_session, user_b, 900_000, kind="adjustment")
    try:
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

        assert items[0]["user_id"] == user_a
        assert items[1]["user_id"] == user_b
        assert items[0]["rank"] == 1
        assert items[0]["points"] > items[1]["points"]
        assert items[0]["first_finds"] >= 1
        assert items[0]["poi_count"] >= 1
    finally:
        for event_id in (top_a, top_b):
            await db_session.execute(
                text("delete from point_events where id=:i"), {"i": event_id}
            )
        await db_session.commit()


async def test_leaderboard_ties_break_by_user_id(client, db_session):
    access_a, email_a = await _register_and_login(client, prefix="tie_a")
    access_b, email_b = await _register_and_login(client, prefix="tie_b")
    user_a = await _user_id(db_session, email_a)
    user_b = await _user_id(db_session, email_b)
    low, high = sorted((user_a, user_b))
    tie_a = await _insert_point_event(db_session, low, 950_000, kind="adjustment")
    tie_b = await _insert_point_event(db_session, high, 950_000, kind="adjustment")
    try:
        r = await client.get("/api/v1/leaderboard", params={"limit": 100})
        assert r.status_code == 200, r.text
        items = r.json()["items"]
        positions = {row["user_id"]: i for i, row in enumerate(items)}
        assert positions[low] < positions[high]
        assert items[positions[low]]["points"] == items[positions[high]]["points"]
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

    top_up = await _insert_point_event(
        db_session, user_id, 1_000_000, kind="adjustment", poi_id=poi_a
    )
    try:
        r = await client.get(
            "/api/v1/leaderboard",
            params={"category": cat_a_slug, "limit": 100},
        )
        assert r.status_code == 200, r.text
        items = r.json()["items"]
        assert items[0]["user_id"] == user_id
        assert items[0]["points"] >= 1_000_000
        assert items[0]["poi_count"] >= 1
        assert items[0]["first_finds"] >= 1

        only_b = await client.get(
            "/api/v1/leaderboard",
            params={"category": cat_b_slug, "limit": 100},
        )
        assert only_b.status_code == 200, only_b.text
        row_b = next(
            row for row in only_b.json()["items"] if row["user_id"] == user_id
        )
        assert row_b["points"] == visit_b.json()["points_awarded"]
        assert row_b["poi_count"] == 1

        me = await client.get(
            "/api/v1/leaderboard/me",
            headers=_auth(access),
            params={"category": cat_b_slug},
        )
        assert me.status_code == 200, me.text
        assert me.json()["points"] == visit_b.json()["points_awarded"]

        unknown = await client.get(
            "/api/v1/leaderboard", params={"category": "no-such-category"}
        )
        assert unknown.status_code == 200, unknown.text
        assert unknown.json()["items"] == []
        assert unknown.json()["total"] == 0
    finally:
        await db_session.execute(
            text("delete from point_events where id=:i"), {"i": top_up}
        )
        await db_session.commit()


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
        1_000_000,
        created_at=datetime.now(UTC) - timedelta(days=400),
        kind="adjustment",
    )
    new_event = await _insert_point_event(
        db_session, new_id, 1_000_001, kind="adjustment"
    )
    try:
        month = await client.get(
            "/api/v1/leaderboard", params={"period": "month", "limit": 100}
        )
        assert month.status_code == 200, month.text
        month_ids = {row["user_id"] for row in month.json()["items"]}
        assert new_id in month_ids
        assert old_id not in month_ids

        everything = await client.get(
            "/api/v1/leaderboard", params={"period": "all", "limit": 100}
        )
        assert everything.status_code == 200, everything.text
        all_ids = {row["user_id"] for row in everything.json()["items"]}
        assert {new_id, old_id} <= all_ids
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
