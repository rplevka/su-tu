"""Achievement badges: catalog, river completion, honors, and profile API."""

import uuid
import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import text

from app.modules.gamification import achievements as achievements_module
from app.modules.gamification.achievements import (
    RIVER_BADGES,
    _river_badge_for_metadata,
    _sort_river_rows,
    normalize_river_name,
)

ROOT = Path(__file__).resolve().parents[3]


async def _register_and_login(client, prefix="ach") -> tuple[int, str]:
    email = f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"
    r = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "password123",
            "display_name": f"Achievement {prefix}",
        },
    )
    assert r.status_code == 201, r.text
    r = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "password123"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    token = body.get("access_token") or body.get("access")
    me = await client.get("/api/v1/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200, me.text
    return int(me.json()["id"]), token


async def _cleanup_users(db_session, user_ids: list[int]) -> None:
    if not user_ids:
        return
    await db_session.execute(
        text("DELETE FROM point_events WHERE user_id = ANY(:ids)"), {"ids": user_ids}
    )
    await db_session.execute(
        text("DELETE FROM visits WHERE user_id = ANY(:ids)"), {"ids": user_ids}
    )
    await db_session.execute(
        text("DELETE FROM refresh_tokens WHERE user_id = ANY(:ids)"), {"ids": user_ids}
    )
    await db_session.execute(text("DELETE FROM users WHERE id = ANY(:ids)"), {"ids": user_ids})
    await db_session.commit()


async def _make_poi(
    db_session,
    *,
    category_id: int = 1,
    name: str = "Test confluence",
    lon: float = 14.4,
    lat: float = 50.0,
    status: str = "published",
    metadata: dict | None = None,
) -> int:
    import json

    suffix = uuid.uuid4().hex[:8]
    row = await db_session.execute(
        text(
            """
            INSERT INTO pois
              (category_id, slug, name, geom, source, source_id, confidence, status, metadata)
            VALUES (
              :category_id, :slug, :name, ST_GeogFromText(:wkt), 'test', :source_id,
              'high', :status, CAST(:metadata AS jsonb)
            )
            RETURNING id
            """
        ),
        {
            "category_id": category_id,
            "slug": f"test-ach-{suffix}",
            "name": name,
            "wkt": f"SRID=4326;POINT({lon} {lat})",
            "source_id": f"test:achievements:{suffix}",
            "status": status,
            "metadata": json.dumps(metadata or {}),
        },
    )
    await db_session.commit()
    return int(row.scalar_one())


async def _delete_pois(db_session, poi_ids: list[int]) -> None:
    if not poi_ids:
        return
    await db_session.execute(
        text("DELETE FROM point_events WHERE poi_id = ANY(:ids)"), {"ids": poi_ids}
    )
    await db_session.execute(text("DELETE FROM visits WHERE poi_id = ANY(:ids)"), {"ids": poi_ids})
    await db_session.execute(text("DELETE FROM pois WHERE id = ANY(:ids)"), {"ids": poi_ids})
    await db_session.commit()


async def _category_id(db_session, slug: str) -> int:
    row = await db_session.execute(
        text("SELECT id FROM categories WHERE slug = :slug"), {"slug": slug}
    )
    return int(row.scalar_one())


async def _insert_visit(
    db_session,
    *,
    user_id: int,
    poi_id: int,
    visited_at: datetime,
    rank: int | None = None,
    deleted_at: datetime | None = None,
) -> None:
    await db_session.execute(
        text(
            "INSERT INTO visits (user_id, poi_id, client_uuid, visited_at, "
            "poi_visit_rank, deleted_at, created_at) "
            "VALUES (:uid, :pid, :uuid, :visited, :rank, :deleted, :visited)"
        ),
        {
            "uid": user_id,
            "pid": poi_id,
            "uuid": str(uuid.uuid4()),
            "visited": visited_at,
            "rank": rank,
            "deleted": deleted_at,
        },
    )


def test_river_catalog_is_curated_and_art_exists():
    keys = [badge.key for badge in RIVER_BADGES]
    assert len(keys) == 32
    assert len(set(keys)) == len(keys)
    assert keys == [
        "vltava",
        "labe",
        "morava",
        "sazava",
        "ohre",
        "odra",
        "svratka",
        "becva",
        "luznice",
        "jihlava",
        "jizera",
        "berounka",
        "oslava",
        "svitava",
        "dyje",
        "ostravice",
        "otava",
        "litava",
        "hron",
        "vah",
        "hornad",
        "torysa",
        "topla",
        "poprad",
        "turiec",
        "nitra",
        "slana",
        "rimava",
        "kysuca",
        "laborec",
        "slatina",
        "hnilec",
    ]
    web_dir = ROOT / "apps" / "web" / "public" / "badges"
    api_dir = ROOT / "apps" / "api" / "app" / "modules" / "gamification" / "badge_art"
    web_files = sorted(path.name for path in web_dir.glob("*.svg"))
    api_files = sorted(path.name for path in api_dir.glob("*.svg"))
    assert web_files == api_files
    assert len(web_files) == 50
    for name in web_files:
        assert (web_dir / name).read_bytes() == (api_dir / name).read_bytes()
    for badge in RIVER_BADGES:
        assert badge.name
        assert badge.name_en
        assert badge.landmark
        assert badge.landmark_en
        assert badge.image_url == f"/badges/river-{badge.key}.svg"
        art = web_dir / f"river-{badge.key}.svg"
        assert art.is_file(), f"missing badge art {art}"
        root = ET.parse(art).getroot()
        assert root.tag.endswith("svg")
        assert f'id="{badge.key}"' in art.read_text(encoding="utf-8")


@pytest.mark.asyncio
async def test_badge_art_is_served_by_api(client):
    r = await client.get("/badges/river-vltava.svg")
    assert r.status_code == 200
    assert "svg" in r.headers.get("content-type", "")
    assert "<svg" in r.text


def test_normalize_river_name_strips_diacritics_and_punctuation():
    assert normalize_river_name("Váh") == "vah"
    assert normalize_river_name("Ohře") == "ohre"
    assert normalize_river_name("  Hornád / Hornad ") == "hornad hornad"


def test_becva_aliases_share_one_badge():
    badges = _river_badge_for_metadata(
        {"river_a": "Vsetínská Bečva", "river_b": "Rožnovská Bečva"}
    )
    assert [badge.key for badge in badges] == ["becva"]
    assert normalize_river_name("Vsetínská Bečva") == "vsetinska becva"


def test_activity_timezones_follow_poi_country():
    assert achievements_module._timezone_for_country("CZ").key == "Europe/Prague"
    assert achievements_module._timezone_for_country("SK").key == "Europe/Bratislava"
    assert achievements_module._timezone_for_country("sk").key == "Europe/Bratislava"
    assert achievements_module._timezone_for_country(None).key == "Europe/Prague"


def test_activity_time_metrics_use_poi_country_timezone(monkeypatch):
    monkeypatch.setitem(
        achievements_module._COUNTRY_TIMEZONES,
        "XX",
        ZoneInfo("America/New_York"),
    )
    rows = [
        (1, 1, datetime(2026, 1, 5, 4, 30, tzinfo=UTC), "pramen", "XX"),
        (2, 1, datetime(2026, 1, 5, 10, 30, tzinfo=UTC), "pramen", "XX"),
    ]
    stats = achievements_module._compute_activity_stats(rows)
    assert stats.weekend_visit is True
    assert stats.early_visit is True
    assert stats.best_daily_streak == 2
    assert stats.seasons == 1
    assert stats.monthly_visits == 2


def test_river_rows_sort_by_completion_ratio():
    rows = [
        {"key": "zero", "collected": 0, "total": 10},
        {"key": "half", "collected": 1, "total": 2},
        {"key": "full", "collected": 3, "total": 3},
        {"key": "half-more", "collected": 2, "total": 4},
        {"key": "low", "collected": 2, "total": 10},
        {"key": "empty", "collected": 0, "total": 0},
    ]
    assert [row["key"] for row in _sort_river_rows(rows)] == [
        "full",
        "half-more",
        "half",
        "low",
        "zero",
        "empty",
    ]


@pytest.mark.asyncio
async def test_achievements_me_requires_auth(client):
    r = await client.get("/api/v1/achievements/me")
    assert r.status_code == 401


@pytest.mark.asyncio
async def test_achievements_me_returns_river_progress_and_completion(client, db_session):
    user_id, token = await _register_and_login(client, "river")
    created_poi_ids = [
        await _make_poi(
            db_session,
            name="Test Vltava confluence",
            metadata={"country": "CZ", "river_a": "Vltava", "river_b": "Test Berounka"},
        ),
        await _make_poi(
            db_session,
            name="Test Vltava confluence two",
            metadata={"country": "CZ", "river_a": "Vltava", "river_b": "Test Sazava"},
        ),
    ]
    if_vltava = "metadata->>'river_a' = 'Vltava' OR metadata->>'river_b' = 'Vltava'"
    try:
        rows = (
            await db_session.execute(
                text(
                    "SELECT id FROM pois WHERE category_id = 1 AND status = 'published' "
                    "AND metadata->>'country' IN ('CZ','SK') AND (" + if_vltava + ") ORDER BY id"
                )
            )
        ).all()
        poi_ids = [int(row[0]) for row in rows]
        assert all(poi_id in poi_ids for poi_id in created_poi_ids)
        assert len(poi_ids) >= 2
        for index, visited_poi_id in enumerate(poi_ids[:1], start=1):
            await db_session.execute(
                text(
                    "INSERT INTO visits (user_id, poi_id, client_uuid, visited_at, "
                    "poi_visit_rank, deleted_at, created_at) "
                    "VALUES (:uid, :pid, :uuid, now(), :rank, NULL, now())"
                ),
                {
                    "uid": user_id,
                    "pid": visited_poi_id,
                    "uuid": str(uuid.uuid4()),
                    "rank": index,
                },
            )
        await db_session.commit()

        r = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {token}"}
        )
        assert r.status_code == 200, r.text
        data = r.json()
        rivers = {badge["key"]: badge for badge in data["rivers"]}
        assert len(rivers) == 32
        ratios = [
            row["collected"] / row["total"] if row["total"] else 0.0
            for row in data["rivers"]
        ]
        assert ratios == sorted(ratios, reverse=True)
        vltava = rivers["vltava"]
        assert vltava["total"] == len(poi_ids)
        assert vltava["collected"] == 1
        assert vltava["earned"] is False
        assert vltava["earned_pct"] >= 0
        assert vltava["landmark"]
        assert vltava["image_url"] == "/badges/river-vltava.svg"
        assert data["summary"]["rivers_total"] == 32

        # Visit the remaining confluences and complete the river badge.
        for index, visited_poi_id in enumerate(poi_ids[1:], start=2):
            await db_session.execute(
                text(
                    "INSERT INTO visits (user_id, poi_id, client_uuid, visited_at, "
                    "poi_visit_rank, deleted_at, created_at) "
                    "VALUES (:uid, :pid, :uuid, now(), :rank, NULL, now())"
                ),
                {
                    "uid": user_id,
                    "pid": visited_poi_id,
                    "uuid": str(uuid.uuid4()),
                    "rank": index,
                },
            )
        await db_session.commit()

        r = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {token}"}
        )
        assert r.status_code == 200, r.text
        data = r.json()
        earned = {badge["key"]: badge for badge in data["earned"]}
        assert earned["river:vltava"]["kind"] == "river_completion"
        assert earned["river:vltava"]["collected"] == len(poi_ids)
        assert earned["river:vltava"]["total"] == len(poi_ids)
        assert earned["river:vltava"]["image_url"] == "/badges/river-vltava.svg"
        assert data["summary"]["rivers_completed"] >= 1

        # A soft-deleted visit removes completion.
        await db_session.execute(
            text(
                "UPDATE visits SET deleted_at = now() "
                "WHERE user_id = :uid AND poi_id = :pid"
            ),
            {"uid": user_id, "pid": poi_ids[0]},
        )
        await db_session.commit()
        r = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {token}"}
        )
        assert r.status_code == 200, r.text
        data = r.json()
        assert "river:vltava" not in {badge["key"] for badge in data["earned"]}
    finally:
        await db_session.execute(
            text("DELETE FROM visits WHERE user_id = :uid"), {"uid": user_id}
        )
        await db_session.commit()
        await _cleanup_users(db_session, [user_id])
        await _delete_pois(db_session, created_poi_ids)


