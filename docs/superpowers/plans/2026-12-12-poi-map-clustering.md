# Server-side POI Map Clustering Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the full-dataset POI download with a viewport-driven `GET /pois/map` endpoint that returns server-side clusters at wide zooms and individual POIs at close zooms, and move search, list, and profile history off the full load.

**Architecture:** One aggregated map read endpoint backed by a bbox-filtered grid group-by. The web map consumes clusters or points depending on the server's `mode`. Search uses `/pois` with debounce and `unaccent`. The list uses `/pois/near`. Profile history names come from `/visits/me`. `fetchAllPois` and the client supercluster path are deleted.

**Tech Stack:** FastAPI, SQLAlchemy 2.0 async, Postgres 16 + PostGIS, Redis cache with in-memory fallback, React 18, TanStack Query, MapLibre GL, Vitest, pytest + httpx.

**Spec:** `docs/superpowers/specs/2026-12-12-poi-map-clustering-design.md`

## Global Constraints

- Czechia-only product scope and hobby scale. Do not add global-scale infrastructure.
- No new npm or Python dependencies. Removing `supercluster` from `apps/web/package.json` is allowed and required in Task 11.
- No em dashes anywhere. Use hyphens.
- Use `problem_response` for RFC 7807 errors.
- Keep the 5 minute Redis cache plus in-memory fallback for anonymous POI reads.
- Keep `/pois` and `/pois/near` backward compatible. `collected` and optional auth are additive.
- Do not change mobile code.
- Every API change gets pytest + httpx coverage. Every web change gets Vitest coverage.
- Commit each task separately with a conventional message.
- The only lockfile change is the `supercluster` removal, which adds no new versions.

## Review Focus

Each line gets a test in the task noted:

1. World view or a bbox far larger than Czechia must return clusters, not 422. `Task 2`.
2. Search terms containing `%`, `_`, or `\` must be literal, not SQL wildcards. `Task 5`.
3. A POI exactly on the bbox max edge must be included and clamped into the last cell. `Task 2`.
4. A deep link `?poi=<id>` outside the viewport must resolve from the fetched POI. `Task 7` and `Task 9`.
5. An expired token on a `collected` request must return 401. `Task 3`.

## File Structure

Backend:

- `apps/api/app/modules/auth/dependencies.py`: optional current user.
- `apps/api/app/modules/pois/service.py`: bbox cap option, shared filters, collected filter, unaccent search, `list_pois_map`.
- `apps/api/app/modules/pois/router.py`: `GET /pois/map`, `collected` on `/pois` and `/pois/near`, cache policy.
- `apps/api/app/modules/visits/router.py`: history rows with POI name and category slug.
- `apps/api/alembic/versions/008_search_unaccent.py`: `unaccent` extension.
- `apps/api/app/core/seed.py`: `unaccent` in local seed setup.
- `apps/api/tests/test_pois_map.py`, `test_pois.py`, `test_visits.py`: coverage.

Web:

- `apps/web/src/lib/api.ts`: map types, `fetchPoiMap`, `fetchPoisNear`, `collected`, visit fields.
- `apps/web/src/hooks/useDebouncedValue.ts`, `useMapPois.ts`, `usePoiSearch.ts`, `usePoiList.ts`, `usePoiById.ts`.
- `apps/web/src/lib/mapItems.ts`: `MapItem`, `mapResponseToItems`, `resolveSelectedPoi`.
- `apps/web/src/components/MapView.tsx`: render server items, no supercluster.
- `apps/web/src/routes/MapPage.tsx`: new data flow and deep links.
- `apps/web/src/routes/ProfilePage.tsx`: history from visits.
- `apps/web/src/lib/clustering.ts`: `buildVisitHistory` prefers `visit.poi_name`; supercluster wrappers removed.
- `apps/web/src/components/FilterBar.tsx`: shared `CollectedFilter`.
- New and updated Vitest files listed per task.
- Delete `apps/web/src/hooks/usePois.ts` and `apps/web/src/lib/fetchAllPois.test.ts`.

Docs:

- `docs/design.md` sections 6.5, 10, 13.1, 13.3, 21.

---

### Task 1: Bbox parser with an optional maximum cap

**Files:**
- Modify: `apps/api/app/modules/pois/service.py:38-69`
- Test: `apps/api/tests/test_pois.py`

**Interfaces:**
- Produces: `parse_bbox(bbox: str, *, max_deg: float | None = 2.0) -> tuple[float, float, float, float]`. `max_deg=None` skips the width and height cap while keeping range and ordering validation.

- [ ] **Step 1: Write the failing test**

```python
async def test_parse_bbox_optional_cap():
    from app.modules.pois.service import parse_bbox

    with pytest.raises(ValueError, match="too large"):
        parse_bbox("12.0,48.5,19.0,51.2")

    assert parse_bbox("12.0,48.5,19.0,51.2", max_deg=None) == (
        12.0, 48.5, 19.0, 51.2,
    )

    with pytest.raises(ValueError, match="minLon"):
        parse_bbox("19.0,48.5,12.0,51.2", max_deg=None)
```

- [ ] **Step 2: Run it to fail**

Run: `cd apps/api && uv run pytest tests/test_pois.py::test_parse_bbox_optional_cap -v`

Expected: FAIL with `TypeError: parse_bbox() got an unexpected keyword argument 'max_deg'`.

- [ ] **Step 3: Add the parameter**

Change the signature and make the width and height check conditional on `max_deg is not None`. Keep the existing range and ordering checks unchanged.

- [ ] **Step 4: Run it to pass**

Run: `cd apps/api && uv run pytest tests/test_pois.py::test_parse_bbox_optional_cap tests/test_pois.py::test_pois_bbox_too_large -v`

Expected: PASS for both. `/pois` keeps its 2 degree behavior.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/pois/service.py apps/api/tests/test_pois.py
git commit -m "feat(api): allow bbox parsing without the 2 degree cap (§13.3)"
```

---

### Task 2: `GET /pois/map` with points and clusters modes

**Files:**
- Modify: `apps/api/app/modules/pois/service.py`
- Modify: `apps/api/app/modules/pois/router.py:124-178`
- Test: `apps/api/tests/test_pois_map.py` (create)

**Interfaces:**
- Consumes: `parse_bbox(..., max_deg=None)`, `_poi_to_feature`, `_category_base_points`, `list_categories`.
- Produces:
  - `MAP_POINT_LIMIT = 1000`, `MAP_CLUSTER_CELLS = 24`, `MAP_POINT_ZOOM = 14`
  - `async def list_pois_map(session, *, bbox, zoom, category_slug=None, status="published", collected="all", user_id=None) -> dict[str, Any]`
  - `GET /api/v1/pois/map -> {type, mode, features, total, bbox, zoom, truncated}`

- [ ] **Step 1: Write the failing tests**

Create `apps/api/tests/test_pois_map.py`:

