# Gamification Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a points ledger, bounded scoring, revisits with cooldown, leaderboard, and a public rulebook.

**Architecture:** Add a `gamification` API module with pure scoring functions, an append-only `point_events` ledger, and leaderboard queries. Rework `POST /visits` to allow revisits, assign first-visit ranks under advisory locks, award points once, and soft-delete on undo. Add points and leaderboard UI to web and mobile.

**Tech Stack:** FastAPI, SQLAlchemy 2.0 async, PostGIS, Alembic, Pydantic v2, React/Vite, React Native/Expo, Vitest, node:test, pytest.

**Spec:** `docs/superpowers/specs/2026-12-10-gamification-core-design.md`

## Global Constraints

- Never use em dashes in code, comments, docs, commits, or UI copy.
- Base points default 100, configurable per category.
- Difficulty for elevation: `1 + elevation_m / (elevation_m + 1000)`, bounded by 2.0.
- Difficulty fallback for missing elevation: `min(1.6, 1 + 0.08 * max(0, strahler_order - 1))`.
- Discovery bonus: `max(0, 110 - 10 * rank)` percent for ranks 1 to 10.
- Revisit default: 25 percent, cooldown 30 days, cap 4 paid revisits per user and POI per rolling 365 days.
- `poi_visit_rank` is set only on a user's first visit. Revisits leave it null.
- Undo is a soft delete. Never hard delete a visit in this slice.
- Locks are taken per user then per POI before the cooldown check.
- Points are append-only. Reversals are negative rows pointing at the positive event.
- Hidden and pending POIs reject new visits with 404.
- Ranking order: points desc, then user_id asc.
- No retroactive points for existing visits.
- This plan owns Alembic revision `005_gamification_core`. If another migration lands first, renumber before starting.
- Add Czech and English i18n keys for every new label.
- Test database must be migrated to head before API tests.

## Review Focus

- Two concurrent first visits to one POI must get different ranks, not the same rank.
- A second visit before cooldown must return 409 and write no visit or points.
- A fifth paid revisit in a year must award 0 and keep the visit, with `revisit_capped=true`.
- Undo must reverse every positive event exactly once and keep the rank and cooldown history.
- The next visit after undo must be a revisit, not a fresh first visit.
- Redis or points failures must not silently award negative or duplicate points.
- High elevations must not produce exponential scores or exceed the 2.0 bound.

---

### Task 1: Migration, models, and category defaults

**Files:**
- Create: `apps/api/app/modules/gamification/__init__.py`
- Create: `apps/api/app/modules/gamification/models.py`
- Create: `apps/api/alembic/versions/005_gamification_core.py`
- Modify: `apps/api/app/modules/visits/models.py`
- Modify: `apps/api/alembic/env.py`
- Create: `apps/api/tests/test_gamification.py`

**Interfaces:**
- Produces: `PointEvent` ORM class in `app.modules.gamification.models`.
- Produces: `visits.poi_visit_rank` and `visits.deleted_at`.
- Produces: `point_events` table and indexes.
- Produces: category config defaults `base_points`, `revisit_cooldown_days`, `revisit_points_pct`, `max_paid_revisits_per_year`.

- [ ] **Step 1: Write the failing migration tests**

```python
import pytest
from sqlalchemy import text

pytestmark = pytest.mark.asyncio


async def test_gamification_tables_and_visit_columns(db_session):
    tables = {row[0] for row in await db_session.execute(
        text("select tablename from pg_tables where schemaname='public'")
    )}
    assert "point_events" in tables
    columns = {row[0] for row in await db_session.execute(
        text("select column_name from information_schema.columns where table_name='visits'")
    )}
    assert "poi_visit_rank" in columns
    assert "deleted_at" in columns


async def test_visit_unique_constraint_is_gone(db_session):
    constraints = {row[0] for row in await db_session.execute(
        text("select conname from pg_constraint where conrelid='visits'::regclass")
    )}
    assert "uq_visits_user_poi" not in constraints


async def test_category_gamification_defaults(db_session):
    row = await db_session.execute(text(
        "select config from categories where slug='soutok'"
    ))
    config = row.scalar_one()
    assert config["base_points"] == 100
    assert config["revisit_cooldown_days"] == 30
    assert config["revisit_points_pct"] == 25
    assert config["max_paid_revisits_per_year"] == 4
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && uv run pytest tests/test_gamification.py -q`  
Expected: FAIL because `point_events`, columns, and config keys are missing.