@pytest.mark.asyncio
async def test_top_collector_and_region_top_badges(client, db_session):
    a_id, a_token = await _register_and_login(client, "topa")
    b_id, b_token = await _register_and_login(client, "topb")
    poi_ids: list[int] = []
    try:
        cz_poi = await _make_poi(
            db_session,
            name="Test CZ confluence",
            metadata={"country": "CZ", "river_a": "Test A", "river_b": "Test B"},
        )
        sk_poi = await _make_poi(
            db_session,
            name="Test SK confluence",
            metadata={"country": "SK", "river_a": "Test A", "river_b": "Test B"},
        )
        poi_ids = [cz_poi, sk_poi]
        await db_session.execute(
            text(
                "INSERT INTO point_events (user_id, poi_id, kind, points, metadata) VALUES "
                "(:uid, :pid, 'visit', 1200000, '{}'::jsonb), "
                "(:uid, :pid, 'visit', 9000000, '{}'::jsonb), "
                "(:b, :sk, 'visit', 8000000, '{}'::jsonb)"
            ),
            {"uid": a_id, "pid": cz_poi, "b": b_id, "sk": sk_poi},
        )
        await db_session.commit()

        r_a = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {a_token}"}
        )
        assert r_a.status_code == 200, r_a.text
        data_a = r_a.json()
        by_key_a = {badge["key"]: badge for badge in data_a["earned"]}
        assert by_key_a["top_collector"]["kind"] == "top_collector"
        assert by_key_a["top_collector"]["points"] == 10200000
        assert by_key_a["top_collector"]["image_url"] == "/badges/top-collector.svg"
        assert by_key_a["region_top:CZ"]["kind"] == "region_top"
        assert by_key_a["region_top:CZ"]["image_url"] == "/badges/region-cz.svg"
        assert "region_top:SK" not in by_key_a
        assert data_a["summary"]["top_collector"] is True
        assert data_a["summary"]["region_top"] == ["CZ"]

        r_b = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {b_token}"}
        )
        assert r_b.status_code == 200, r_b.text
        data_b = r_b.json()
        by_key_b = {badge["key"]: badge for badge in data_b["earned"]}
        assert "top_collector" not in by_key_b
        assert "region_top:CZ" not in by_key_b
        assert by_key_b["region_top:SK"]["kind"] == "region_top"
        assert by_key_b["region_top:SK"]["image_url"] == "/badges/region-sk.svg"
        assert data_b["summary"]["top_collector"] is False
        assert data_b["summary"]["region_top"] == ["SK"]
    finally:
        await db_session.execute(
            text("DELETE FROM point_events WHERE user_id = ANY(:ids)"),
            {"ids": [a_id, b_id]},
        )
        await db_session.commit()
        await _delete_pois(db_session, poi_ids)
        await _cleanup_users(db_session, [a_id, b_id])


