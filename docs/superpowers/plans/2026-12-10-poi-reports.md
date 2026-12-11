# POI Reports Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users report POIs from web and mobile, let admins resolve reports, and expose a stable admin reports API for agents.

**Architecture:** Add a dedicated `poi_reports` table and a new `reports` API module. Public creation is authenticated; list, detail, summary, and resolution are admin-only. Web and mobile share report enums and payloads through `packages/shared`. The web admin page gets a reports queue; the mobile POI sheet gets a report modal with map pick mode.

**Tech Stack:** FastAPI, SQLAlchemy 2.0 async, PostGIS, Alembic, Pydantic v2, React/Vite, React Native/Expo, Leaflet WebView, Vitest, node:test, pytest.

**Spec:** `docs/superpowers/specs/2026-12-10-poi-reports-design.md`

## Global Constraints

- Never use em dashes in code, comments, docs, commits, or UI copy.
- Keep report enums exactly `misplaced`, `inaccessible`, `other`.
- Keep statuses exactly `open`, `resolved`, `dismissed`.
- Keep resolutions exactly `location_updated`, `poi_hidden`, `no_change`, `invalid`.
- Comment and admin note max length is 2000.
- Report creation requires authentication.
- Admin report endpoints require `require_admin`.
- One open report per `(poi_id, reporter_user_id)`.
- Rate limit is 20 reports per hour per user, fail-open on Redis errors.
- Preserve POI ids and visits. Move and hide only.
- Do not add new runtime dependencies.
- Add both Czech and English i18n keys for every new label.
- Test database must be migrated to head before API tests:
  `cd apps/api && DATABASE_URL=... uv run alembic upgrade head`

## Review Focus

- `reason=other` with a blank comment must return 422 and write nothing.
- Suggested coordinates with `inaccessible` or `other` must return 422 and write nothing.
- A second open report from the same user and POI must merge, not raise a unique violation.
- Resolving an already closed report must return 409 and must not move the POI or touch siblings.
- Redis failure during the report rate limit must fail open and accept a valid report.
- Cancelling mobile map pick must leave no suggested point.

---

### Task 1: Report table and model

**Files:**
- Create: `apps/api/app/modules/reports/__init__.py`
- Create: `apps/api/app/modules/reports/models.py`
- Create: `apps/api/alembic/versions/007_poi_reports.py`
- Modify: `apps/api/alembic/env.py`
- Create: `apps/api/tests/test_reports.py`

**Interfaces:**
- Produces: `PoiReport` ORM class in `app.modules.reports.models`.
- Produces: table `poi_reports` with the columns, checks, and indexes from the spec.

- [ ] **Step 1: Write the failing migration tests**

```python
import pytest
from sqlalchemy import text

pytestmark = pytest.mark.asyncio


async def test_poi_reports_table_exists(db_session):
    value = (await db_session.execute(text("select to_regclass('public.poi_reports')"))).scalar()
    assert value == "poi_reports"


async def test_poi_reports_indexes_exist(db_session):
    rows = await db_session.execute(
        text("select indexname from pg_indexes where tablename = 'poi_reports'")
    )
    names = {row[0] for row in rows}
    assert "uq_poi_reports_open_user_poi" in names
    assert "uq_poi_reports_user_client_uuid" in names
    assert "ix_poi_reports_suggested_geom" in names
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && uv run pytest tests/test_reports.py -q`  
Expected: FAIL because `poi_reports` does not exist.

- [ ] **Step 3: Add the model and migration**

`PoiReport` fields:

```python
class PoiReport(Base):
    __tablename__ = "poi_reports"
    id: Mapped[int]
    poi_id: Mapped[int]
    reporter_user_id: Mapped[int]
    reason: Mapped[str]
    comment: Mapped[str | None]
    suggested_geom: Mapped[WKBElement | None]
    status: Mapped[str]
    resolution: Mapped[str | None]
    admin_note: Mapped[str | None]
    resolved_by_user_id: Mapped[int | None]
    resolved_at: Mapped[datetime | None]
    client_uuid: Mapped[str | None]
    created_at: Mapped[datetime]
    updated_at: Mapped[datetime]
```

Use `Geography(geometry_type="POINT", srid=4326, spatial_index=False)` for
`suggested_geom`. Add the checks and indexes exactly as listed in the spec.
Add the model import to `apps/api/alembic/env.py`.

Create `007_poi_reports.py` with revision `007_poi_reports`, down revision
`006_merge_avatar_gamification`, `op.create_table`, `op.create_index` for the GIST
index and normal indexes, and partial unique indexes using
`postgresql_where=sa.text(...)`.

- [ ] **Step 4: Migrate the test database and run the tests**

Run:

```bash
cd apps/api
DATABASE_URL="$TEST_DATABASE_URL" uv run alembic upgrade head
uv run pytest tests/test_reports.py -q
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/reports apps/api/alembic/versions/007_poi_reports.py apps/api/alembic/env.py apps/api/tests/test_reports.py
git commit -m "feat(reports): add poi report table and model"
```

---

### Task 2: Create report API

**Files:**
- Create: `apps/api/app/modules/reports/schemas.py`
- Create: `apps/api/app/modules/reports/service.py`
- Create: `apps/api/app/modules/reports/router.py`
- Modify: `apps/api/app/main.py`
- Modify: `apps/api/tests/test_reports.py`

**Interfaces:**
- Produces: `PoiReportCreateRequest` with fields `reason`, `comment`, `suggested_lon`, `suggested_lat`, `client_uuid`.
- Produces: `ReportRecord` dataclass with `report`, `poi`, `category_slug`, `reporter_display_name`, `resolved_by_display_name`.
- Produces: `async def create_report(session, *, poi_id: int, reporter: User, payload: PoiReportCreateRequest) -> tuple[ReportRecord, bool]`.
- Produces: `def report_to_dict(record: ReportRecord) -> dict[str, Any]`.
- Produces: `POST /api/v1/pois/{poi_id}/reports`.
- Produces: `async def _check_report_rate_limit(user_id: int) -> tuple[bool, int]` in `reports.router`.

- [ ] **Step 1: Write the failing creation tests**

Add helpers to `tests/test_reports.py`:

```python
async def _register_and_login(client, prefix="report", email=None):
    import uuid
    email = email or f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"
    r = await client.post("/api/v1/auth/register", json={
        "email": email, "password": "password123", "display_name": "Reporter"
    })
    assert r.status_code == 201, r.text
    r = await client.post("/api/v1/auth/login", json={
        "email": email, "password": "password123"
    })
    assert r.status_code == 200, r.text
    return (r.json().get("access_token") or r.json().get("access")), email
```

Tests:

```python
async def test_create_report_requires_auth(client):
    r = await client.post("/api/v1/pois/1/reports", json={"reason": "other", "comment": "x"})
    assert r.status_code == 401

async def test_create_report_misplaced_with_suggestion(client):
    access, _ = await _register_and_login(client)
    r = await client.post("/api/v1/pois/1/reports", headers={"Authorization": f"Bearer {access}"}, json={
        "reason": "misplaced", "comment": "North of the river.",
        "suggested_lon": 14.47523, "suggested_lat": 50.34699,
        "client_uuid": "11111111-1111-4111-8111-111111111111",
    })
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["reason"] == "misplaced"
    assert body["suggested"] == {"lon": 14.47523, "lat": 50.34699}
    assert body["deduplicated"] is False

async def test_create_report_other_requires_comment(client):
    access, _ = await _register_and_login(client)
    r = await client.post("/api/v1/pois/1/reports", headers={"Authorization": f"Bearer {access}"}, json={"reason": "other", "comment": "  "})
    assert r.status_code == 422

async def test_create_report_suggestion_only_for_misplaced(client):
    access, _ = await _register_and_login(client)
    r = await client.post("/api/v1/pois/1/reports", headers={"Authorization": f"Bearer {access}"}, json={
        "reason": "inaccessible", "suggested_lon": 14.4, "suggested_lat": 50.0,
    })
    assert r.status_code == 422

async def test_create_report_duplicate_open_merges(client):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    first = await client.post("/api/v1/pois/2/reports", headers=headers, json={
        "reason": "misplaced", "comment": "first",
    })
    assert first.status_code == 201
    second = await client.post("/api/v1/pois/2/reports", headers=headers, json={
        "reason": "misplaced", "comment": "second",
        "suggested_lon": 14.5, "suggested_lat": 50.0,
    })
    assert second.status_code == 200
    body = second.json()
    assert body["id"] == first.json()["id"]
    assert body["comment"] == "second"
    assert body["suggested"] == {"lon": 14.5, "lat": 50.0}
    assert body["deduplicated"] is True

async def test_create_report_client_uuid_is_idempotent(client):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    payload = {"reason": "other", "comment": "same", "client_uuid": "22222222-2222-4222-8222-222222222222"}
    first = await client.post("/api/v1/pois/3/reports", headers=headers, json=payload)
    second = await client.post("/api/v1/pois/4/reports", headers=headers, json=payload)
    assert first.status_code == 201
    assert second.status_code == 200
    assert second.json()["id"] == first.json()["id"]

async def test_create_report_rate_limited(client, monkeypatch):
    access, _ = await _register_and_login(client)
    async def limited(_user_id):
        return True, 42
    monkeypatch.setattr("app.modules.reports.router._check_report_rate_limit", limited)
    r = await client.post("/api/v1/pois/1/reports", headers={"Authorization": f"Bearer {access}"}, json={"reason": "other", "comment": "x"})
    assert r.status_code == 429
    assert r.headers["retry-after"] == "42"

async def test_report_rate_limit_fails_open():
    from unittest.mock import patch
    from app.modules.reports import router as reports_router
    with patch.object(reports_router.redis_client, "pipeline", side_effect=RuntimeError("redis down")):
        limited, retry_after = await reports_router._check_report_rate_limit(1)
    assert limited is False
    assert retry_after == 0
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && uv run pytest tests/test_reports.py -q`  
Expected: FAIL with 404 for the missing route.