```python
import pytest
from httpx import AsyncClient
from app.modules.pois import service as pois_service

pytestmark = pytest.mark.asyncio


async def clear_cache():
    try:
        from app.core.redis import redis_client
        await redis_client.flushdb()
    except Exception:
        pass
    from app.modules.pois.router import _memory_cache_clear
    _memory_cache_clear()


async def test_map_czechia_returns_clusters(client: AsyncClient, monkeypatch):
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 2)
    r = await client.get(
        "/api/v1/pois/map", params={"bbox": "12.0,48.5,19.0,51.2", "zoom": 7}
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "clusters"
    assert j["total"] == 5
    assert len(j["features"]) <= 576
    assert sum(f["properties"]["count"] for f in j["features"]) == 5
    for f in j["features"]:
        assert f["properties"]["cluster"] is True
        assert sum(f["properties"]["category_counts"].values()) == f["properties"]["count"]


async def test_map_small_bbox_returns_points(client: AsyncClient):
    await clear_cache()
    r = await client.get(
        "/api/v1/pois/map", params={"bbox": "14.38,49.98,14.42,50.01", "zoom": 15}
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "points"
    assert j["truncated"] is False
    assert any(f["properties"]["name"] == "Soutok Vltavy a Berounky" for f in j["features"])
    assert "points_value" in j["features"][0]["properties"]


async def test_map_world_view_does_not_422(client: AsyncClient, monkeypatch):
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 2)
    r = await client.get(
        "/api/v1/pois/map", params={"bbox": "-180,-85,180,85", "zoom": 2}
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "clusters"
    assert j["total"] == 5


async def test_map_points_mode_truncates(client: AsyncClient, monkeypatch):
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 1)
    r = await client.get(
        "/api/v1/pois/map", params={"bbox": "12.0,48.5,19.0,51.2", "zoom": 15}
    )
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["mode"] == "points"
    assert j["total"] == 5
    assert len(j["features"]) == 1
    assert j["truncated"] is True


async def test_map_validation(client: AsyncClient):
    for params in (
        {"bbox": "bad", "zoom": 7},
        {"bbox": "12,48,19,51", "zoom": -1},
        {"bbox": "12,48,19,51", "zoom": 23},
        {"bbox": "19,48,12,51", "zoom": 7},
    ):
        r = await client.get("/api/v1/pois/map", params=params)
        assert r.status_code == 422, (params, r.text)
        assert r.json()["code"] == "VALIDATION_ERROR"
```

- [ ] **Step 2: Run them to fail**

Run: `cd apps/api && uv run pytest tests/test_pois_map.py -v`

Expected: 404 for `/api/v1/pois/map`.

- [ ] **Step 3: Implement `list_pois_map`**

Add the constants. Compute:

1. `parse_bbox(bbox, max_deg=None)`.
2. The same status and category filters as `list_pois`. For this task, ignore `collected`.
3. `total` with `select(func.count()).select_from(Poi).where(and_(*filters))`.
4. `mode = "points" if zoom >= MAP_POINT_ZOOM or total <= MAP_POINT_LIMIT else "clusters"`.
5. Points: fetch up to `MAP_POINT_LIMIT` ordered by id. Load categories into a map and serialize each POI with `_poi_to_feature`, passing the category slug and `_category_base_points` as `list_pois` does. Set `truncated = total > MAP_POINT_LIMIT`.
6. Clusters:
   - `cell = max(width, height) / MAP_CLUSTER_CELLS`.
   - Compute `gx = floor((ST_X(geom::geometry) - min_lon) / cell)` and `gy` similarly, clamped to `0..23` with `least` and `greatest`.
   - Group by `gx`, `gy`, and `Category.slug`. Select `gx`, `gy`, slug, `count(*)`.
   - Merge rows in Python into `{count, category_counts}`.
   - Coordinate is `min_lon + (gx + 0.5) * cell`, `min_lat + (gy + 0.5) * cell`.
   - Properties: `{cell_id: f"{gx}:{gy}", cluster: True, count, category_counts}`.
   - `truncated = False`.
7. Return the response dict.

Keep the bbox predicate as `ST_Intersects(Poi.geom, ST_GeogFromText(wkt))` for normal viewports so the GIST index is used. For world-sized bboxes where the geography ring orientation is ambiguous (`width >= 180` or `height >= 90`), skip the bbox predicate entirely. The dataset is CZ-only and the aggregate over 27k rows is cheap, so a world view must return all published POIs instead of an empty result.

- [ ] **Step 4: Add the router endpoint**

Add `@router.get("/pois/map")` before `/pois/{poi_id}`. Validate `status`, use the cache helpers with prefix `pois:map`, and return 422 for `ValueError`. The route takes `bbox` and `zoom` as required query params plus optional `category` and `status`.

- [ ] **Step 5: Run the tests**

Run: `cd apps/api && uv run pytest tests/test_pois_map.py -v`

Expected: PASS.

- [ ] **Step 6: Add the merge and max-edge test**

Add:

```python
async def test_map_cluster_merges_and_clamps_max_edge(
    client: AsyncClient, db_session, monkeypatch
):
    from sqlalchemy import text
    await clear_cache()
    monkeypatch.setattr(pois_service, "MAP_POINT_LIMIT", 1)
    await db_session.execute(text("""
        INSERT INTO pois (category_id, name, geom, source, confidence, status)
        VALUES
          (1,'edge-a',ST_SetSRID(ST_MakePoint(14.00000,50.00000),4326)::geography,'test','high','published'),
          (1,'edge-b',ST_SetSRID(ST_MakePoint(14.00001,50.00001),4326)::geography,'test','high','published'),
          (1,'edge-max',ST_SetSRID(ST_MakePoint(14.00020,50.00020),4326)::geography,'test','high','published')
    """))
    await db_session.commit()
    try:
        r = await client.get(
            "/api/v1/pois/map",
            params={"bbox": "13.999,49.999,14.0002,50.0002", "zoom": 7},
        )
        j = r.json()
        assert r.status_code == 200, r.text
        assert j["mode"] == "clusters"
        assert sum(f["properties"]["count"] for f in j["features"]) >= 3
        assert any(f["properties"]["count"] >= 2 for f in j["features"])
        # The max-edge POI must be clamped into the last cell, not 24:24.
        assert any(f["properties"]["cell_id"] == "23:23" for f in j["features"])
        for f in j["features"]:
            gx, gy = (int(part) for part in f["properties"]["cell_id"].split(":"))
            assert 0 <= gx <= 23 and 0 <= gy <= 23
    finally:
        await db_session.execute(text("DELETE FROM pois WHERE name LIKE 'edge-%'"))
        await db_session.commit()
```

- [ ] **Step 7: Run it to pass**

Run: `cd apps/api && uv run pytest tests/test_pois_map.py -v`

Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add apps/api/app/modules/pois/service.py apps/api/app/modules/pois/router.py apps/api/tests/test_pois_map.py
git commit -m "feat(api): serve clustered and point POI map data (§10, §13.1)"
```

---

### Task 3: Collected filter on map, list, and search

**Files:**
- Modify: `apps/api/app/modules/auth/dependencies.py:14-48`
- Modify: `apps/api/app/modules/pois/service.py`
- Modify: `apps/api/app/modules/pois/router.py`
- Test: `apps/api/tests/test_pois_map.py`

**Interfaces:**
- Produces:
  - `async def get_optional_current_user(request, session=Depends(get_session)) -> User | None`
  - `collected` on `/pois`, `/pois/near`, `/pois/map` with `all|collected|not_collected`.
  - `list_pois_map` applies `collected` and `user_id`.

- [ ] **Step 1: Write the failing tests**

Add helpers and tests:

```python
import uuid
from sqlalchemy import text