@pytest.mark.asyncio
async def test_activity_badges_progress_and_earned_from_seeded_definitions(client, db_session):
    user_id, token = await _register_and_login(client, "activity")
    poi_ids: list[int] = []
    try:
        spring_id = await _category_id(db_session, "pramen")
        confluence_id = await _category_id(db_session, "soutok")
        spring_a = await _make_poi(
            db_session,
            category_id=spring_id,
            name="Test spring A",
            metadata={"country": "CZ"},
        )
        spring_b = await _make_poi(
            db_session,
            category_id=spring_id,
            name="Test spring B",
            metadata={"country": "CZ"},
        )
        sk_confluence = await _make_poi(
            db_session,
            category_id=confluence_id,
            name="Test SK confluence",
            metadata={"country": "SK"},
        )
        hidden_poi = await _make_poi(
            db_session,
            category_id=spring_id,
            name="Test soft-deleted spring",
            metadata={"country": "CZ"},
        )
        poi_ids = [spring_a, spring_b, sk_confluence, hidden_poi]

        await _insert_visit(
            db_session,
            user_id=user_id,
            poi_id=spring_a,
            visited_at=datetime(2026, 1, 5, 7, 30, tzinfo=UTC),
            rank=1,
        )
        await _insert_visit(
            db_session,
            user_id=user_id,
            poi_id=spring_b,
            visited_at=datetime(2026, 1, 5, 9, 0, tzinfo=UTC),
            rank=2,
        )
        await _insert_visit(
            db_session,
            user_id=user_id,
            poi_id=spring_a,
            visited_at=datetime(2026, 1, 6, 9, 0, tzinfo=UTC),
        )
        await _insert_visit(
            db_session,
            user_id=user_id,
            poi_id=sk_confluence,
            visited_at=datetime(2026, 1, 7, 9, 0, tzinfo=UTC),
            rank=1,
        )
        await _insert_visit(
            db_session,
            user_id=user_id,
            poi_id=spring_b,
            visited_at=datetime(2026, 1, 10, 9, 0, tzinfo=UTC),
        )
        deleted_at = datetime(2026, 1, 11, 9, 0, tzinfo=UTC)
        await _insert_visit(
            db_session,
            user_id=user_id,
            poi_id=hidden_poi,
            visited_at=deleted_at,
            rank=1,
            deleted_at=deleted_at,
        )
        await db_session.commit()

        r = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {token}"}
        )
        assert r.status_code == 200, r.text
        data = r.json()
        activities = {row["key"]: row for row in data["activities"]}
        assert len(activities) == 41

        unique_places_1 = activities["unique_places_1"]
        assert unique_places_1["name"] == "První úlovek"
        assert unique_places_1["name_en"] == "First Catch"
        assert unique_places_1["description"] == "Navštivte alespoň jedno místo."
        assert unique_places_1["description_en"] == "Visit at least one place."
        cohort = (
            await db_session.execute(
                text(
                    "SELECT "
                    "(SELECT count(DISTINCT v.user_id) FROM visits v "
                    " JOIN pois p ON p.id = v.poi_id "
                    " JOIN users u ON u.id = v.user_id "
                    " WHERE v.deleted_at IS NULL AND p.status = 'published' "
                    " AND u.is_active), "
                    "(SELECT count(*) FROM users WHERE is_active)"
                )
            )
        ).one()
        expected_pct = round(100 * int(cohort[0]) / int(cohort[1])) if int(cohort[1]) else 0
        assert unique_places_1["earned_pct"] == expected_pct
        assert activities["daily_streak_3"]["description"] == (
            "Navštivte alespoň jedno místo 3 dny po sobě."
        )
        assert activities["daily_streak_3"]["description_en"] == (
            "Visit at least one place 3 days in a row."
        )
        assert activities["fun_early_bird"]["description"] == (
            "Navštivte místo před 9:00 místního času."
        )
        assert activities["fun_early_bird"]["description_en"] == (
            "Visit a place before 09:00 local time."
        )
        assert unique_places_1["group_key"] == "unique_places"
        assert unique_places_1["metric"] == "unique_places"
        assert unique_places_1["value"] == 3
        assert unique_places_1["target"] == 1
        assert unique_places_1["earned"] is True
        assert unique_places_1["image_url"] == "/badges/achievement-unique-places.svg"

        assert activities["unique_places_10"]["value"] == 3
        assert activities["unique_places_10"]["target"] == 10
        assert activities["unique_places_10"]["earned"] is False

        assert activities["visits_10"]["value"] == 5
        assert activities["visits_10"]["target"] == 10
        assert activities["first_finder_1"]["value"] == 2
        assert activities["first_finder_1"]["earned"] is True
        assert activities["springs_10"]["value"] == 2
        assert activities["confluences_10"]["value"] == 1
        assert activities["countries_both"]["value"] == 2
        assert activities["countries_both"]["earned"] is True
        assert activities["countries_10_each"]["value"] == 1
        assert activities["countries_10_each"]["target"] == 10
        assert activities["daily_streak_3"]["value"] == 3
        assert activities["daily_streak_3"]["earned"] is True
        assert activities["daily_streak_7"]["value"] == 3
        assert activities["weekly_streak_2"]["value"] == 1
        assert activities["weekly_streak_2"]["earned"] is False
        assert activities["fun_weekend"]["earned"] is True
        assert activities["fun_early_bird"]["earned"] is True
        assert activities["fun_four_seasons"]["value"] == 1
        assert activities["fun_four_seasons"]["target"] == 4
        assert activities["fun_monthly_5"]["value"] == 5
        assert activities["fun_monthly_5"]["earned"] is True

        earned = {badge["key"]: badge for badge in data["earned"]}
        assert earned["activity:unique_places_1"]["kind"] == "activity"
        assert earned["activity:daily_streak_3"]["name_en"] == "Three-Day Spark"
        assert "activity:unique_places_10" not in earned
        activity_earned = sum(
            1 for badge in data["earned"] if badge["kind"] == "activity"
        )
        assert data["summary"]["total_earned"] >= activity_earned
    finally:
        await _delete_pois(db_session, poi_ids)
        await _cleanup_users(db_session, [user_id])