- [ ] **Step 3: Add the model and migration**

`PointEvent` fields:

```python
class PointEvent(Base):
    __tablename__ = "point_events"
    id: Mapped[int]
    user_id: Mapped[int]
    poi_id: Mapped[int | None]
    visit_id: Mapped[int | None]
    reverses_event_id: Mapped[int | None]
    kind: Mapped[str]
    points: Mapped[int]
    metadata_: Mapped[dict[str, Any]]
    created_at: Mapped[datetime]
```

Add `poi_visit_rank: Mapped[int | None]` and
`deleted_at: Mapped[datetime | None]` to `Visit`.

Migration `005_gamification_core`:

- Drop constraint `uq_visits_user_poi`.
- Add `poi_visit_rank` integer null and `deleted_at` timestamptz null.
- Backfill first-visit ranks:

```sql
WITH firsts AS (
  SELECT id, row_number() OVER (PARTITION BY poi_id ORDER BY visited_at, id) AS rn
  FROM (
    SELECT DISTINCT ON (poi_id, user_id) id, poi_id, visited_at
    FROM visits
    ORDER BY poi_id, user_id, visited_at, id
  ) AS per_user
)
UPDATE visits AS v SET poi_visit_rank = f.rn FROM firsts AS f WHERE v.id = f.id;
```

- Create `ix_visits_user_poi_visited` on `(user_id, poi_id, visited_at DESC)`.
- Create `point_events` with the checks and indexes from the spec.
- Merge gamification defaults into both category configs with `||`.

Add `app.modules.gamification.models` to `alembic/env.py`.

- [ ] **Step 4: Migrate and run the tests**

Run:

```bash
cd apps/api
DATABASE_URL="$TEST_DATABASE_URL" uv run alembic upgrade head
uv run pytest tests/test_gamification.py -q
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/gamification apps/api/alembic/versions/005_gamification_core.py apps/api/alembic/env.py apps/api/app/modules/visits/models.py apps/api/tests/test_gamification.py
git commit -m "feat(gamification): add points ledger and visit rank schema"
```

---

### Task 2: Pure scoring functions

**Files:**
- Create: `apps/api/app/modules/gamification/scoring.py`
- Modify: `apps/api/tests/test_gamification.py`

**Interfaces:**
- Produces: `@dataclass(frozen=True) PointsBreakdown` with `base_points`, `difficulty`, `base_value`, `base_awarded`, `discovery_bonus`, `revisit_awarded`, `total`, `visit_rank`, `revisit_capped`.
- Produces: `difficulty_multiplier(elevation_m: float | None, strahler_order: int | None) -> float`.
- Produces: `rank_bonus_pct(rank: int | None) -> int`.
- Produces: `score_first_visit(base_points: int, elevation_m: float | None, strahler_order: int | None, rank: int) -> PointsBreakdown`.
- Produces: `score_revisit(base_points: int, elevation_m: float | None, strahler_order: int | None, revisit_pct: int, *, capped: bool = False) -> PointsBreakdown`.

- [ ] **Step 1: Write the failing scoring tests**