async def _register_and_login(client: AsyncClient):
    email = f"map_{uuid.uuid4().hex[:8]}@example.com"
    r = await client.post("/api/v1/auth/register", json={
        "email": email, "password": "password123", "display_name": "MapTester"
    })
    assert r.status_code == 201, r.text
    r = await client.post("/api/v1/auth/login", json={
        "email": email, "password": "password123"
    })
    data = r.json()
    return data.get("access_token") or data.get("access"), email


async def _insert_visit_for_first_poi(db_session, email: str) -> int:
    user_id = (await db_session.execute(
        text("SELECT id FROM users WHERE email = :email"), {"email": email}
    )).scalar_one()
    poi_id = (await db_session.execute(
        text("SELECT id FROM pois ORDER BY id LIMIT 1")
    )).scalar_one()
    await db_session.execute(text(
        "INSERT INTO visits (user_id, poi_id, distance_m, is_verified) "
        "VALUES (:user_id, :poi_id, 1.0, true)"
    ), {"user_id": user_id, "poi_id": poi_id})
    await db_session.commit()
    return poi_id


async def test_collected_filter_on_map(client: AsyncClient, db_session):
    await clear_cache()
    access, email = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    poi_id = await _insert_visit_for_first_poi(db_session, email)
    params = {"bbox": "12.0,48.5,19.0,51.2", "zoom": 15}

    r = await client.get("/api/v1/pois/map", params={**params, "collected": "collected"}, headers=headers)
    assert [f["properties"]["id"] for f in r.json()["features"]] == [poi_id]

    r = await client.get("/api/v1/pois/map", params={**params, "collected": "not_collected"}, headers=headers)
    assert poi_id not in [f["properties"]["id"] for f in r.json()["features"]]


async def test_collected_anonymous_semantics(client: AsyncClient):
    await clear_cache()
    params = {"bbox": "14.38,49.98,14.42,50.01", "zoom": 15}
    r = await client.get("/api/v1/pois/map", params={**params, "collected": "collected"})
    assert r.json()["total"] == 0
    r = await client.get("/api/v1/pois/map", params={**params, "collected": "not_collected"})
    assert r.json()["total"] == 1


async def test_collected_invalid_token_returns_401(client: AsyncClient):
    r = await client.get(
        "/api/v1/pois/map",
        params={"bbox": "12,48,19,51", "zoom": 7, "collected": "collected"},
        headers={"Authorization": "Bearer not-a-real-token"},
    )
    assert r.status_code == 401
    assert r.json()["code"] == "UNAUTHORIZED"


async def test_collected_expired_token_returns_401(client: AsyncClient, monkeypatch):
    from jose import JWTError
    import app.modules.auth.dependencies as deps

    def raise_expired(_token: str):
        raise JWTError("expired")

    monkeypatch.setattr(deps, "decode_token", raise_expired)
    r = await client.get(
        "/api/v1/pois/map",
        params={"bbox": "12,48,19,51", "zoom": 7, "collected": "collected"},
        headers={"Authorization": "Bearer expired"},
    )
    assert r.status_code == 401
    assert r.json()["code"] == "UNAUTHORIZED"


async def test_map_cache_anonymous_miss_then_hit(client: AsyncClient):
    await clear_cache()
    params = {"bbox": "12.0,48.5,19.0,51.2", "zoom": 7}
    r1 = await client.get("/api/v1/pois/map", params=params)
    assert r1.headers.get("X-Cache") == "MISS"
    r2 = await client.get("/api/v1/pois/map", params=params)
    assert r2.headers.get("X-Cache") == "HIT"
    assert r1.json() == r2.json()


async def test_map_collected_bypasses_cache(client: AsyncClient, db_session):
    await clear_cache()
    access, email = await _register_and_login(client)
    await _insert_visit_for_first_poi(db_session, email)
    r = await client.get(
        "/api/v1/pois/map",
        params={"bbox": "12.0,48.5,19.0,51.2", "zoom": 15, "collected": "collected"},
        headers={"Authorization": f"Bearer {access}"},
    )
    assert r.status_code == 200
    assert r.headers.get("X-Cache") == "BYPASS"


async def test_collected_does_not_leak_between_users(client: AsyncClient, db_session):
    await clear_cache()
    access_a, email_a = await _register_and_login(client)
    access_b, _ = await _register_and_login(client)
    await _insert_visit_for_first_poi(db_session, email_a)
    params = {"bbox": "12.0,48.5,19.0,51.2", "zoom": 15, "collected": "collected"}
    a = await client.get(
        "/api/v1/pois/map", params=params, headers={"Authorization": f"Bearer {access_a}"}
    )
    b = await client.get(
        "/api/v1/pois/map", params=params, headers={"Authorization": f"Bearer {access_b}"}
    )
    assert a.json()["total"] == 1
    assert b.json()["total"] == 0