@pytest.mark.asyncio
async def test_activity_definitions_can_be_edited_and_disabled_in_db(client, db_session):
    user_id, token = await _register_and_login(client, "editdef")
    poi_ids: list[int] = []
    try:
        original = (
            await db_session.execute(
                text(
                    "SELECT name, name_en, rule::text AS rule_text, is_active "
                    "FROM achievement_definitions WHERE key = 'unique_places_1'"
                )
            )
        ).one()
        original_visit_rule = (
            await db_session.execute(
                text(
                    "SELECT rule::text FROM achievement_definitions "
                    "WHERE key = 'visits_10'"
                )
            )
        ).scalar_one()
        poi_id = await _make_poi(
            db_session,
            category_id=await _category_id(db_session, "pramen"),
            name="Test renamed badge spring",
            metadata={"country": "CZ"},
        )
        poi_ids = [poi_id]
        await _insert_visit(
            db_session,
            user_id=user_id,
            poi_id=poi_id,
            visited_at=datetime(2026, 2, 2, 10, 0, tzinfo=UTC),
            rank=1,
        )
        await db_session.execute(
            text(
                "UPDATE achievement_definitions "
                "SET name = 'Testovaci odznak', name_en = 'Test badge' "
                "WHERE key = 'unique_places_1'"
            )
        )
        await db_session.execute(
            text(
                "UPDATE achievement_definitions "
                "SET rule = '{\"metric\": \"total_visits\", \"threshold\": 1}'::jsonb "
                "WHERE key = 'visits_10'"
            )
        )
        await db_session.execute(
            text(
                "UPDATE achievement_definitions SET is_active = false "
                "WHERE key = 'unique_places_250'"
            )
        )
        await db_session.commit()

        r = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {token}"}
        )
        assert r.status_code == 200, r.text
        activities = {row["key"]: row for row in r.json()["activities"]}
        assert activities["unique_places_1"]["name"] == "Testovaci odznak"
        assert activities["unique_places_1"]["name_en"] == "Test badge"
        assert activities["visits_10"]["target"] == 1
        assert activities["visits_10"]["earned"] is True
        assert "unique_places_250" not in activities
    finally:
        await db_session.execute(
            text(
                "UPDATE achievement_definitions "
                "SET name = :name, name_en = :name_en, rule = CAST(:rule AS jsonb), "
                "is_active = :is_active WHERE key = 'unique_places_1'"
            ),
            {
                "name": original[0],
                "name_en": original[1],
                "rule": original[2],
                "is_active": original[3],
            },
        )
        await db_session.execute(
            text(
                "UPDATE achievement_definitions SET rule = CAST(:rule AS jsonb) "
                "WHERE key = 'visits_10'"
            ),
            {"rule": original_visit_rule},
        )
        await db_session.execute(
            text(
                "UPDATE achievement_definitions SET is_active = true "
                "WHERE key = 'unique_places_250'"
            )
        )
        await db_session.commit()
        await _delete_pois(db_session, poi_ids)
        await _cleanup_users(db_session, [user_id])