- [ ] **Step 3: Implement schemas, service, router, and registration**

`PoiReportCreateRequest` validation:

- `reason` is the Literal enum.
- `comment` is trimmed, max 2000.
- `other` requires a non-empty comment.
- Suggested lon and lat must both be present or both absent.
- Suggested coordinates are only allowed when reason is `misplaced`.

`create_report`:

- Load the POI with `pois.service.get_poi_by_id`, require `status == "published"`.
- Resolve the category slug once and build a `ReportRecord` for every return.
- If `client_uuid` matches an existing report for the reporter, return it unchanged and `deduplicated=True`.
- Else if an open report exists for the same reporter and POI, merge non-empty comment, new reason, and new suggestion. Clear the suggestion when the new reason is not `misplaced`. Commit and return `deduplicated=True`.
- Else create a row, commit, and return `deduplicated=False`.
- Catch `IntegrityError` on the partial unique index, roll back, fetch the open row, and return it as deduplicated.

`report_to_dict` serializes `suggested` as `{lon, lat}` or null and formats
timestamps with `.isoformat()`.

Router creation:

- Rate limit check before writing. On limit return a 429 problem response with
  code `RATE_LIMITED`, `Retry-After`, and type URL
  `https://su-tu.cz/errors/rate_limited`.
- Return HTTP 201 for a new row and HTTP 200 for a deduplicated row.
- Include the public router in `app.main` with prefix `/api/v1`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && uv run pytest tests/test_reports.py -q`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/reports apps/api/app/main.py apps/api/tests/test_reports.py
git commit -m "feat(reports): add report creation API"
```

---

### Task 3: Admin report read API

**Files:**
- Modify: `apps/api/app/modules/reports/schemas.py`
- Modify: `apps/api/app/modules/reports/service.py`
- Modify: `apps/api/app/modules/reports/router.py`
- Modify: `apps/api/app/main.py`
- Modify: `apps/api/tests/test_reports.py`

**Interfaces:**
- Consumes: `ReportRecord` and `report_to_dict` from Task 2.
- Produces: `async def list_report_records(session, *, status: str, reason: str | None, poi_id: int | None, created_after: datetime | None, updated_after: datetime | None, limit: int, offset: int) -> tuple[list[ReportRecord], int]`.
- Produces: `async def get_report_record(session, report_id: int) -> ReportRecord | None`.
- Produces: `async def get_report_summary(session) -> dict[str, Any]`.
- Produces: `GET /api/v1/admin/reports`, `GET /api/v1/admin/reports/{id}`, `GET /api/v1/admin/reports/summary`.

- [ ] **Step 1: Write the failing admin read tests**

```python
async def test_admin_reports_require_admin(client):
    access, _ = await _register_and_login(client)
    r = await client.get("/api/v1/admin/reports", headers={"Authorization": f"Bearer {access}"})
    assert r.status_code == 403

async def test_admin_reports_default_open_and_filters(client, db_session):
    admin_email = "admin_reports@example.com"
    access = await _make_admin(client, db_session, admin_email)
    headers = {"Authorization": f"Bearer {access}"}
    await client.post("/api/v1/pois/1/reports", headers=headers, json={"reason": "other", "comment": "open one"})
    r = await client.get("/api/v1/admin/reports", headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert body["total"] >= 1
    assert all(item["status"] == "open" for item in body["items"])
    assert "reporter" in body["items"][0]
    assert "poi" in body["items"][0]

async def test_admin_report_detail_and_summary(client, db_session):
    access = await _make_admin(client, db_session, "admin_summary@example.com")
    headers = {"Authorization": f"Bearer {access}"}
    created = await client.post("/api/v1/pois/1/reports", headers=headers, json={"reason": "inaccessible", "comment": "fence"})
    report_id = created.json()["id"]
    detail = await client.get(f"/api/v1/admin/reports/{report_id}", headers=headers)
    assert detail.status_code == 200
    assert detail.json()["id"] == report_id
    summary = await client.get("/api/v1/admin/reports/summary", headers=headers)
    assert summary.status_code == 200
    assert set(summary.json()) == {"open", "resolved", "dismissed", "by_reason"}
```

`_make_admin` creates a user, sets `role='admin'`, and logs in:

```python
async def _make_admin(client, db_session, email):
    from sqlalchemy import text
    access, _ = await _register_and_login(client, email=email)
    await db_session.execute(
        text("update users set role='admin' where email=:email"),
        {"email": email},
    )
    await db_session.commit()
    # re-login is not needed: get_current_user reads the role from DB
    return access
```

The helper must register with the supplied email, so adapt
`_register_and_login` to accept an exact email. The test admin email must be
unique per test.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && uv run pytest tests/test_reports.py -q`  
Expected: FAIL with 404.

- [ ] **Step 3: Implement list, detail, summary**

List defaults to `status=open`; `status=all` skips the status filter. Validate
`status` and `reason`. `total` respects filters. Join `Poi`, `Category`, and
reporter `User`; outer join a `resolved_by` alias. Order by `created_at desc,
id desc`.

Summary uses two aggregate queries:

- counts grouped by status
- counts grouped by reason

Return zeroes for missing statuses.

Register the admin router in `app.main` with prefix `/api/v1/admin` and tag
`admin`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && uv run pytest tests/test_reports.py -q`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/reports apps/api/app/main.py apps/api/tests/test_reports.py
git commit -m "feat(reports): add admin report read API"
```

---

### Task 4: Admin report resolution API

**Files:**
- Create: `apps/api/app/modules/pois/cache.py`
- Modify: `apps/api/app/modules/ingestion/router.py`
- Modify: `apps/api/app/modules/reports/schemas.py`
- Modify: `apps/api/app/modules/reports/service.py`
- Modify: `apps/api/app/modules/reports/router.py`
- Modify: `apps/api/tests/test_reports.py`

**Interfaces:**
- Produces: `PoiReportResolveRequest` with `action`, `admin_note`, `lon`, `lat`.
- Produces: `async def resolve_report(session, *, report_id: int, admin: User, payload: PoiReportResolveRequest) -> ReportRecord`.
- Produces: `async def invalidate_poi_cache() -> None` in `app.modules.pois.cache`.
- Produces: `PATCH /api/v1/admin/reports/{id}` returning the full detail shape.

- [ ] **Step 1: Write the failing resolution tests**

Cover each action. Use a temporary POI for any test that moves or hides a
POI, so the seeded POIs stay untouched:

```python
from geoalchemy2.elements import WKTElement
from app.modules.pois.models import Poi

async def _make_poi(db_session, suffix: str, lon=14.4, lat=50.0) -> int:
    poi = Poi(
        category_id=1,
        slug=f"test-report-{suffix}",
        name=f"Test report POI {suffix}",
        geom=WKTElement(f"POINT({lon} {lat})", srid=4326),
        source="manual",
        source_id=f"test:report:{suffix}",
        confidence="high",
        status="published",
    )
    db_session.add(poi)
    await db_session.commit()
    await db_session.refresh(poi)
    return poi.id

async def _delete_poi(db_session, poi_id: int) -> None:
    from sqlalchemy import text
    await db_session.execute(text("delete from pois where id=:id"), {"id": poi_id})
    await db_session.commit()

async def test_apply_suggestion_moves_poi_and_resolves(client, db_session):
    access = await _make_admin(client, db_session, "admin_apply@example.com")
    headers = {"Authorization": f"Bearer {access}"}
    poi_id = await _make_poi(db_session, "apply")
    created = await client.post(f"/api/v1/pois/{poi_id}/reports", headers=headers, json={
        "reason": "misplaced", "suggested_lon": 14.41, "suggested_lat": 50.0,
    })
    report_id = created.json()["id"]
    r = await client.patch(f"/api/v1/admin/reports/{report_id}", headers=headers, json={"action": "apply_suggestion"})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "resolved"
    assert r.json()["resolution"] == "location_updated"
    poi = await client.get(f"/api/v1/pois/{poi_id}")
    assert poi.json()["geometry"]["coordinates"] == [14.41, 50.0]
    await _delete_poi(db_session, poi_id)

async def test_hide_poi_resolves_other_open_reports(client, db_session):
    access = await _make_admin(client, db_session, "admin_hide@example.com")
    headers = {"Authorization": f"Bearer {access}"}
    poi_id = await _make_poi(db_session, "hide")
    access_a, _ = await _register_and_login(client, prefix="hide_a")
    access_b, _ = await _register_and_login(client, prefix="hide_b")
    first = await client.post(f"/api/v1/pois/{poi_id}/reports", headers={"Authorization": f"Bearer {access_a}"}, json={"reason": "misplaced"})
    second = await client.post(f"/api/v1/pois/{poi_id}/reports", headers={"Authorization": f"Bearer {access_b}"}, json={"reason": "inaccessible"})
    r = await client.patch(f"/api/v1/admin/reports/{first.json()['id']}", headers=headers, json={"action": "hide_poi"})
    assert r.status_code == 200
    other = await client.get(f"/api/v1/admin/reports/{second.json()['id']}", headers=headers)
    assert other.json()["status"] == "resolved"
    assert other.json()["resolution"] == "poi_hidden"
    await _delete_poi(db_session, poi_id)