```

Add one assertion each for `/pois?collected=collected` and `/pois/near?...&collected=collected` returning only the visited POI.

- [ ] **Step 2: Run them to fail**

Run: `cd apps/api && uv run pytest tests/test_pois_map.py -v`

Expected: FAIL because `collected` is ignored.

- [ ] **Step 3: Add optional auth**

In `auth/dependencies.py`:

```python
async def get_optional_current_user(
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> User | None:
    if not request.headers.get("Authorization"):
        return None
    return await get_current_user(request, session)
```

- [ ] **Step 4: Add the filter helper**

In `pois/service.py`, import `exists`, `Visit`, and add:

```python
def _collected_filter(collected: str, user_id: int | None) -> Any | None:
    if collected == "all" or user_id is None:
        return None
    visit_exists = exists().where(
        Visit.user_id == user_id,
        Visit.poi_id == Poi.id,
        Visit.deleted_at.is_(None),
    )
    return visit_exists if collected == "collected" else ~visit_exists
```

Add `collected="all"` and `user_id=None` to `list_pois`, `list_pois_near`, and `list_pois_map`. Append the filter when not None.

- [ ] **Step 5: Wire the router**

For all three endpoints:

1. Add `collected` and `current_user: User | None = Depends(get_optional_current_user)`.
2. Validate `collected`. 422 otherwise.
3. No user and `collected == "collected"`: return the empty response immediately. Map returns `{type: "FeatureCollection", mode: "points", features: [], total: 0, bbox: bbox, zoom: zoom, truncated: False}`. `/pois` and `/pois/near` return empty collections with their `limit` and `offset`.
4. No user and `collected == "not_collected"`: pass `collected="all"`, `user_id=None`.
5. User and non-all: pass through with `user_id=current_user.id`.
6. Cache when `collected == "all"`, whether anonymous or authenticated. Bypass the cache when `collected != "all"` and a user is present. Return `X-Cache: BYPASS` for bypassed responses.

- [ ] **Step 6: Run the tests**

Run: `cd apps/api && uv run pytest tests/test_pois_map.py tests/test_pois.py -v`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add apps/api/app/modules/auth/dependencies.py apps/api/app/modules/pois/service.py apps/api/app/modules/pois/router.py apps/api/tests/test_pois_map.py
git commit -m "feat(api): filter POI reads by collected state (§13.1)"
```

---

### Task 4: Visit history includes POI name and category

**Files:**
- Modify: `apps/api/app/modules/visits/router.py:361-424`
- Test: `apps/api/tests/test_visits.py`

**Interfaces:**
- Produces: each history row gains `poi_name: str | None` and `poi_category_slug: str | None`.

- [ ] **Step 1: Write the failing test**

```python
async def test_visits_history_includes_poi_name_and_category(client: AsyncClient, db_session):
    access, _ = await _register_and_login(client)
    headers = {"Authorization": f"Bearer {access}"}
    ids = await _get_poi_ids(client, db_session)
    poi_id = ids["soutok-vltava-berounka"]
    payload = {
        "poi_id": poi_id, "lat": 49.99528, "lon": 14.40139, "accuracy": 5,
        "timestamp": _now_iso(), "client_uuid": str(uuid.uuid4()),
    }
    assert (await client.post("/api/v1/visits", json=payload, headers=headers)).status_code == 200
    row = (await client.get("/api/v1/visits/me", headers=headers)).json()[0]
    assert row["poi_name"] == "Soutok Vltavy a Berounky"
    assert row["poi_category_slug"] == "soutok"
```

- [ ] **Step 2: Run it to fail**

Run: `cd apps/api && uv run pytest tests/test_visits.py::test_visits_history_includes_poi_name_and_category -v`

Expected: FAIL with `KeyError: 'poi_name'`.

- [ ] **Step 3: Enrich the history rows**

In the history branch, after fetching visits, run one query joining `Poi` and `Category` for the distinct `poi_id` values. Add `poi_name` and `poi_category_slug` to each payload row. Skip the query when there are no visits. Do not change the `poi_id=` check branch.

- [ ] **Step 4: Run it to pass**

Run: `cd apps/api && uv run pytest tests/test_visits.py -v`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/app/modules/visits/router.py apps/api/tests/test_visits.py
git commit -m "feat(api): include POI name in visit history (§13.1)"
```

---

### Task 5: Diacritic-insensitive search with literal wildcards

**Files:**
- Create: `apps/api/alembic/versions/008_search_unaccent.py`
- Modify: `apps/api/app/core/seed.py:227-238`
- Modify: `apps/api/app/modules/pois/service.py` search blocks
- Test: `apps/api/tests/test_pois.py`

**Interfaces:**
- Produces: `_search_filter(search: str) -> Any` using `unaccent` and escaped `%`, `_`, `\`.

- [ ] **Step 1: Write the failing tests**

```python
async def test_pois_search_is_diacritic_insensitive(client: AsyncClient):
    await clear_cache()
    r = await client.get("/api/v1/pois?search=Melnicky")
    names = {f["properties"]["name"] for f in r.json()["features"]}
    assert "Soutok Labe a Vltavy" in names


async def test_pois_search_treats_wildcards_literally(client: AsyncClient):
    await clear_cache()
    assert (await client.get("/api/v1/pois?search=%25")).json()["total"] == 0
    assert (await client.get("/api/v1/pois?search=_")).json()["total"] == 0
    assert (await client.get("/api/v1/pois?search=%5C")).json()["total"] == 0
```

- [ ] **Step 2: Run them to fail**

Run: `cd apps/api && uv run pytest tests/test_pois.py::test_pois_search_is_diacritic_insensitive tests/test_pois.py::test_pois_search_treats_wildcards_literally -v`

Expected: diacritic test fails, wildcard test fails.

- [ ] **Step 3: Create the migration and seed setup**

Create `apps/api/alembic/versions/008_search_unaccent.py` with `revision = "008_search_unaccent"`, `down_revision = "007_invitations"`, `upgrade` running `CREATE EXTENSION IF NOT EXISTS unaccent`, and an empty `downgrade`. Add the same extension line to `app/core/seed.py` next to `pg_trgm`.

- [ ] **Step 4: Implement the search helper**

```python
def _escape_like(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _search_filter(search: str) -> Any:
    pattern = f"%{_escape_like(search.strip())}%"
    return or_(
        func.unaccent(Poi.name).ilike(func.unaccent(pattern), escape="\\"),
        func.unaccent(func.array_to_string(Poi.alt_names, ",")).ilike(
            func.unaccent(pattern), escape="\\"
        ),
    )
```

Replace the duplicated search block in `list_pois` and `list_pois_near` with `filters.append(_search_filter(s))`.

- [ ] **Step 5: Run the migration and tests**

Run:

```bash
cd apps/api
uv run alembic upgrade head
uv run pytest tests/test_pois.py -v
```

Expected: PASS, including the existing `Vltav` and `Mělnický` tests.

- [ ] **Step 6: Commit**

```bash
git add apps/api/alembic/versions/008_search_unaccent.py apps/api/app/core/seed.py apps/api/app/modules/pois/service.py apps/api/tests/test_pois.py
git commit -m "feat(api): unaccent POI search and escape wildcards (§13.3)"
```

---

### Task 6: Web API client for map, near, and collected search

**Files:**
- Modify: `apps/web/src/lib/api.ts:228-260`
- Create: `apps/web/src/lib/apiMap.test.ts`

**Interfaces:**
- Produces:
  - `CollectedFilter`, `PoiMapMode`, `PoiClusterProperties`, `PoiClusterFeature`, `PoiMapResponse`
  - `FetchPoiMapParams`, `fetchPoiMap`
  - `FetchPoisNearParams`, `fetchPoisNear`
  - `collected?: CollectedFilter` on `FetchPoisParams` and `fetchPois`

- [ ] **Step 1: Write the failing tests**

Create `apps/web/src/lib/apiMap.test.ts` with a `json()` helper and these assertions:

```ts
it("fetchPoiMap sends bbox/zoom and parses clusters", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    calls.push(String(url));
    return json({ type: "FeatureCollection", mode: "clusters", features: [],
      total: 0, bbox: "12,48,19,51", zoom: 7, truncated: false });
  }));
  const res = await fetchPoiMap({ bbox: "12,48,19,51", zoom: 7 });
  expect(res.mode).toBe("clusters");
  expect(calls[0]).toContain("/pois/map?");
  expect(calls[0]).toContain("bbox=12%2C48%2C19%2C51");
  expect(calls[0]).toContain("zoom=7");
  expect(calls[0]).toContain("status=published");
  expect(calls[0]).not.toContain("collected=");
});

it("fetchPoiMap sends collected when not all", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    calls.push(String(url));
    return json({ type: "FeatureCollection", mode: "points", features: [],
      total: 0, bbox: "12,48,19,51", zoom: 15, truncated: false });
  }));
  await fetchPoiMap({ bbox: "12,48,19,51", zoom: 15, collected: "not_collected" });
  expect(calls[0]).toContain("collected=not_collected");
});

it("fetchPoisNear sends radius and limit", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    calls.push(String(url));
    return json({ type: "FeatureCollection", features: [], total: 0, limit: 100, offset: 0 });
  }));
  await fetchPoisNear({ lat: 49.8, lon: 15.5, radiusM: 500000, limit: 100 });
  expect(calls[0]).toContain("/pois/near?");
  expect(calls[0]).toContain("radius_m=500000");
  expect(calls[0]).toContain("limit=100");
});