@pytest.mark.asyncio
async def test_streak_badges_use_local_calendar_days_and_weeks(client, db_session):
    user_id, token = await _register_and_login(client, "streak")
    poi_ids: list[int] = []
    try:
        poi_id = await _make_poi(
            db_session,
            category_id=await _category_id(db_session, "pramen"),
            name="Test streak spring",
            metadata={"country": "CZ"},
        )
        poi_ids = [poi_id]
        for visited_at in (
            datetime(2026, 1, 4, 23, 30, tzinfo=UTC),
            datetime(2026, 1, 5, 22, 30, tzinfo=UTC),
            datetime(2026, 1, 6, 12, 0, tzinfo=UTC),
            datetime(2026, 1, 7, 12, 0, tzinfo=UTC),
            datetime(2026, 1, 12, 12, 0, tzinfo=UTC),
            datetime(2026, 1, 20, 12, 0, tzinfo=UTC),
        ):
            await _insert_visit(
                db_session,
                user_id=user_id,
                poi_id=poi_id,
                visited_at=visited_at,
            )
        await db_session.commit()

        r = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {token}"}
        )
        assert r.status_code == 200, r.text
        activities = {row["key"]: row for row in r.json()["activities"]}
        assert activities["daily_streak_3"]["value"] == 3
        assert activities["daily_streak_3"]["earned"] is True
        assert activities["daily_streak_7"]["value"] == 3
        assert activities["daily_streak_7"]["earned"] is False
        assert activities["weekly_streak_2"]["value"] == 3
        assert activities["weekly_streak_2"]["earned"] is True
        assert activities["weekly_streak_4"]["value"] == 3
        assert activities["weekly_streak_4"]["earned"] is False
    finally:
        await _delete_pois(db_session, poi_ids)
        await _cleanup_users(db_session, [user_id])