```python
import pytest
from app.modules.gamification.scoring import (
    PointsBreakdown,
    difficulty_multiplier,
    rank_bonus_pct,
    score_first_visit,
    score_revisit,
)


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


@pytest.mark.parametrize(("rank", "pct"), [(1, 100), (2, 90), (3, 80), (10, 10), (11, 0), (None, 0)])
def test_rank_bonus(rank, pct):
    assert rank_bonus_pct(rank) == pct


def test_first_visit_breakdown_sums():
    result = score_first_visit(100, 200, None, 3)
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && uv run pytest tests/test_gamification.py -q`  
Expected: FAIL because `scoring` does not exist.

- [ ] **Step 3: Implement the scoring functions**

Use Python `round`. Clamp the elevation multiplier to 2.0. Clamp the Strahler
fallback to 1.6. `rank_bonus_pct` returns 0 for `None` or ranks above 10.
All three awarded fields must sum to `total`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && uv run pytest tests/test_gamification.py -q`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/gamification/scoring.py apps/api/tests/test_gamification.py
git commit -m "feat(gamification): add bounded scoring rules"
```

---

### Task 3: Visit flow, points ledger, cooldown, and reversal

**Files:**
- Create: `apps/api/app/modules/gamification/service.py`
- Create: `apps/api/app/modules/gamification/schemas.py`
- Modify: `apps/api/app/modules/visits/service.py`
- Modify: `apps/api/app/modules/visits/router.py`
- Modify: `apps/api/app/modules/visits/schemas.py`
- Modify: `apps/api/tests/test_gamification.py`
- Modify: `apps/api/tests/test_visits.py`
- Modify: `apps/api/tests/test_visits_rate_limit.py`

**Interfaces:**
- Produces: `async def award_visit_points(session, *, user, poi, category, visit_id, rank, is_revisit, paid_revisits) -> PointsBreakdown`.
- Produces: `async def reverse_visit_points(session, *, visit_id: int) -> int`.
- Produces: `async def points_for_visit(session, visit_id: int) -> PointsBreakdown | None`.
- Produces: `async def latest_visit(session, user_id: int, poi_id: int) -> Visit | None`.
- Produces: `async def create_visit(...) -> tuple[Visit, PointsBreakdown]`.
- Produces: `async def soft_delete_visit(...) -> bool`.
- Produces: `def format_visit_response(visit, breakdown: PointsBreakdown, was_already_collected: bool = False) -> dict[str, Any]`.
- Produces: `VisitCooldownError` with `next_revisit_at`.
- Produces: `PoiNotPublishedError`.
- Produces: extended visit response fields from the spec.

- [ ] **Step 1: Write the failing visit-flow tests**

Add shared helpers to `tests/test_gamification.py`:

```python
import uuid
from datetime import UTC, datetime

from geoalchemy2.elements import WKTElement
from sqlalchemy import text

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
    r = await client.post("/api/v1/auth/register", json={
        "email": email, "password": "password123", "display_name": "Gamification Tester",
    })
    assert r.status_code == 201, r.text
    r = await client.post("/api/v1/auth/login", json={
        "email": email, "password": "password123",
    })
    assert r.status_code == 200, r.text
    return (r.json().get("access_token") or r.json().get("access")), email


async def _make_poi(db_session, suffix: str, *, lon=14.4, lat=50.0, status="published") -> int:
    poi = Poi(
        category_id=1,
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
    return poi.id
```

Add tests:

```python
async def test_first_visit_awards_full_bonus(client, db_session):
    access, _ = await _register_and_login(client)
    poi_id = await _make_poi(db_session, "first")
    r = await client.post("/api/v1/visits", headers={"Authorization": f"Bearer {access}"}, json={
        "poi_id": poi_id, "lat": 50.0, "lon": 14.4, "accuracy": 5,
        "timestamp": _now_iso(), "client_uuid": str(uuid.uuid4()),
    })
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["visit_rank"] == 1
    assert body["points_breakdown"]["discovery_bonus"] > 0
    assert body["points_breakdown"]["base_awarded"] + body["points_breakdown"]["discovery_bonus"] + body["points_breakdown"]["revisit_awarded"] == body["points_awarded"]

async def test_second_visit_before_cooldown_returns_409(client, db_session):
    access, _ = await _register_and_login(client)
    poi_id = await _make_poi(db_session, "cooldown")
    headers = {"Authorization": f"Bearer {access}"}
    first = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
    assert first.status_code == 200
    second = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
    assert second.status_code == 409
    assert second.json()["code"] == "REVISIT_COOLDOWN"
    assert "next_revisit_at" in second.json()

async def test_second_visitor_gets_next_rank(client, db_session):
    poi_id = await _make_poi(db_session, "rank2")
    access_a, _ = await _register_and_login(client, prefix="rank_a")
    access_b, _ = await _register_and_login(client, prefix="rank_b")
    first = await client.post("/api/v1/visits", headers={"Authorization": f"Bearer {access_a}"}, json=_visit_payload(poi_id))
    second = await client.post("/api/v1/visits", headers={"Authorization": f"Bearer {access_b}"}, json=_visit_payload(poi_id))
    assert first.json()["visit_rank"] == 1
    assert second.json()["visit_rank"] == 2
    assert second.json()["points_breakdown"]["discovery_bonus"] < first.json()["points_breakdown"]["discovery_bonus"]

async def test_undo_reverses_points_and_keeps_rank(client, db_session):
    access, email = await _register_and_login(client)
    poi_id = await _make_poi(db_session, "undo")
    headers = {"Authorization": f"Bearer {access}"}
    created = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
    visit_id = created.json()["id"]
    deleted = await client.delete(f"/api/v1/visits/{visit_id}", headers=headers)
    assert deleted.status_code == 200
    total = (await db_session.execute(
        text("select coalesce(sum(points),0) from point_events where user_id = (select id from users where email=:email)"),
        {"email": email},
    )).scalar_one()
    assert total == 0
    again = await client.post("/api/v1/visits", headers=headers, json=_visit_payload(poi_id))
    assert again.status_code == 409
    assert again.json()["code"] == "REVISIT_COOLDOWN"

async def test_hidden_poi_rejects_visit(client, db_session):
    access, _ = await _register_and_login(client)
    poi_id = await _make_poi(db_session, "hidden", status="hidden")
    r = await client.post("/api/v1/visits", headers={"Authorization": f"Bearer {access}"}, json=_visit_payload(poi_id))
    assert r.status_code == 404
```