it("fetchPois sends collected for search", async () => {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    calls.push(String(url));
    return json({ type: "FeatureCollection", features: [], total: 0, limit: 100, offset: 0 });
  }));
  await fetchPois({ search: "vltava", collected: "collected", limit: 100 });
  expect(calls[0]).toContain("collected=collected");
});
```

- [ ] **Step 2: Run them to fail**

Run: `pnpm -C apps/web exec vitest run src/lib/apiMap.test.ts`

Expected: FAIL because the functions are not exported.

- [ ] **Step 3: Add the types and functions**

Add:

```ts
export type CollectedFilter = "all" | "collected" | "not_collected";
export type PoiMapMode = "points" | "clusters";
export type PoiClusterProperties = {
  cell_id: string; cluster: true; count: number;
  category_counts: Record<string, number>;
};
export type PoiClusterFeature = {
  type: "Feature"; geometry: { type: "Point"; coordinates: [number, number] };
  properties: PoiClusterProperties;
};
export type PoiMapResponse =
  | { type: "FeatureCollection"; mode: "points"; features: PoiFeature[];
      total: number; bbox: string; zoom: number; truncated: boolean }
  | { type: "FeatureCollection"; mode: "clusters"; features: PoiClusterFeature[];
      total: number; bbox: string; zoom: number; truncated: boolean };
```

Add `collected?: CollectedFilter` to `FetchPoisParams` and set it in `fetchPois` only when it is not `all` or null.

Add `FetchPoiMapParams` and `fetchPoiMap` building `/pois/map?bbox=&zoom=&status=published` plus optional `category` and `collected`. Throw `GET /pois/map failed <status>: <body>` on non-OK.

Add `FetchPoisNearParams` with `lat`, `lon`, `radiusM` default `500000`, optional `category`, `status`, `collected`, `limit`, `offset`, and `fetchPoisNear` building `/pois/near?lat=&lon=&radius_m=&limit=&offset=`.

Add `poi_name?: string | null` and `poi_category_slug?: string | null` to the `fetchMyVisits` return type.

- [ ] **Step 4: Run them to pass**

Run: `pnpm -C apps/web exec vitest run src/lib/apiMap.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/lib/api.ts apps/web/src/lib/apiMap.test.ts
git commit -m "feat(web): add POI map and near API clients (§13.1)"
```

---

### Task 7: Map hooks, debounce, item mapping, and deep-link resolution

**Files:**
- Create: `apps/web/src/hooks/useDebouncedValue.ts`, `useMapPois.ts`, `usePoiSearch.ts`, `usePoiList.ts`, `usePoiById.ts`
- Create: `apps/web/src/lib/mapItems.ts`
- Create: `apps/web/src/lib/mapItems.test.ts`
- Create: `apps/web/src/hooks/poisHooks.test.ts`

**Interfaces:**
- Produces:
  - `MapClusterItem`, `MapPoiItem`, `MapItem`
  - `mapResponseToItems(response: PoiMapResponse): MapItem[]`
  - `resolveSelectedPoi(poiId: number | null, items: MapItem[], fetched: PoiFeature | null | undefined): PoiFeature | null`
  - `useDebouncedValue<T>(value: T, delayMs: number): T`
  - `useMapPois({ bbox, zoom, category?, collected?, enabled? })`
  - `usePoiSearch({ search, category?, collected?, enabled? })`
  - `usePoiList({ lat, lon, category?, collected?, enabled? })`
  - `usePoiById(id: number | null, enabled?: boolean)`

- [ ] **Step 1: Write the failing test**

`apps/web/src/lib/mapItems.test.ts`:

```ts
it("maps clusters and points", () => {
  const clusters: PoiMapResponse = {
    type: "FeatureCollection", mode: "clusters", total: 7, bbox: "12,48,19,51",
    zoom: 7, truncated: false,
    features: [{ type: "Feature", geometry: { type: "Point", coordinates: [14.4, 50] },
      properties: { cell_id: "1:2", cluster: true, count: 7,
        category_counts: { soutok: 7 } } }],
  };
  expect(mapResponseToItems(clusters)).toEqual([{
    kind: "cluster", id: "1:2", lon: 14.4, lat: 50, count: 7,
    categoryCounts: { soutok: 7 },
  }]);

  const points: PoiMapResponse = {
    type: "FeatureCollection", mode: "points", total: 1, bbox: "14,49,15,50",
    zoom: 15, truncated: false, features: [poi],
  };
  expect(mapResponseToItems(points)).toEqual([{ kind: "poi", feature: poi }]);
});

it("resolves a deep-link POI from items or a fetched feature", () => {
  expect(resolveSelectedPoi(1, [{ kind: "poi", feature: poi }], null)).toBe(poi);
  expect(resolveSelectedPoi(2, [], poi)).toBe(poi);
  expect(resolveSelectedPoi(3, [], null)).toBe(null);
  expect(resolveSelectedPoi(null, [{ kind: "poi", feature: poi }], null)).toBe(null);
});
```

Create `apps/web/src/hooks/poisHooks.test.ts` with source-level gating checks in the repo's existing structural style:

```ts
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name: string) => fs.readFileSync(path.join(here, name), "utf-8");