@pytest.mark.asyncio
async def test_four_seasons_badge_requires_all_meteorological_seasons(client, db_session):
    user_id, token = await _register_and_login(client, "seasons")
    poi_ids: list[int] = []
    try:
        poi_id = await _make_poi(
            db_session,
            category_id=await _category_id(db_session, "soutok"),
            name="Test seasons confluence",
            metadata={"country": "CZ"},
        )
        poi_ids = [poi_id]
        for visited_at in (
            datetime(2026, 1, 15, 10, 0, tzinfo=UTC),
            datetime(2026, 4, 15, 10, 0, tzinfo=UTC),
            datetime(2026, 7, 15, 10, 0, tzinfo=UTC),
        ):
            await _insert_visit(
                db_session,
                user_id=user_id,
                poi_id=poi_id,
                visited_at=visited_at,
            )
        await db_session.commit()

        r = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {token}"}
        )
        assert r.status_code == 200, r.text
        activities = {row["key"]: row for row in r.json()["activities"]}
        assert activities["fun_four_seasons"]["value"] == 3
        assert activities["fun_four_seasons"]["earned"] is False

        await _insert_visit(
            db_session,
            user_id=user_id,
            poi_id=poi_id,
            visited_at=datetime(2026, 10, 15, 10, 0, tzinfo=UTC),
        )
        await db_session.commit()
        r = await client.get(
            "/api/v1/achievements/me", headers={"Authorization": f"Bearer {token}"}
        )
        assert r.status_code == 200, r.text
        activities = {row["key"]: row for row in r.json()["activities"]}
        assert activities["fun_four_seasons"]["value"] == 4
        assert activities["fun_four_seasons"]["earned"] is True
    finally:
        await _delete_pois(db_session, poi_ids)
        await _cleanup_users(db_session, [user_id])