Add a test for `client_uuid` idempotency returning the original points and not
creating duplicate ledger rows, and a test for the 5th paid revisit awarding 0
with `revisit_capped=true`. Use a category cooldown of 0 days for the cap test
via direct category config update.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && uv run pytest tests/test_gamification.py -q`  
Expected: FAIL with missing endpoints/fields, or 200 where 409 is expected.

- [ ] **Step 3: Implement the ledger and visit flow**

`gamification.service.award_visit_points`:

- Use `score_first_visit` for a first visit and `score_revisit` for a revisit.
- Insert one `visit` or `revisit` row with the awarded amount.
- Insert a `discovery_bonus` row when the bonus is positive.
- Store `base_points`, `difficulty`, `base_value`, `visit_rank` in metadata.

`reverse_visit_points`:

- Load positive events for the visit where `reverses_event_id is null`.
- Insert one negative row per event with `kind='reversal'` and
  `reverses_event_id=event.id`.
- Return the negative total.

`points_for_visit` sums positive events minus reversals for the visit and
rebuilds a `PointsBreakdown` for idempotent responses.

`visits.service.create_visit`:

- Acquire `pg_advisory_xact_lock(2, user_id)` then
  `pg_advisory_xact_lock(1, poi_id)`.
- Read the latest visit for the user and POI including soft-deleted rows.
- Raise `VisitCooldownError` when inside cooldown.
- Set `poi_visit_rank` only when no prior visit exists, using
  `max(poi_visit_rank) + 1`.
- Insert with `deleted_at = null`.
- Call `award_visit_points`.
- Commit and return the visit and breakdown.

`visits.service.soft_delete_visit` sets `deleted_at` and calls
`reverse_visit_points`. Never delete the row.

`visits.router`:

- Keep `client_uuid` idempotency first. Return 410 `VISIT_UNDONE` when the
  existing visit is soft-deleted.
- Remove the same-user-and-POI early return.
- Require `poi.status == "published"`.
- Catch `VisitCooldownError` and return 409 problem+json with
  `next_revisit_at`.
- Remove the user+POI fallback in the IntegrityError handler. Only client_uuid
  races remain.
- Format the response with points fields from the spec.

`DELETE /visits/{id}` uses `soft_delete_visit` and returns the same shape.

Update existing tests that assumed a second visit to the same POI is
idempotent. Keep client_uuid idempotency tests.

- [ ] **Step 4: Run the visit and gamification tests**

Run:

```bash
cd apps/api && uv run pytest tests/test_gamification.py tests/test_visits.py tests/test_visits_rate_limit.py -q
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/gamification apps/api/app/modules/visits apps/api/tests/test_gamification.py apps/api/tests/test_visits.py apps/api/tests/test_visits_rate_limit.py
git commit -m "feat(gamification): award points and allow cooldown revisits"
```

---

### Task 4: Leaderboard, points history, and POI point values

**Files:**
- Create: `apps/api/app/modules/gamification/router.py`
- Modify: `apps/api/app/modules/gamification/schemas.py`
- Modify: `apps/api/app/modules/gamification/service.py`
- Modify: `apps/api/app/main.py`
- Modify: `apps/api/app/modules/pois/service.py`
- Modify: `apps/api/app/modules/pois/router.py`
- Modify: `packages/shared/src/schemas.ts`
- Modify: `apps/web/src/lib/api.ts`
- Modify: `apps/mobile/src/lib/api.ts`
- Modify: `apps/api/tests/test_gamification.py`

**Interfaces:**
- Produces: `GET /api/v1/leaderboard?period=all|year|month&category=&limit=&offset=`.
- Produces: `GET /api/v1/leaderboard/me`.
- Produces: `GET /api/v1/points/me?limit=&offset=`.
- Produces: `points_value` on POI feature properties.
- Produces: `LeaderboardRow` dataclass and a point-event list serializer.

- [ ] **Step 1: Write the failing leaderboard tests**

```python
async def test_leaderboard_orders_by_points(client, db_session):
    poi_id = await _make_poi(db_session, "board")
    access_a, _ = await _register_and_login(client, prefix="board_a")
    access_b, _ = await _register_and_login(client, prefix="board_b")
    await client.post("/api/v1/visits", headers={"Authorization": f"Bearer {access_a}"}, json=_visit_payload(poi_id))
    await client.post("/api/v1/visits", headers={"Authorization": f"Bearer {access_b}"}, json=_visit_payload(poi_id))
    r = await client.get("/api/v1/leaderboard")
    assert r.status_code == 200
    items = r.json()["items"]
    assert len(items) >= 2
    assert items[0]["points"] >= items[1]["points"]
    assert items[0]["rank"] == 1
    assert "first_finds" in items[0]
    assert "poi_count" in items[0]

async def test_leaderboard_me_returns_current_user(client, db_session):
    access, _ = await _register_and_login(client, prefix="me_board")
    r = await client.get("/api/v1/leaderboard/me", headers={"Authorization": f"Bearer {access}"})
    assert r.status_code == 200
    assert "points" in r.json()
    assert "rank" in r.json()

async def test_points_history_lists_events(client, db_session):
    access, _ = await _register_and_login(client, prefix="points_history")
    poi_id = await _make_poi(db_session, "history")
    await client.post("/api/v1/visits", headers={"Authorization": f"Bearer {access}"}, json=_visit_payload(poi_id))
    r = await client.get("/api/v1/points/me", headers={"Authorization": f"Bearer {access}"})
    assert r.status_code == 200
    assert r.json()["total"] >= 1
    assert r.json()["items"][0]["kind"] in ("visit", "discovery_bonus")