describe("POI data hooks", () => {
  it("useMapPois is gated on a viewport and never uses fetchAllPois", () => {
    const src = read("useMapPois.ts");
    expect(src).toContain("fetchPoiMap");
    expect(src).toContain("debouncedBbox");
    expect(src).toContain("enabled");
    expect(src).not.toContain("fetchAllPois");
  });

  it("usePoiSearch is gated on a non-empty debounced query", () => {
    const src = read("usePoiSearch.ts");
    expect(src).toContain("fetchPois");
    expect(src).toContain("debouncedSearch.length > 0");
  });

  it("usePoiById is gated on an id and an enabled flag", () => {
    const src = read("usePoiById.ts");
    expect(src).toContain("fetchPoiById");
    expect(src).toContain("enabled");
  });
});
```

Define `poi` as a valid `PoiFeature` fixture at the top of the file.

- [ ] **Step 2: Run it to fail**

Run: `pnpm -C apps/web exec vitest run src/lib/mapItems.test.ts`

Expected: FAIL because `mapItems` does not exist.

- [ ] **Step 3: Implement `mapItems.ts`**

Define the `MapItem` union exactly as in the spec. `mapResponseToItems` maps cluster features to `{kind: "cluster", id: cell_id, lon, lat, count, categoryCounts}` and point features to `{kind: "poi", feature}`. `resolveSelectedPoi` returns the matching item's feature when the id is in `items`, else `fetched ?? null`, else `null` when `poiId` is null.

- [ ] **Step 4: Implement the hooks**

`useDebouncedValue`: `useState` plus a `setTimeout` effect with cleanup.

`useMapPois`:
- Debounce a single string `viewportKey = bbox ? `${bbox}|${zoom}` : ""` by 250 ms, so bbox and zoom settle together. Split the debounced key back into `debouncedBbox` and `debouncedZoom`. Do not debounce an object, because a new object every render resets the timer forever.
- Query key `["pois", "map", debouncedBbox, debouncedZoom, category ?? "all", collected ?? "all"]`.
- `queryFn: () => fetchPoiMap({ bbox: debouncedBbox, zoom: debouncedZoom, category, collected })`.
- `enabled: (enabled ?? true) && !!debouncedBbox`.
- If the debounced bbox is outside valid lon/lat ranges or has `min >= max` (MapLibre can return a wrapped viewport), disable the query instead of sending a 422. The map simply shows no POIs until the user returns to a valid view.
- `staleTime: 5 * 60 * 1000`, `gcTime: 10 * 60 * 1000`, `placeholderData: keepPreviousData`, `retry: 1`.

`usePoiSearch`:
- Trim and debounce the search 250 ms.
- Query key `["pois", "search", debouncedSearch, category ?? "all", collected ?? "all"]`.
- `queryFn: () => fetchPois({ search: debouncedSearch, category, collected, limit: 100 })`.
- `enabled: (enabled ?? true) && debouncedSearch.length > 0`.
- `staleTime: 60 * 1000`, `retry: 1`.

`usePoiList`:
- Query key `["pois", "near", lat.toFixed(5), lon.toFixed(5), category ?? "all", collected ?? "all"]`.
- `queryFn: () => fetchPoisNear({ lat, lon, radiusM: 500000, limit: 100, category, collected })`.
- `enabled: enabled ?? true`, `staleTime: 5 * 60 * 1000`, `placeholderData: keepPreviousData`, `retry: 1`.

`usePoiById`:
- Query key `["pois", "byId", id]`.
- `queryFn: () => fetchPoiById(id!)`.
- `enabled: (enabled ?? true) && id != null`, `staleTime: 5 * 60 * 1000`, `retry: 1`.

- [ ] **Step 5: Run the tests**

Run: `pnpm -C apps/web exec vitest run src/lib/mapItems.test.ts src/hooks/poisHooks.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/hooks/useDebouncedValue.ts apps/web/src/hooks/useMapPois.ts apps/web/src/hooks/usePoiSearch.ts apps/web/src/hooks/usePoiList.ts apps/web/src/hooks/usePoiById.ts apps/web/src/hooks/poisHooks.test.ts apps/web/src/lib/mapItems.ts apps/web/src/lib/mapItems.test.ts
git commit -m "feat(web): add map data hooks and item mapping (§10)"
```

---

### Task 8: Refactor MapView to render server-provided items

**Files:**
- Modify: `apps/web/src/components/MapView.tsx`
- Test: `apps/web/src/routes/MapList.test.ts`

**Interfaces:**
- Consumes: `MapItem`.
- Produces: `MapView` props `{ items, selectedPoi, flyToPoi?, onSelect, userPosition, onBoundsChange, initialCenter?, initialZoom?, visitedIds? }`.

- [ ] **Step 1: Write the failing structural test**

Replace the old supercluster assertions in `MapList.test.ts` with:

```ts
it("renders server-provided map items without client supercluster", () => {
  const view = read(mapViewPath);
  expect(view.includes("Supercluster")).toBe(false);
  expect(view.includes("getClusters")).toBe(false);
  expect(view.includes("getClusterExpansionZoom")).toBe(false);
  expect(view.includes("toSuperclusterPoints")).toBe(false);
  expect(view.includes("MapItem")).toBe(true);
  expect(view.includes("items")).toBe(true);
  expect(view.includes("nextZoomForCluster")).toBe(true);
  expect(view.includes("easeTo")).toBe(true);
  expect(view.includes("poi-marker--collected")).toBe(true);
});
```

- [ ] **Step 2: Run it to fail**

Run: `pnpm -C apps/web exec vitest run src/routes/MapList.test.ts`

Expected: FAIL because MapView still uses `Supercluster`.

- [ ] **Step 3: Refactor MapView**

1. Remove the `Supercluster` import, `clusterRef`, and `poiMapRef`.
2. Import `MapItem`.
3. Use the props above. Remove `pois` and `selectedId`.
4. Change `getSelectedTargetFeature(selected: PoiFeature | null)` to build the circle for one feature.
5. Replace the supercluster update effect with an effect that renders `items`.
   - Keys: `cluster-${item.id}` and `poi-${item.feature.properties.id}`.
   - Port the existing cluster bubble and POI marker creation, collected ring, badge, selected styling, and diffing logic.
   - Cluster click: `easeTo` to `[item.lon, item.lat]` at `nextZoomForCluster(currentZoom)`.
   - POI click: `onSelect(item.feature)`.
6. Remove `updateClusters` and the `load` handler call to it. Keep `handleMoveEnd` and `onBoundsChange`.
7. Add `flyToPoi` effect: if the prop is non-null and its id differs from `flewToPoiRef.current`, set the ref and `flyTo({center, zoom: 14, essential: true})`.
8. Keep the user marker, accuracy circle, selected target circle, and `window._map`.

To keep the commit typecheck-clean, update the existing `MapView` call in `MapPage.tsx` only for the new prop shape: `items={filteredPois.map((feature) => ({ kind: "poi" as const, feature }))}` and `selectedPoi={selected}`. Task 9 replaces the data source.

- [ ] **Step 4: Run the test and typecheck**

Run: `pnpm -C apps/web exec vitest run src/routes/MapList.test.ts && pnpm -C apps/web typecheck`

Expected: PASS for the new structural test and typecheck. Other MapList tests that reference the old MapPage are fixed in Task 9.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/MapView.tsx apps/web/src/routes/MapList.test.ts
git commit -m "refactor(web): render server-clustered map items (§10)"
```

---

### Task 9: Refactor MapPage data flow and deep links

**Files:**
- Modify: `apps/web/src/routes/MapPage.tsx`
- Modify: `apps/web/src/components/FilterBar.tsx:1-5`
- Modify: `apps/web/src/routes/MapList.test.ts`
- Modify: `apps/web/src/lib/apiRefresh.test.ts:490-513`

**Interfaces:**
- Consumes: the new hooks, `mapResponseToItems`, `resolveSelectedPoi`, `MapView` item props, `CollectedFilter`.
- Produces: MapPage renders server clusters or points, list from `/pois/near`, search from `/pois?search=`, and deep-link selection.

- [ ] **Step 1: Write the failing structural tests**

In `MapList.test.ts`:

```ts
it("map page uses server map data and no full POI load", () => {
  const page = read(mapPagePath);
  expect(page.includes("usePois")).toBe(false);
  expect(page.includes("fetchAllPois")).toBe(false);
  expect(page.includes("useMapPois")).toBe(true);
  expect(page.includes("usePoiSearch")).toBe(true);
  expect(page.includes("usePoiList")).toBe(true);
  expect(page.includes("usePoiById")).toBe(true);
  expect(page.includes("mapResponseToItems")).toBe(true);
  expect(page.includes("selectedPoi")).toBe(true);
  expect(page.includes("filterPoisBySearch")).toBe(false);
  expect(page.includes("filterPoisByCollected")).toBe(false);
});
```

Also update the existing `MapList.test.ts` blocks that still encode the old pipeline:

- `map page excludes search text from network loader params` (around lines 361-384): remove the `usePois`, `filterPoisBySearch`, `filteredPois`, and `pois={filteredPois}` assertions and replace them with `useMapPois`, `usePoiSearch`, `usePoiList`, and `mapResponseToItems`.
- The `map plus list toggle sharing same filter state` block (around lines 387-397): keep the toggle and list assertions, remove `filteredPois` expectations, and assert `mapItems` or `sortedPois` as appropriate.
- `keeps filters plus detail plus locate` (around lines 457-467): remove `filterPoisByCategory` and `filterPoisByCollected`, keep `FilterBar`, `BottomSheet`, locate, and `useGeolocation`, and assert `mapItems` and `sortedPois`.