@pytest.mark.asyncio
async def test_seeded_activity_definitions_have_served_artwork(db_session):
    rows = (
        await db_session.execute(
            text(
                "SELECT key, image_url, description, description_en "
                "FROM achievement_definitions WHERE is_active ORDER BY sort_order, key"
            )
        )
    ).all()
    assert len(rows) == 41
    api_dir = ROOT / "apps" / "api" / "app" / "modules" / "gamification" / "badge_art"
    for _key, image_url, description, description_en in rows:
        assert image_url.startswith("/badges/")
        assert description and description.strip()
        assert description_en and description_en.strip()
        assert (api_dir / Path(image_url).name).is_file()


@pytest.mark.asyncio
async def test_first_three_collectors_get_podium_badges(client, db_session):
    users: list[tuple[int, str]] = []
    poi_id: int | None = None
    try:
        for index in range(4):
            uid, token = await _register_and_login(client, f"podium{index}")
            users.append((uid, token))
        poi_id = await _make_poi(
            db_session,
            name="Test podium confluence",
            metadata={"country": "CZ", "river_a": "Test A", "river_b": "Test B"},
        )
        base = datetime.now(UTC)
        for rank, (uid, _token) in enumerate(users, start=1):
            await db_session.execute(
                text(
                    "INSERT INTO visits (user_id, poi_id, client_uuid, visited_at, "
                    "poi_visit_rank, deleted_at, created_at) "
                    "VALUES (:uid, :pid, :uuid, :visited, :rank, NULL, :visited)"
                ),
                {
                    "uid": uid,
                    "pid": poi_id,
                    "uuid": str(uuid.uuid4()),
                    "visited": base - timedelta(minutes=10 - rank),
                    "rank": rank,
                },
            )
        await db_session.commit()

        expected_images = {
            1: "/badges/podium-gold.svg",
            2: "/badges/podium-silver.svg",
            3: "/badges/podium-bronze.svg",
        }
        for rank, (_uid, token) in enumerate(users[:3], start=1):
            r = await client.get(
                "/api/v1/achievements/me", headers={"Authorization": f"Bearer {token}"}
            )
            assert r.status_code == 200, r.text
            data = r.json()
            podiums = [
                badge for badge in data["earned"] if badge["kind"] == "poi_podium"
            ]
            assert len(podiums) == 1
            podium = podiums[0]
            assert podium["tier"] == rank
            assert podium["poi_id"] == poi_id
            assert podium["poi_name"] == "Test podium confluence"
            assert podium["image_url"] == expected_images[rank]
            assert data["summary"]["podium_badges"] == 1

        fourth_id, fourth_token = users[3]
        r = await client.get(
            "/api/v1/achievements/me",
            headers={"Authorization": f"Bearer {fourth_token}"},
        )
        assert r.status_code == 200, r.text
        assert [badge for badge in r.json()["earned"] if badge["kind"] == "poi_podium"] == []
    finally:
        await _delete_pois(db_session, [poi_id] if poi_id is not None else [])
        await _cleanup_users(db_session, [uid for uid, _token in users])