async def test_resolve_closed_report_returns_409(client, db_session):
    access = await _make_admin(client, db_session, "admin_closed@example.com")
    headers = {"Authorization": f"Bearer {access}"}
    poi_id = await _make_poi(db_session, "closed")
    created = await client.post(f"/api/v1/pois/{poi_id}/reports", headers=headers, json={"reason": "other", "comment": "x"})
    report_id = created.json()["id"]
    first = await client.patch(f"/api/v1/admin/reports/{report_id}", headers=headers, json={"action": "dismiss"})
    assert first.status_code == 200
    second = await client.patch(f"/api/v1/admin/reports/{report_id}", headers=headers, json={"action": "dismiss"})
    assert second.status_code == 409
    await _delete_poi(db_session, poi_id)

async def test_move_requires_coordinates(client, db_session):
    access = await _make_admin(client, db_session, "admin_move@example.com")
    headers = {"Authorization": f"Bearer {access}"}
    poi_id = await _make_poi(db_session, "move")
    created = await client.post(f"/api/v1/pois/{poi_id}/reports", headers=headers, json={"reason": "misplaced"})
    r = await client.patch(f"/api/v1/admin/reports/{created.json()['id']}", headers=headers, json={"action": "move_poi"})
    assert r.status_code == 422
    await _delete_poi(db_session, poi_id)
```

Add tests for `resolve` (no POI change, resolution `no_change`), `dismiss`
(status dismissed, resolution `invalid`), and sibling `misplaced` auto-resolve
on `move_poi` while an `inaccessible` sibling stays open.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd apps/api && uv run pytest tests/test_reports.py -q`  
Expected: FAIL with 404 or 405.

- [ ] **Step 3: Extract cache invalidation and implement resolution**

Move `_invalidate_poi_cache` from `ingestion/router.py` into
`app/modules/pois/cache.py` as `invalidate_poi_cache`. Update ingestion calls.
The helper keeps the current memory clear plus Redis scan/delete behavior.

`resolve_report`:

- Load the report with `with_for_update()`. 404 when missing.
- 409 when status is not `open`.
- Validate action payload. 422 when `apply_suggestion` has no suggestion or
  `move_poi` lacks lon/lat.
- For `apply_suggestion`, read the target point with
  `to_shape(report.suggested_geom)` and use its `x` and `y`.
- Update POI geometry with
  `ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography` for move actions.
- Set report status, resolution, admin note, resolver id, and `resolved_at`.
- Update sibling rows as specified in the spec:
  - move actions resolve other open `misplaced` reports with
    `location_updated`
  - hide resolves every other open report with `poi_hidden`
  - note `Auto-resolved by report #<id>`
- Commit once, then return the fresh `ReportRecord`.

Router calls `invalidate_poi_cache()` after a successful move or hide and
writes `admin_service.log_admin_action` with `report.resolve` or
`report.dismiss` plus before/after values.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd apps/api && uv run pytest tests/test_reports.py -q`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/pois/cache.py apps/api/app/modules/ingestion/router.py apps/api/app/modules/reports apps/api/tests/test_reports.py
git commit -m "feat(reports): add admin report resolution"
```

---

### Task 5: Shared report contracts, web API client, and i18n

**Files:**
- Modify: `packages/shared/src/schemas.ts`
- Modify: `packages/shared/src/schemas.test.ts` if it exists, otherwise create `packages/shared/src/reports.test.ts`
- Modify: `apps/web/src/lib/api.ts`
- Modify: `packages/shared/src/i18n/en.ts`
- Modify: `packages/shared/src/i18n/cs.ts`

**Interfaces:**
- Produces: `PoiReportReasonSchema`, `PoiReportStatusSchema`, `PoiReportResolutionSchema`, `PoiReportCreateSchema`, `SuggestedPointSchema`.
- Produces: `createPoiReport`, `listAdminReports`, `getAdminReport`, `getAdminReportSummary`, `resolveAdminReport` in `apps/web/src/lib/api.ts`.
- Produces: report i18n keys used by both clients and the admin page.

- [ ] **Step 1: Write the failing shared schema tests**

```ts
import { describe, expect, it } from "vitest";
import { PoiReportCreateSchema } from "./schemas";

describe("PoiReportCreateSchema", () => {
  it("requires a comment for other", () => {
    expect(PoiReportCreateSchema.safeParse({ reason: "other", comment: "  " }).success).toBe(false);
  });
  it("rejects suggested coordinates outside misplaced", () => {
    expect(PoiReportCreateSchema.safeParse({
      reason: "inaccessible", suggested_lon: 14.4, suggested_lat: 50,
    }).success).toBe(false);
  });
  it("accepts a misplaced report with a suggestion", () => {
    expect(PoiReportCreateSchema.safeParse({
      reason: "misplaced", suggested_lon: 14.4, suggested_lat: 50,
    }).success).toBe(true);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @su-tu/shared test`  