In `apiRefresh.test.ts`, replace the `usePois` and filter assertions with `useMapPois`, `usePoiSearch`, `usePoiList`, `FilterBar`, `BottomSheet`.

- [ ] **Step 2: Run them to fail**

Run: `pnpm -C apps/web exec vitest run src/routes/MapList.test.ts src/lib/apiRefresh.test.ts`

Expected: FAIL.

- [ ] **Step 3: Move `CollectedFilter`**

Keep `CollectedFilter` exported from `api.ts`. In `FilterBar.tsx`, import it from `../lib/api` and re-export it. Update MapPage to import from `../lib/api`.

- [ ] **Step 4: Refactor MapPage**

Keep URL params, category, collected, search, view toggle, locate, bottom sheet, and list markup. Replace the `usePois` and in-memory filter block with:

```ts
const [mapCenter, setMapCenter] = useState<[number, number]>(CZ_CENTER);
const authed = isAuthenticated();
const effectiveCollected: CollectedFilter =
  !authed && collected === "not_collected" ? "all" : collected;

const mapQ = useMapPois({
  bbox, zoom, category, collected: effectiveCollected,
  enabled: view === "map" && search.trim() === "",
});
const searchQ = usePoiSearch({
  search, category, collected: effectiveCollected,
  enabled: search.trim().length > 0,
});
const listQ = usePoiList({
  lat: userPos?.lat ?? mapCenter[1], lon: userPos?.lon ?? mapCenter[0],
  category, collected: effectiveCollected,
  enabled: view === "list" && search.trim() === "",
});
```

Add `setMapCenter` in `handleBoundsChange` using the center argument.

Data selection:

```ts
const searchActive = search.trim().length > 0;
const mapItems = searchActive
  ? (searchQ.data?.features ?? []).map((feature) => ({ kind: "poi" as const, feature }))
  : mapQ.data ? mapResponseToItems(mapQ.data) : [];
const listPois = searchActive
  ? (searchQ.data?.features ?? [])
  : (listQ.data?.features ?? []);
const sortedPois = useMemo(() => sortPoisForList(listPois, userPos), [listPois, userPos]);
const mapMode = searchActive ? "points" : (mapQ.data?.mode ?? "clusters");
const total = searchActive
  ? (searchQ.data?.total ?? 0)
  : view === "map" ? (mapQ.data?.total ?? 0) : (listQ.data?.total ?? 0);
const visibleCount = searchActive
  ? listPois.length
  : view === "map" ? (mapMode === "clusters" ? total : mapItems.length) : sortedPois.length;
const isLoading = searchActive
  ? searchQ.isLoading
  : view === "map" ? mapQ.isLoading : listQ.isLoading;
const error = searchActive
  ? searchQ.error
  : view === "map" ? mapQ.error : listQ.error;
```

Deep link:

```ts
const initialPoiParamRef = useRef(poiParam);
const poiParamId = poiParam && !Number.isNaN(Number(poiParam)) ? Number(poiParam) : null;
const poiInCurrentData = [...mapItems, ...listPois].some(
  (item) => item.kind === "poi" && item.feature.properties.id === poiParamId,
);
const deepLinkQ = usePoiById(poiParamId, !poiInCurrentData);
const [selected, setSelected] = useState<PoiFeature | null>(null);
const [flyToPoi, setFlyToPoi] = useState<PoiFeature | null>(null);
const didInitialDeepLinkRef = useRef(false);
const selectedFromDeepLink = resolveSelectedPoi(poiParamId, mapItems, deepLinkQ.data);

useEffect(() => {
  if (!selectedFromDeepLink) return;
  setSelected(selectedFromDeepLink);
  const isInitialDeepLink =
    !didInitialDeepLinkRef.current &&
    initialPoiParamRef.current != null &&
    String(selectedFromDeepLink.properties.id) === initialPoiParamRef.current;
  if (isInitialDeepLink) {
    didInitialDeepLinkRef.current = true;
    setFlyToPoi(selectedFromDeepLink);
  }
}, [selectedFromDeepLink]);
```

`initialPoiParamRef` captures the URL at mount. A normal marker or list click later changes `poiParam` but not the initial ref, so it never flies. `usePoiById` is enabled only when the id is missing from both the map and list data, so clicks do not trigger an extra fetch.

Remove `allFeatures`, `filteredPois`, `filteredFeatures`, `filterPoisByCategory`, `filterPoisByCollected`, `filterPoisBySearch`, and `poisData`. Render `MapView items={mapItems} selectedPoi={selected} flyToPoi={flyToPoi} ...`. Change the cluster hint condition from `zoom <= 8` to `mapMode === "clusters" && total > 0`, keeping the existing `!isLoading && !error` guard. Update `handleCollected` to invalidate `["pois"]` in addition to visits, using `useQueryClient`.

- [ ] **Step 5: Run the tests**

Run: `pnpm -C apps/web exec vitest run src/routes/MapList.test.ts src/lib/apiRefresh.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/routes/MapPage.tsx apps/web/src/components/FilterBar.tsx apps/web/src/routes/MapList.test.ts apps/web/src/lib/apiRefresh.test.ts
git commit -m "feat(web): load map, list, and search from server views (§10)"
```

---

### Task 10: Profile history from visits and invalidation on undo

**Files:**
- Modify: `apps/web/src/routes/ProfilePage.tsx:190-217, 285-309, 505-515`
- Modify: `apps/web/src/lib/clustering.ts:376-448`
- Modify: `apps/web/src/routes/ProfilePage.test.ts:215-230, 250, 490-496`
- Modify: `apps/web/src/lib/apiRefresh.test.ts:481-491`
- Modify: `packages/shared/src/i18n/en.ts`, `cs.ts`

**Interfaces:**
- Produces:
  - `HistoryVisit` gains `poi_name?: string | null` and `poi_category_slug?: string | null`.
  - `buildVisitHistory(visits, pois?)` prefers `visit.poi_name`, then the POI map, then `POI <id>`.
  - ProfilePage uses `stats.total_pois` and invalidates `["pois"]` on undo.

- [ ] **Step 1: Write the failing tests**

In `ProfilePage.test.ts`:

```ts
it("resolves history names from visits without a full POI load", () => {
  const t = read(profilePath);
  expect(t.includes("usePois")).toBe(false);
  expect(t.includes("fetchAllPois")).toBe(false);
  expect(t.includes("buildVisitHistory(visits)")).toBe(true);
  expect(t.includes("poi_name")).toBe(true);
  expect(t.includes("total_pois")).toBe(true);
  expect(t.includes('["pois"]')).toBe(true);
});
```

In `ProfilePage.test.ts`, also replace the line around 250 that asserts `buildVisitHistory(visits, pois)` with `buildVisitHistory(visits)`, and update the MapPage-shaped assertions around lines 494-496 that still expect `usePois`, `filterPoisByCategory`, and `filterPoisByCollected` to the new hook names.

In `apiRefresh.test.ts`, replace `buildVisitHistory(visits, pois)` with `buildVisitHistory(visits)`.

Add to `clustering.test.ts`:

```ts
it("prefers poi_name from the visits payload", () => {
  const entries = buildVisitHistory([
    { id: 1, poi_id: 42, visited_at: "2026-12-01T10:00:00Z",
      poi_name: "Pramen X", poi_category_slug: "pramen" },
  ]);
  expect(entries[0].name).toBe("Pramen X");
});
```

- [ ] **Step 2: Run them to fail**

Run: `pnpm -C apps/web exec vitest run src/routes/ProfilePage.test.ts src/lib/apiRefresh.test.ts src/lib/clustering.test.ts`

Expected: FAIL.

- [ ] **Step 3: Extend `buildVisitHistory`**

Add the two optional fields to `HistoryVisit`. Make `pois` optional in the signature. Build the `names` map from `pois` when provided. Resolve the name as `visit.poi_name` when non-empty, else `names.get(poiId)`, else `POI ${poiId}`. Keep sorting and distance logic.

- [ ] **Step 4: Update ProfilePage**

Remove `usePois`, `poisQ`, and `pois`. Call `buildVisitHistory(visits)`. Use `stats?.total_pois ?? 0` for the `profile.onThisMap` line. Add `await qc.invalidateQueries({ queryKey: ["pois"] });` in `handleUndo`. Update the i18n copy from "loaded" to "published" if needed, keeping the key.

- [ ] **Step 5: Run the tests**

Run: `pnpm -C apps/web exec vitest run src/routes/ProfilePage.test.ts src/lib/apiRefresh.test.ts src/lib/clustering.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/routes/ProfilePage.tsx apps/web/src/lib/clustering.ts apps/web/src/routes/ProfilePage.test.ts apps/web/src/lib/apiRefresh.test.ts apps/web/src/lib/clustering.test.ts packages/shared/src/i18n/en.ts packages/shared/src/i18n/cs.ts
git commit -m "feat(web): resolve profile history from visits (§13.1)"
```

---

### Task 11: Delete the full-load path and supercluster

**Files:**
- Delete: `apps/web/src/hooks/usePois.ts`, `apps/web/src/lib/fetchAllPois.test.ts`
- Modify: `apps/web/src/lib/api.ts`, `apps/web/src/lib/clustering.ts`, `apps/web/src/lib/clustering.test.ts`, `apps/web/src/components/BottomSheetAntiCheat.test.ts`, `apps/web/src/components/BottomSheetOffline.test.ts`, `apps/web/package.json`, `pnpm-lock.yaml`

**Interfaces:**
- Produces: no production references to `usePois`, `fetchAllPois`, `mergePoiFeaturesDeduped`, `isBboxUsable`, `toSuperclusterPoints`, `createClusterIndex`, `queryClustersForBboxZoom`, or `p95Of`.

- [ ] **Step 1: Verify callers**

Run:

```bash
grep -rn "usePois\|fetchAllPois\|mergePoiFeaturesDeduped\|isBboxUsable\|toSuperclusterPoints\|createClusterIndex\|queryClustersForBboxZoom\|p95Of" apps/web/src apps/web/package.json
```

Expected: only the files listed above. Fix any production caller before deleting.

- [ ] **Step 2: Delete dead code and tests**

Delete the two files. Remove the three API functions from `api.ts`. Remove the supercluster wrapper block and import from `clustering.ts`. Remove the supercluster test blocks from `clustering.test.ts`, keeping `clusterPois`, filters, sorting, bbox, and `buildVisitHistory` tests.

Update the remaining structural assertions that still describe the old MapView or MapPage:

- `apps/web/src/lib/clustering.test.ts` around lines 106 and 236-242: remove the `createClusterIndex` export assertion and the `supercluster`/`getClusters` MapView assertions, replacing them with `MapItem`/`items` if the block is still useful.
- `apps/web/src/components/BottomSheetAntiCheat.test.ts` around lines 360-365 and 377-378: update the MapView and MapPage assertions to `items`, `mapResponseToItems`, `useMapPois`, and no `fetchAllPois`.
- `apps/web/src/components/BottomSheetOffline.test.ts` around lines 434-439 and 450-451: same replacement.

Do not delete the BottomSheet behavior tests; only the structural source assertions about the removed pipeline change.

- [ ] **Step 3: Remove the dependency**

Remove `supercluster` and `@types/supercluster` from `apps/web/package.json`. Run:

```bash
pnpm install --lockfile-only
```

Expected: only supercluster entries leave `pnpm-lock.yaml`. No new versions.

- [ ] **Step 4: Run the web suite**

```bash
pnpm -C apps/web test
pnpm -C apps/web typecheck
```

Expected: PASS. Fix any remaining structural assertions.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src apps/web/package.json pnpm-lock.yaml
git commit -m "chore(web): remove full POI download and client supercluster (§10)"
```

---

### Task 12: Update the design document and run full verification

**Files:**
- Modify: `docs/design.md` sections 6.5, 10, 13.1, 13.3, 21

- [ ] **Step 1: Update the design doc**

- Section 10: replace the client supercluster wording with `/pois/map` server clustering. Keep the "not baked into tiles" rule.
- Section 13.1: add `GET /pois/map?bbox=&zoom=&category=&status=&collected=` and document `collected` on `/pois` and `/pois/near`.
- Section 13.3: say the 2 degree cap applies to raw POI queries, not `/pois/map`, and that search uses `unaccent`.
- Section 21: append a 2026-12-12 row for server-side map clustering above 10k POIs. Do not edit history.
- Section 6.5: correct the scale note to 27,400+ published POIs and server clustering above 10k.

- [ ] **Step 2: Run the full CI gate**

```bash
pnpm lint
pnpm -r typecheck
pnpm test
pnpm --filter @su-tu/web build
cd apps/api && uv run ruff check . && uv run mypy app && uv run pytest
```

Expected: PASS. This matches `.github/workflows/ci.yml`.

- [ ] **Step 3: Manual acceptance**

- Default Czechia view: one `/pois/map` request, no `/pois?offset=` series.
- Pan and zoom: one debounced request per settled viewport, `X-Cache: HIT` on repeats, no empty flash.
- Category and collected chips: counts and pins match.
- Search `ricany` or `Melnicky`: diacritic-insensitive, one debounced request per pause.
- List tab: loads from `/pois/near`.
- Profile: history names render, no full POI load.
- `/?poi=<id>` outside the center: fetched, selected, flown to once.

- [ ] **Step 4: Commit**

```bash
git add docs/design.md
git commit -m "docs: record server-side POI map clustering (§6.5, §10, §13, §21)"
```

---

## Self-Review

- Spec coverage: first load (`Task 2`, `Task 9`), clusters and points (`Task 2`, `Task 8`), collected and cache (`Task 3`), search and unaccent (`Task 5`, `Task 6`, `Task 7`), list (`Task 7`, `Task 9`), profile history (`Task 4`, `Task 10`), deep links (`Task 7`, `Task 9`), cleanup (`Task 11`), design doc (`Task 12`).
- Type consistency: `PoiMapResponse`, `MapItem`, `CollectedFilter`, `fetchPoiMap`, `fetchPoisNear`, and the hook names are used consistently.
- Review Focus coverage: world view and bbox edge (`Task 2`), wildcard search (`Task 5`), deep link (`Task 7`/`Task 9`), expired token (`Task 3`).
- Proportion: test bodies are included only where the exact assertions are needed; hook and marker code is described by signature and behavior.