async def test_poi_feature_has_points_value(client, db_session):
    access, _ = await _register_and_login(client, prefix="poi_points")
    poi_id = await _make_poi(db_session, "points_value", lon=14.4, lat=50.0)
    r = await client.get(f"/api/v1/pois/{poi_id}")
    assert r.status_code == 200
    assert isinstance(r.json()["properties"]["points_value"], int)
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && uv run pytest tests/test_gamification.py -q`  
Expected: FAIL with 404 for leaderboard and points history.

- [ ] **Step 3: Implement leaderboard and point values**

`get_leaderboard`:

- Filter `point_events.created_at` by period when not `all`.
- Join POI and category when `category` is set.
- Sum points, group by user.
- Only include users with sum > 0.
- Compute `poi_count` and `first_finds` from non-deleted visits with the same
  period and category filters.
- Rank with `row_number()` over points desc, user_id asc.
- `total` is the number of users with positive points.
- Return `rank=None` for a user with 0 points on `/leaderboard/me`.

`list_point_events` returns ledger rows with POI name, kind, points, visit id,
and created_at. Include reversals.

POI `points_value`:

- Import `difficulty_multiplier` in `pois.service`.
- Add `points_value` to `_poi_to_feature`.
- In `list_pois`, build a category id to base points map in both branches:
  load all categories when no filter, and fetch the one category when a
  category filter is set. Compute
  `round(base_points * difficulty_multiplier(...))`.
- Do the same in `list_pois_near`.
- In `get_poi`, fetch the category config and compute the value.
- Add `points_value: z.number().optional()` to the shared `PoiSchema` and both
  client `PoiProperties` types.

Register the gamification router in `app.main` with prefix `/api/v1`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && uv run pytest tests/test_gamification.py -q`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/gamification apps/api/app/main.py apps/api/app/modules/pois packages/shared/src/schemas.ts apps/web/src/lib/api.ts apps/mobile/src/lib/api.ts apps/api/tests/test_gamification.py
git commit -m "feat(gamification): add leaderboard and point values"
```

---

### Task 5: Web profile, leaderboard, rulebook, and admin config

**Files:**
- Create: `apps/web/src/hooks/useLeaderboard.ts`
- Create: `apps/web/src/routes/LeaderboardPage.tsx`
- Create: `apps/web/src/routes/RulesPage.tsx`
- Modify: `apps/web/src/lib/api.ts`
- Modify: `apps/web/src/App.tsx`
- Modify: `apps/web/src/routes/ProfilePage.tsx`
- Modify: `apps/web/src/routes/MapPage.tsx`
- Modify: `apps/web/src/components/BottomSheet.tsx`
- Modify: `apps/web/src/routes/AdminPage.tsx`
- Modify: `apps/web/src/index.css`
- Create: `apps/web/src/routes/Gamification.test.ts`
- Modify: `apps/web/src/routes/ProfilePage.test.ts`
- Modify: `apps/web/src/routes/AdminPage.test.tsx`
- Modify: `packages/shared/src/i18n/en.ts`
- Modify: `packages/shared/src/i18n/cs.ts`

**Interfaces:**
- Consumes: leaderboard and points API from Task 4.
- Produces: `fetchLeaderboard`, `fetchMyLeaderboard`, `fetchMyPoints` in web API.
- Produces: `/leaderboard` and `/rules` routes.
- Produces: profile points card, visit success points, admin gamification fields.

- [ ] **Step 1: Write the failing web tests**

```ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { fetchLeaderboard, fetchMyLeaderboard } from "../lib/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p: string) => fs.readFileSync(path.join(here, "..", p), "utf8");