Expected: FAIL because the schema export is missing.

- [ ] **Step 3: Implement shared schemas and web client**

Add the schemas with `superRefine` for the comment and suggestion rules.
Export inferred types.

Web client functions:

```ts
export async function createPoiReport(poiId: number, input: CreatePoiReportInput): Promise<PoiReport>
export async function listAdminReports(params: AdminReportListParams): Promise<AdminReportListResponse>
export async function getAdminReport(id: number): Promise<AdminReportDetail>
export async function getAdminReportSummary(): Promise<AdminReportSummary>
export async function resolveAdminReport(id: number, input: ResolveReportInput): Promise<AdminReportDetail>
```

All use `apiFetch`, encode query params with `URLSearchParams`, and throw an
error containing the status and a body slice on failure. Add report types with
`suggested: {lon, lat} | null`, reporter, POI summary, and timestamps.

Add i18n keys for report action, reasons, comment placeholder, pick prompt,
submit states, login prompt, admin report section, filters, actions, and
success/error messages in both `en.ts` and `cs.ts`.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/shared test
pnpm --filter @su-tu/web typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/shared/src apps/web/src/lib/api.ts
git commit -m "feat(reports): add shared report contracts and web client"
```

---

### Task 6: Web report flow and map pick mode

**Files:**
- Create: `apps/web/src/components/ReportPoiDialog.tsx`
- Modify: `apps/web/src/components/BottomSheet.tsx`
- Modify: `apps/web/src/components/MapView.tsx`
- Modify: `apps/web/src/routes/MapPage.tsx`
- Modify: `apps/web/src/index.css`
- Create: `apps/web/src/routes/ReportFlow.test.ts`

**Interfaces:**
- Produces: `ReportPoiDialog` props `{ poi, suggested, onSuggestedChange, onRequestPick, onClose, onSubmitted }`.
- Produces: `MapView` props `pickMode?: boolean`, `suggestedPoint?: {lon: number; lat: number} | null`, `onMapPick?: (lon: number, lat: number) => void`.
- Produces: `BottomSheet` prop `onReport?: (poi: PoiFeature) => void`.

- [ ] **Step 1: Write the failing UI tests**

Use the existing source-inspection plus API mock style:

```ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { createPoiReport } from "../lib/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = (p: string) => fs.readFileSync(path.join(here, "..", p), "utf8");

describe("web report flow", () => {
  it("has a report action and dialog test ids", () => {
    expect(source("components/BottomSheet.tsx")).toContain("report-button");
    expect(source("components/ReportPoiDialog.tsx")).toContain("report-dialog");
    expect(source("components/ReportPoiDialog.tsx")).toContain("report-reason-misplaced");
    expect(source("components/ReportPoiDialog.tsx")).toContain("report-comment");
    expect(source("components/ReportPoiDialog.tsx")).toContain("report-pick");
  });

  it("has map pick mode and suggested pin", () => {
    expect(source("components/MapView.tsx")).toContain("pickMode");
    expect(source("components/MapView.tsx")).toContain("suggested-pin");
    expect(source("routes/MapPage.tsx")).toContain("report-pick-banner");
  });

  it("posts a report", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      id: 1, poi_id: 2, reason: "misplaced", status: "open", suggested: { lon: 14.4, lat: 50 },
    }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    await createPoiReport(2, { reason: "misplaced", suggested_lon: 14.4, suggested_lat: 50 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @su-tu/web test -- src/routes/ReportFlow.test.ts`  
Expected: FAIL because the files and props are missing.

- [ ] **Step 3: Implement the dialog, map pick, and wiring**

`ReportPoiDialog`:

- Modal with reason radio group, comment textarea, inline validation.
- Shows a login prompt when `isAuthenticated()` is false.
- Misplaced reveals suggested coordinates and the pick button.
- Submit calls `createPoiReport` and shows success; closes on success.
- Data test ids: `report-dialog`, `report-reason-misplaced`, `report-comment`, `report-pick`, `report-clear-suggestion`, `report-submit`, `report-status`.

`MapPage` state:

- `reportPoi`, `reportSuggestion`, `reportPickMode`.
- `onReport` from BottomSheet opens the dialog.
- `onRequestPick` hides the dialog and enables pick mode.
- Banner with `report-pick-banner` and a cancel button.
- `onMapPick` stores the suggestion, disables pick mode, reopens the dialog.

`MapView`:

- When `pickMode` is true, set the canvas cursor to crosshair and call
  `onMapPick(lng, lat)` on map click.
- Add or update a `maplibregl.Marker` with class `suggested-pin` for
  `suggestedPoint`; remove it when null.

`BottomSheet` adds a `report-button`.

CSS: modal overlay, report form, banner, suggested pin.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/web test
pnpm --filter @su-tu/web typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components apps/web/src/routes/MapPage.tsx apps/web/src/routes/ReportFlow.test.ts apps/web/src/index.css
git commit -m "feat(reports): add web report flow and map pick"
```

---

### Task 7: Web admin reports dashboard

**Files:**
- Modify: `apps/web/src/routes/AdminPage.tsx`
- Modify: `apps/web/src/routes/AdminPage.test.tsx`
- Create: `apps/web/src/routes/AdminReports.test.ts`
- Modify: `packages/shared/src/i18n/en.ts`
- Modify: `packages/shared/src/i18n/cs.ts`

**Interfaces:**
- Consumes: web report API functions from Task 5.
- Produces: admin reports section with summary, filters, list, detail, and actions.

- [ ] **Step 1: Write the failing admin tests**

```ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { listAdminReports, resolveAdminReport } from "../lib/api";

const here = path.dirname(fileURLToPath(import.meta.url));
const pageSrc = fs.readFileSync(path.join(here, "AdminPage.tsx"), "utf8");

describe("admin reports", () => {
  it("has the report section and test ids", () => {
    expect(pageSrc).toContain("admin-reports-section");
    expect(pageSrc).toContain("admin-report-summary");
    expect(pageSrc).toContain("admin-report-row-");
    expect(pageSrc).toContain("admin-report-apply");
    expect(pageSrc).toContain("admin-report-hide");
    expect(pageSrc).toContain("admin-report-dismiss");
  });

  it("lists reports with filters", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(String(url)).toContain("/admin/reports");
      expect(String(url)).toContain("status=open");
      return new Response(JSON.stringify({ items: [], total: 0, limit: 50, offset: 0 }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    await listAdminReports({ status: "open" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("resolves a report", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(String(url)).toContain("/admin/reports/7");
      expect(init?.method).toBe("PATCH");
      expect(String(init?.body)).toContain("apply_suggestion");
      return new Response(JSON.stringify({ id: 7, status: "resolved" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    await resolveAdminReport(7, { action: "apply_suggestion" });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @su-tu/web test -- src/routes/AdminReports.test.ts`  
Expected: FAIL because the section and API functions are missing.

- [ ] **Step 3: Implement the admin reports section**

Load reports and summary when the user is admin. Add:

- Summary counts: open, resolved, dismissed, by reason.
- Filters: status select with `all`, reason select, POI id input, refresh.
- List rows with data test id `admin-report-row-{id}` and POI name, reason,
  comment, reporter, current coords, suggested coords, created time.
- Selecting a row shows a detail panel with move inputs prefilled from the
  suggestion or current POI coordinates.
- Buttons: Apply suggestion, Move, Hide POI, Resolve, Dismiss. Disable apply
  when no suggestion, disable move when inputs are invalid.
- On success refresh list and summary and show a status line.
- On error show the problem detail.

Add all labels to both i18n dictionaries.

- [ ] **Step 4: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/web test
pnpm --filter @su-tu/web typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/routes/AdminPage.tsx apps/web/src/routes/AdminPage.test.tsx apps/web/src/routes/AdminReports.test.ts packages/shared/src/i18n
git commit -m "feat(reports): add web admin reports dashboard"
```

---

### Task 8: Mobile report flow and map pick mode

**Files:**
- Modify: `apps/mobile/src/lib/api.ts`
- Modify: `apps/mobile/src/lib/leafletMap.ts`
- Modify: `apps/mobile/src/screens/MapScreen.tsx`
- Create: `apps/mobile/test/report-api.test.js`
- Create: `apps/mobile/test/report-flow.test.js`
- Modify: `packages/shared/src/i18n/en.ts`
- Modify: `packages/shared/src/i18n/cs.ts`

**Interfaces:**
- Produces: `createPoiReport` and report types in `apps/mobile/src/lib/api.ts`.
- Produces: `LeafletMessage` variant `{type: "pick"; lat: number; lon: number}`.
- Produces: `LeafletUpdate` fields `pickMode?: boolean`, `suggested?: {lat: number; lon: number} | null`.
- Produces: `leafletPickModeScript(enabled: boolean): string`.

- [ ] **Step 1: Write the failing mobile tests**

`report-api.test.js`:

```js
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const apiPath = path.join(process.cwd(), "src/lib/api.ts");
const src = fs.readFileSync(apiPath, "utf8");

describe("mobile report API", () => {
  it("has createPoiReport posting to the report endpoint", () => {
    assert.ok(src.includes("createPoiReport"));
    assert.ok(src.includes("/reports"));
    assert.ok(src.includes("POST"));
  });
  it("has report reason and suggestion types", () => {
    assert.ok(src.includes("misplaced"));
    assert.ok(src.includes("inaccessible"));
    assert.ok(src.includes("suggested_lon"));
  });
});
```

`report-flow.test.js` asserts `MapScreen.tsx` contains `report-button`,
`report-dialog`, `report-pick`, `report-clear-suggestion`, `report-reason-`,
`report-comment`, `report-submit`, and that `leafletMap.ts` contains
`pickMode`, `type: "pick"`, and `leafletPickModeScript`.

Add a pure test for `parseLeafletMessage` accepting a pick message if the
function is exported.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @su-tu/mobile test`  
Expected: FAIL because the report API and UI strings are missing.

- [ ] **Step 3: Implement mobile API and Leaflet pick**

`createPoiReport(poiId, input)`:

- POST `${API_BASE}/pois/${poiId}/reports`.
- Use the stored bearer token and shared JSON headers.
- Parse RFC 7807 errors into a `ReportApiError` with status, code, detail, and
  retryAfter.

Leaflet:

- Add a `suggestedLayer`.
- `updateMap` draws a distinct suggested marker when `payload.suggested`.
- `window.setPickMode(enabled)` toggles a crosshair cursor and a pick flag.
- Map click posts `{type: "pick", lat, lng}` when pick mode is on, else the
  existing dismiss message.
- `leafletPickModeScript` calls `window.setPickMode`.

- [ ] **Step 4: Implement the mobile report modal**

MapScreen state: `reportOpen`, `reportReason`, `reportComment`,
`reportSuggested`, `pickMode`, `reportSubmitting`, `reportStatus`.

- Add a Report button in the detail card with testID `report-button`.
- Modal with testID `report-dialog`, reason chips with testIDs
  `report-reason-misplaced`, `report-reason-inaccessible`,
  `report-reason-other`, a comment `TextInput` testID `report-comment`, and
  submit testID `report-submit`.
- Misplaced shows the suggested point and a pick button testID `report-pick`.
  A clear button testID `report-clear-suggestion` removes it.
- Pick mode hides the modal, shows a banner, and sends
  `leafletPickModeScript(true)`.
- On a `pick` message, store the point, exit pick mode, send
  `leafletPickModeScript(false)`, and reopen the modal.
- Cancel clears the suggested point.
- Submit calls `createPoiReport`, shows success, and closes. On 401 show the
  login hint. On other errors keep the form values and show the detail.
- Include the selected POI's current coords in the modal.

- [ ] **Step 5: Run tests and typecheck**

Run:

```bash
pnpm --filter @su-tu/mobile test
pnpm --filter @su-tu/mobile typecheck
```

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/mobile/src/lib/api.ts apps/mobile/src/lib/leafletMap.ts apps/mobile/src/screens/MapScreen.tsx apps/mobile/test/report-api.test.js apps/mobile/test/report-flow.test.js packages/shared/src/i18n
git commit -m "feat(reports): add mobile report flow and map pick"
```

---

### Task 9: Design doc, verification, and rollout

**Files:**
- Modify: `docs/design.md` sections 13.1, 14, and 21
- Modify: `docs/superpowers/specs/2026-12-10-poi-reports-design.md` status
- No product code changes

**Interfaces:**
- Consumes: all previous tasks.

- [ ] **Step 1: Update the design source of truth**

Add the report endpoints to `docs/design.md` §13.1:

```
Reports:
  POST /pois/{id}/reports       {reason, comment, suggested_lon, suggested_lat}
  GET  /admin/reports?status=&reason=&poi_id=&created_after=&updated_after=
  GET  /admin/reports/{id}
  GET  /admin/reports/summary
  PATCH /admin/reports/{id}     {action, admin_note, lon, lat}
```

Add `poi_reports` to the §14 DDL sketch with the same columns and constraints
as the migration.

Add a §21 decision log row dated 2026-12-10: dedicated report table, auth
required, one open report per user and POI, admin JWT for agents, admin
resolution actions, sibling auto-resolution rules.

Set the spec status to `approved` and note the implementation plan path.

- [ ] **Step 2: Run the full API checks**

Run:

```bash
cd apps/api
DATABASE_URL="$TEST_DATABASE_URL" uv run alembic upgrade head
uv run ruff check .
uv run mypy app
uv run pytest -q
```

Expected: ruff and mypy clean, all tests pass.

- [ ] **Step 3: Run the full JS checks**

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

- [ ] **Step 4: Verify the migration on a fresh database**

Create an empty PostGIS database, run `alembic upgrade head`, then run the API
report tests against it. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add docs/design.md docs/superpowers/specs/2026-12-10-poi-reports-design.md
git commit -m "docs(reports): record poi reports design and API"
```