describe("gamification web", () => {
  it("has leaderboard and rules routes", () => {
    const app = read("App.tsx");
    expect(app).toContain("/leaderboard");
    expect(app).toContain("/rules");
    expect(read("routes/LeaderboardPage.tsx")).toContain("leaderboard-page");
    expect(read("routes/RulesPage.tsx")).toContain("rules-page");
  });

  it("profile shows points and rank", () => {
    expect(read("routes/ProfilePage.tsx")).toContain("profile-points");
    expect(read("routes/ProfilePage.tsx")).toContain("profile-rank");
  });

  it("bottom sheet shows points value and revisit date", () => {
    expect(read("components/BottomSheet.tsx")).toContain("points-value");
    expect(read("components/BottomSheet.tsx")).toContain("next-revisit");
  });

  it("admin category config has gamification fields", () => {
    const src = read("routes/AdminPage.tsx");
    expect(src).toContain("category-base-points");
    expect(src).toContain("category-cooldown-days");
    expect(src).toContain("category-revisit-pct");
    expect(src).toContain("category-revisit-cap");
  });

  it("fetches leaderboard data", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      items: [], total: 0, limit: 50, offset: 0, period: "all", category: null,
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await fetchLeaderboard({ period: "all" });
    await fetchMyLeaderboard();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @su-tu/web test -- src/routes/Gamification.test.ts`  
Expected: FAIL because routes, fields, and API functions are missing.

- [ ] **Step 3: Implement the web UI**

Leaderboard page:

- Period select: all, year, month.
- Category select from categories.
- Table: rank, display name, points, POI count, first finds.
- Highlight the current user's row.
- Data test ids: `leaderboard-page`, `leaderboard-row-{user_id}`,
  `leaderboard-period`, `leaderboard-category`.

Rules page:

- Explain base points, elevation curve, Strahler fallback, discovery bonus
  table, revisit cooldown and cap, ranking order, worked examples.
- Data test id `rules-page`.

Profile:

- Add a points card before stats.
- Show total points, rank, POI count, first finds.
- Use `fetchMyLeaderboard` with `useQuery`.

Bottom sheet:

- Show `points_value` from POI properties.
- After a successful visit, show `points_awarded`, `visit_rank`, and the
  first-finder or top-10 note.
- Show `next_revisit_at` from the visit response.

Admin category config:

- Add `base_points`, `revisit_cooldown_days`, `revisit_points_pct`, and
  `max_paid_revisits_per_year` inputs.
- Load from `category.config` and include them in `patchCategoryConfig`.

Nav:

- Add Leaderboard and Rules links to the map header and About page.

Add i18n keys in English and Czech.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/web test
pnpm --filter @su-tu/web typecheck
pnpm --filter @su-tu/web build
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src packages/shared/src/i18n
git commit -m "feat(gamification): add web leaderboard and rulebook"
```

---

### Task 6: Mobile points, leaderboard card, and cooldown UX

**Files:**
- Modify: `apps/mobile/src/lib/api.ts`
- Modify: `apps/mobile/src/App.tsx`
- Modify: `apps/mobile/src/screens/MapScreen.tsx`
- Create: `apps/mobile/test/gamification.test.js`
- Modify: `packages/shared/src/i18n/en.ts`
- Modify: `packages/shared/src/i18n/cs.ts`

**Interfaces:**
- Consumes: leaderboard and points API from Task 4.
- Produces: `fetchLeaderboard`, `fetchMyLeaderboard`, `fetchMyPoints` in mobile API.
- Produces: profile points card and top-10 leaderboard.
- Produces: collect success points and cooldown message.

- [ ] **Step 1: Write the failing mobile tests**

```js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

describe("mobile gamification", () => {
  it("has leaderboard and points API helpers", () => {
    const src = read("src/lib/api.ts");
    assert.ok(src.includes("fetchLeaderboard"));
    assert.ok(src.includes("fetchMyLeaderboard"));
    assert.ok(src.includes("fetchMyPoints"));
  });

  it("profile has points rank and top list", () => {
    const src = read("src/App.tsx");
    assert.ok(src.includes("profile-points"));
    assert.ok(src.includes("profile-rank"));
    assert.ok(src.includes("leaderboard-top"));
  });

  it("collect shows points and cooldown", () => {
    const src = read("src/screens/MapScreen.tsx");
    assert.ok(src.includes("points_awarded"));
    assert.ok(src.includes("REVISIT_COOLDOWN"));
    assert.ok(src.includes("next_revisit_at"));
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @su-tu/mobile test`  
Expected: FAIL because the helpers and strings are missing.

- [ ] **Step 3: Implement mobile gamification**

Mobile API adds the three functions with the same paths and error handling as
web.

App profile:

- Load `fetchMyLeaderboard` and `fetchLeaderboard({ limit: 10 })` when the
  profile tab is active and the user is authenticated.
- Add a points card with total points and rank.
- Add a top-10 list with the current user highlighted.
- Data test ids: `profile-points`, `profile-rank`, `leaderboard-top`.

MapScreen:

- On collect success, show `+{points_awarded} points`, the visit rank, and a
  first-finder or top-10 note.
- On 409 `REVISIT_COOLDOWN`, show the `next_revisit_at` date.
- Show `points_value` from the selected POI when present.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/mobile test
pnpm --filter @su-tu/mobile typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/mobile/src apps/mobile/test/gamification.test.js packages/shared/src/i18n
git commit -m "feat(gamification): add mobile points and leaderboard"
```

---

### Task 7: Rulebook, design docs, and full verification

**Files:**
- Create: `docs/rulebook.md`
- Modify: `docs/design.md` sections 13.1, 14, and 21
- Modify: `docs/superpowers/specs/2026-12-10-gamification-core-design.md`
- Modify: `docs/superpowers/plans/2026-12-10-poi-reports.md` migration number
- No product code changes

**Interfaces:**
- Consumes: all previous tasks.

- [ ] **Step 1: Write the public rulebook**

`docs/rulebook.md` must include:

- points per visit
- elevation formula and table
- Strahler fallback
- first-finder and top-10 bonus table
- revisit cooldown, percentage, and yearly cap
- ranking order
- worked examples at 200 m and 1400 m
- note that admins can tune base points, cooldown, percentage, and cap
- Czech and English summaries for users

- [ ] **Step 2: Update the source of truth**

`docs/design.md`:

- Add `POST /visits` points fields and the new leaderboard and points endpoints
  to §13.1.
- Add `point_events`, `visits.poi_visit_rank`, and `visits.deleted_at` to §14.
- Add a §21 decision log row for the ledger, bounded elevation curve, revisit
  rules, and soft-delete undo.

Set the gamification spec status to `approved` and note the plan path.

Verify the reports plan uses migration `007_poi_reports` with down revision
`006_merge_avatar_gamification`.

- [ ] **Step 3: Run the full API checks**

Run:

```bash
cd apps/api
DATABASE_URL="$TEST_DATABASE_URL" uv run alembic upgrade head
uv run ruff check .
uv run mypy app
uv run pytest -q
```

Expected: ruff and mypy clean, all tests pass.

- [ ] **Step 4: Run the full JS checks**

Run:

```bash
pnpm --filter @su-tu/shared test
pnpm --filter @su-tu/web test
pnpm --filter @su-tu/web typecheck
pnpm --filter @su-tu/web build
pnpm --filter @su-tu/mobile test
pnpm --filter @su-tu/mobile typecheck
```

Expected: all pass.

- [ ] **Step 5: Verify on a fresh database**

Create an empty PostGIS database, run `alembic upgrade head`, seed, and run the
gamification and visits tests. Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add docs/rulebook.md docs/design.md docs/superpowers/specs/2026-12-10-gamification-core-design.md docs/superpowers/plans/2026-12-10-poi-reports.md
git commit -m "docs(gamification): publish scoring rulebook and API"
```
