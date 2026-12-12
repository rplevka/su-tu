# Server-side POI map clustering and viewport loading

Date: 2026-12-12
Status: draft for approval
Design references: `docs/design.md` sections 6.5, 9.2, 10, 13.1, 13.3, 14, 17, 21

## Intent

Stop the web client from downloading the entire POI table on first load.

Today the map page starts with no bbox, `usePois` discards the viewport bbox when it is wider than 2 degrees, and `fetchAllPois` pages through `GET /pois?limit=100&offset=...` until every published POI is in memory. Production has more than 27,400 published POIs, so the first load is roughly 274 sequential API calls and 10 to 20 MB of JSON before the map is useful.

The design already allows this fix: `docs/design.md` section 10 says to cluster client-side with supercluster "or server-side via ST_ClusterDBSCAN if needed at >10k POIs." The dataset is now well above 10k, and a Czechia-wide viewport is wider than the raw 2 degree bbox cap, so the client cannot cluster the whole country without downloading it.

The chosen direction is option A from the 2026-12-12 brainstorm: the server aggregates POIs into clusters at wide zooms and returns individual POIs only for small viewports. The client never downloads the full table.

## Goals

- One small map data request on first load instead of hundreds of paginated requests.
- A Czechia-wide view at zoom 7 shows clustered counts, not tens of thousands of pins.
- High zoom shows individual POIs with the properties the bottom sheet needs.
- Category and collected filters keep working.
- Search keeps working without loading the full dataset.
- The list view keeps working without loading the full dataset.
- Profile history resolves POI names without loading the full dataset.
- Deep links to a POI work even when that POI is outside the current viewport.

## Non-goals

- No MVT, PMTiles, or baked POI tiles. Section 10 still forbids baking POIs into tiles because collected state is dynamic.
- No offline map data. Offline remains designed but not shipped.
- No mobile adoption in this slice. `apps/mobile` keeps using the existing endpoints and can adopt `/pois/map` in a follow-up.
- No changes to visit validation, points, gamification, auth, or admin flows.
- No search relevance ranking. Results stay in the existing id order, with diacritic-insensitive matching.
- No redesign of the base map, marker visuals, or bottom sheet layout.

## Anti-goals

- Do not reintroduce a client-side full-dataset load behind a feature flag.
- Do not add a client cache of every POI.
- Do not add a per-keystroke network request without debounce.
- Do not make the map unusable when the viewport is larger than 2 degrees.
- Do not split the POI model into per-category tables.
- Do not change the mobile API contract in a breaking way.

## Current behavior and root cause

Relevant code:

- `apps/web/src/hooks/usePois.ts` calls `fetchAllPois`.
- `apps/web/src/lib/api.ts` `fetchAllPois` loops `limit=100` pages until `merged.size >= total`, with `maxPages` default 500.
- `apps/web/src/lib/api.ts` `isBboxUsable` rejects any bbox wider or taller than 2 degrees.
- `apps/web/src/routes/MapPage.tsx` passes the viewport bbox to `usePois`, but the initial Czechia view is about 4.5 x 2.5 degrees or wider, so the hook falls back to a global fetch.
- `apps/web/src/components/MapView.tsx` builds a supercluster index over every loaded POI and queries it with a global bbox. At high zoom this can return tens of thousands of individual points and create tens of thousands of DOM markers.
- `apps/api/app/modules/pois/router.py` caps raw bbox queries at 2 degrees (`parse_bbox` in `service.py`), which is correct for raw POI scans but wrong for an aggregated query.
- `apps/web/src/routes/ProfilePage.tsx` calls `usePois({ limit: 100 })` only to resolve names for visit history, which triggers the full load on the profile page too.

## Approach

Add one aggregated map read endpoint and make the web map consume it. Keep the existing `/pois` and `/pois/near` endpoints backward compatible for search, list, admin, mobile, and tests.

### New endpoint: `GET /api/v1/pois/map`

Query parameters:

| Name | Type | Required | Default | Rules |
|---|---|---|---|---|
| `bbox` | string | yes | none | `minLon,minLat,maxLon,maxLat`; valid lon/lat ranges; min < max; no 2 degree cap |
| `zoom` | int | yes | none | 0 to 22 |
| `category` | string | no | none | category slug; unknown slug returns empty |
| `status` | string | no | `published` | `published`, `hidden`, `pending` |
| `collected` | string | no | `all` | `all`, `collected`, `not_collected` |

The endpoint decides the response mode:

- `points` mode when `zoom >= 14` or the number of matching POIs in the bbox is at most `MAP_POINT_LIMIT` (1000).
- `clusters` mode otherwise.

Response shape:

```json
{
  "type": "FeatureCollection",
  "mode": "clusters",
  "features": [
    {
      "type": "Feature",
      "geometry": { "type": "Point", "coordinates": [14.42, 49.98] },
      "properties": {
        "cell_id": "17:8",
        "cluster": true,
        "count": 842,
        "category_counts": { "soutok": 210, "pramen": 632 }
      }
    }
  ],
  "total": 27421,
  "bbox": "12.0,48.5,19.0,51.2",
  "zoom": 7,
  "truncated": false
}
```

In `points` mode, `features` are standard POI GeoJSON features with the same properties as `GET /pois?bbox=`, including `points_value` when the category config provides base points. `properties.cluster` is absent or false. `truncated` is true when the number of matching POIs exceeds `MAP_POINT_LIMIT` and the response is capped.

`total` is the number of matching POIs in the bbox after all server filters.

### Cluster grid

- Use square cells in degrees. The cell size is `max(bbox_width, bbox_height) / 24`.
- Compute `gx = floor((lon - min_lon) / cell)` and `gy = floor((lat - min_lat) / cell)`, clamped to `0..23`.
- Group by `(gx, gy)` and category slug. Merge rows per cell in Python into one cluster.
- The cluster coordinate is the center of its cell: `min_lon + (gx + 0.5) * cell`, `min_lat + (gy + 0.5) * cell`.
- Maximum response is 24 x 24 = 576 clusters, typically 100 to 300 for Czechia.
- `count` is the number of matching POIs in the cell. `category_counts` is a slug to count object for that cell.
- Clusters are uniform in the web UI for v1; `category_counts` is returned so a future client can split or color them without an API change.

### Collected filter

`collected` applies to `/pois/map`, `/pois`, and `/pois/near` through a shared helper.

- `collected=all`: no visit filter.
- `collected=collected`: only POIs the current user has at least one non-deleted visit for.
- `collected=not_collected`: POIs the current user has no non-deleted visit for.

Auth rules:

- Requests with no `Authorization` header are anonymous. Anonymous `collected=collected` returns an empty result (total 0, features []). Anonymous `collected=not_collected` is canonicalized to `all`.
- Requests with a header use optional auth. A valid token gives the user. An invalid or expired token returns the existing 401 problem response, and the web client refreshes as it already does.
- Cache keys never include a user id. User-specific collected responses bypass the cache, and anonymous `all` and anonymous `not_collected` share the same cache entry.

The visit filter uses `EXISTS` / `NOT EXISTS` against `visits` with `user_id`, `poi_id`, and `deleted_at IS NULL`, backed by the existing `ix_visits_user_poi_visited` index.

The web no longer applies `filterPoisByCollected` on the map. The server is the source of truth for the collected filter on all three read endpoints. This preserves the current behavior where the collected chip filters clusters as well as pins.

Cache behavior for collected filters:

- Anonymous `all` and canonicalized anonymous `not_collected` responses are cached as today.
- User-specific `collected=collected` and `collected=not_collected` responses are not written to the Redis or in-memory cache. They are computed per request. The bbox query uses the GIST index, the visit `EXISTS` uses the existing user/poi index, and per-user traffic is tiny. Correctness after a collect or undo matters more than caching these responses.
- The web invalidates the `["pois"]` query family whenever a visit is created or undone, in addition to the existing `["visits","me"]` and `["me","stats"]` invalidations. This keeps the map, list, and search consistent with the collected chip immediately.

### Search

Search moves from an in-memory filter over the full dataset to a server query:

- Debounce input by 250 ms.
- When the query is non-empty, call `GET /pois?search=<q>&category=<category>&collected=<collected>&limit=100`.
- Show the results as individual pins and in the list. Do not cluster search results; the cap is 100.
- When the query is empty, the map returns to `/pois/map` and the list returns to `/pois/near`.
- Search is global, not limited to the viewport. This is a deliberate behavior change: the old code searched every loaded POI, so global search is the closest equivalent.
- `total` in the search response may exceed 100. The list shows the visible count and the total, and the map shows the first 100.
- Preserve the current diacritic-insensitive behavior. Add the Postgres `unaccent` extension and compare `unaccent(name)` and `unaccent(array_to_string(alt_names, ','))` with `unaccent(:pattern)` on both sides. Do not build a custom functional index in this slice: 27k rows with a debounced query is fine as a sequential scan, and a trigram expression index would require an IMMUTABLE wrapper around `unaccent`. Revisit indexing if search p95 exceeds the API target.

### List view

The list no longer shows every loaded POI. It shows a bounded nearest set:

- Query `GET /pois/near?lat=<lat>&lon=<lon>&radius_m=500000&limit=100&category=<category>&collected=<collected>`.
- Use the user's position when available, otherwise the current map center. The map center is already available from MapView's `onBoundsChange` callback; MapPage currently ignores it.
- When a search is active, the list uses the search results instead.
- Sort with the existing `sortPoisForList` helper: distance from the user first when a position exists, then name, then id.
- The list is only queried when the list tab is active. React Query keeps the response cached when toggling back to the map.

### Profile history

`GET /visits/me` history rows gain two additive fields:

- `poi_name`: the POI name, or null if the POI row is missing.
- `poi_category_slug`: the category slug, or null.

ProfilePage stops calling `usePois` and resolves history names from the visits response. It keeps the existing newest-first ordering and the `POI <id>` fallback when a name is missing.

The profile line that currently renders `profile.onThisMap` with `loaded: pois.length` must use `stats.total_pois` (the same value already returned by `GET /me/stats`) instead of the removed loaded POI array. Update the i18n copy from "loaded" to "published" if the old wording would be misleading.

### Map page data flow

MapPage owns the URL filters and the selected POI. It requests data from three hooks:

- `useMapPois({ bbox, zoom, category, collected, enabled })`: `/pois/map`, enabled after the first MapView `moveend`. Uses a 250 ms debounced bbox.
- `usePoiSearch({ search, category, collected, enabled })`: `/pois?search=`, enabled when the trimmed search is non-empty.
- `usePoiList({ lat, lon, category, collected, enabled })`: `/pois/near`, enabled when the list tab is active and search is empty.

Data selection:

- Map view with no search: use `mapQ.data`. Render clusters when `mode === "clusters"`, individual POIs when `mode === "points"`.
- Map view with search: render `searchQ.data.features` as individual POIs.
- List view with search: render `searchQ.data.features`.
- List view without search: render `listQ.data.features`.
- Filter counts: `total` comes from the active response, `visibleCount` is the number of rendered POIs or clusters after client sorting. In cluster mode `visibleCount` is the response total because clusters represent all matching POIs.

Loading and error states:

- First load with no cached data shows the existing `map.loadingPois`.
- Panning with previous data keeps the previous markers visible while the new request is in flight (`keepPreviousData`).
- A failed request shows the existing `map.loadFailed` message.
- The existing `map.clusterHint` appears when the map is in cluster mode and `total > 0`.

### MapView refactor

MapView stops building a supercluster index over the full dataset and instead renders a server-provided item list.

Proposed item type:

```ts
export type MapClusterItem = {
  kind: "cluster";
  id: string;
  lon: number;
  lat: number;
  count: number;
  categoryCounts: Record<string, number>;
};

export type MapPoiItem = {
  kind: "poi";
  feature: PoiFeature;
};

export type MapItem = MapClusterItem | MapPoiItem;
```

MapView props change from `pois: PoiFeature[]` to `items: MapItem[]`, plus `selectedPoi: PoiFeature | null` for the bottom sheet target circle. It keeps the existing marker diffing, user marker, accuracy circle, selected target circle, and `onBoundsChange` behavior.

- Cluster marker click: `easeTo` to the cluster coordinate at `nextZoomForCluster(currentZoom)`, which triggers a new `/pois/map` request.
- POI marker click: select the feature.
- Remove `Supercluster`, `getClusters`, `getClusterExpansionZoom`, and the global-bbox `updateClusters` logic from MapView. Keep the pure helper `nextZoomForCluster`.
- Marker keys: `cluster-<cell_id>` and `poi-<id>`.
- No viewport culling logic is needed because the server already returns only the current viewport's data.

### Deep links

`?poi=<id>` must work even when the POI is not in the current map response.

- If the id is present in the current map or search data, select it as today.
- Otherwise call `fetchPoiById(id)` and select the result.
- Fly to the POI once on first load at zoom 14. Do not re-fly on every render or pan.
- The bottom sheet and selected target circle work from the selected `PoiFeature`, independent of the map item list.

### Initial request gating

Do not fetch global data before the map is ready.

- MapPage starts with `bbox = null`.
- `useMapPois` is enabled only when a non-null bbox exists.
- MapView calls `onBoundsChange` from its `load` handler and from `moveend`, so the first request uses the real viewport.

### Backward compatibility

- `GET /pois`, `GET /pois/near`, `GET /pois/{id}`, and `GET /categories` keep their current response shapes. `collected` and optional auth are additive.
- Mobile continues to use the existing endpoints unchanged. It keeps its current full-load behavior until a follow-up.
- Admin endpoints are untouched.
- Seed data and existing fixtures are untouched unless a new test needs extra rows.

## API implementation notes

Files likely touched:

- `apps/api/app/modules/auth/dependencies.py`: add `get_optional_current_user`.
- `apps/api/app/modules/pois/service.py`: add a shared filter builder, `list_pois_map`, and collected filter support. Reuse `_poi_to_feature` and `_category_base_points`. Refactor `parse_bbox` to accept an optional maximum degree cap so `/pois` keeps its 2 degree limit and `/pois/map` can validate ranges and ordering without that limit.
- `apps/api/app/modules/pois/router.py`: add `GET /pois/map` before the `/pois/{poi_id}` route. Extend `/pois` and `/pois/near` with `collected`.
- `apps/api/app/modules/visits/router.py` or `service.py`: enrich history rows with POI name and category slug.
- `apps/api/alembic/versions/008_search_unaccent.py`: create the `unaccent` extension if it is missing. The official PostGIS image ships contrib, so no package change is expected; verify in the dev compose stack before merging. No custom index in this slice.
- Tests: new coverage for `/pois/map`, collected filters, history enrichment, and diacritic-insensitive search.

Validation and errors follow the existing RFC 7807 pattern in `app/core/errors.py`:

- Invalid bbox, zoom, status, or collected value: 422 `VALIDATION_ERROR`.
- Invalid or expired token when a header is present: 401 `UNAUTHORIZED` through the existing optional auth dependency.
- No new error types.

Caching follows the existing 5 minute Redis plus in-memory pattern in `apps/api/app/modules/pois/router.py`:

- Cache anonymous responses by bbox, zoom, category, status, and effective collected mode (`all` only; anonymous `not_collected` is canonicalized to `all`).
- Do not cache user-specific collected responses. Compute them per request as described in the collected filter section.
- Return `X-Cache: HIT` or `X-Cache: MISS` on cached paths. User-specific responses may return `X-Cache: BYPASS`.
- No ETag or HTTP cache headers in this slice; React Query provides client caching.

Query shape:

1. Count matching POIs with the shared filters.
2. If points mode, fetch up to `MAP_POINT_LIMIT` matching POIs ordered by id and serialize with `_poi_to_feature`.
3. If clusters mode, group by grid cell and category slug, merge rows per cell, and serialize clusters.
4. `total` comes from the count query. `truncated` is `count > MAP_POINT_LIMIT` in points mode.

The grid can be computed in SQL with `floor` and `ST_X`/`ST_Y` on `geom::geometry`, or with `ST_SnapToGrid`. The spec leaves the exact expression to the builder as long as the cell size, origin, clamping, and response shape above hold. It must use the existing GIST index through a bbox `ST_Intersects` predicate.

## Web implementation notes

Files likely touched:

- `apps/web/src/lib/api.ts`: add `PoiMapResponse`, `PoiMapMode`, `FetchPoiMapParams`, `fetchPoiMap`, and `fetchPoisNear`; add `collected` to `FetchPoisParams` and `fetchPois`.
- `apps/web/src/hooks/useMapPois.ts`, `usePoiSearch.ts`, `usePoiList.ts`, `useDebouncedValue.ts`: new hooks.
- `apps/web/src/routes/MapPage.tsx`: replace `usePois` with the new hooks and server-side filters.
- `apps/web/src/components/MapView.tsx`: render `MapItem[]`; remove supercluster from the render path.
- `apps/web/src/routes/ProfilePage.tsx`: resolve history names from visits and drop `usePois`.
- `apps/web/src/hooks/usePois.ts`: delete after no callers remain.
- `apps/web/src/lib/api.ts`: delete `fetchAllPois`, `mergePoiFeaturesDeduped`, and `isBboxUsable` if they have no remaining callers.
- Tests: delete `apps/web/src/lib/fetchAllPois.test.ts`; rewrite the sections of `apps/web/src/routes/MapList.test.ts` that assert full-dataset loading and client-side supercluster; keep pure helper tests for filters and sorting; add tests for the new API functions and hooks.

React Query settings:

- Map: `staleTime: 5 * 60 * 1000`, `gcTime: 10 * 60 * 1000`, `keepPreviousData: true`, `retry: 1`.
- Search: `staleTime: 60 * 1000`, `enabled` only when the query is non-empty.
- List: `staleTime: 5 * 60 * 1000`, enabled only on the list tab.

Do not add a new state library or a new dependency. Use the existing TanStack Query setup.

## Design doc updates

Update `docs/design.md` in the same change:

- Section 10: replace the "client-side supercluster over the full dataset" wording with the `/pois/map` server-clustering contract, keeping the "not baked into tiles" rule.
- Section 13.1: add `GET /pois/map?bbox=&zoom=&category=&status=&collected=` and document `collected` on `/pois` and `/pois/near`.
- Section 13.3: clarify that the 2 degree cap applies to raw POI queries, not to the aggregated map endpoint, and note that search uses `unaccent` for diacritic-insensitive matching.
- Section 21: add a decision log row for server-side map clustering above 10k POIs, dated 2026-12-12.
- Section 6.5: correct the launch scale note to reflect that production already has more than 27,400 POIs, and that clustering is the chosen mechanism above 10k.

Do not edit historical decision rows.

## Tests and acceptance criteria

Backend tests:

- `/pois/map` at a Czechia-wide bbox and zoom 7 returns `mode="clusters"`, at most 576 features, and `total` equal to the number of matching published POIs.
- Clusters in the same grid cell merge; clusters in different cells stay separate.
- Sum of cluster `count` values equals `total`.
- `category_counts` sums to `count` per cluster.
- A small bbox at zoom 15 returns `mode="points"` with standard POI features and `points_value` where applicable.
- Points mode caps at `MAP_POINT_LIMIT` and sets `truncated=true` when the count exceeds it.
- Category and status filters narrow both modes.
- Invalid bbox, zoom, status, and collected values return 422 problem+json.
- `collected=collected` and `collected=not_collected` change the result for an authenticated user with visits; anonymous `collected=collected` returns empty; anonymous `not_collected` equals `all`.
- Cache returns MISS then HIT for an identical anonymous request; user-specific collected responses bypass the cache and never leak between users.
- Search is diacritic-insensitive: `Melnicky` matches `Mělnický`, and `ricany` would match `Říčany` in a fixture.
- `GET /visits/me` history includes `poi_name` and `poi_category_slug`.
- Existing `/pois`, `/pois/near`, `/pois/{id}`, and category tests still pass.

Web tests:

- `fetchPoiMap` builds the expected query string and parses `mode`, `features`, `total`, and `truncated`.
- `fetchPoisNear` builds the expected query string.
- `useMapPois` is disabled until a bbox exists and never calls `fetchAllPois`.
- Search is debounced and only enabled for a non-empty query.
- MapPage renders clusters in cluster mode and POIs in points mode, and applies the collected filter from the server response.
- List view uses `/pois/near` and search uses `/pois?search=`, not the full dataset.
- Profile history resolves names from visits and does not call `usePois`.
- Deep link selection fetches `/pois/{id}` when the POI is not in the current data.
- `apps/web/src/lib/fetchAllPois.test.ts` is removed.
- `MapList.test.ts` no longer asserts client-side clustering over the full dataset.

Manual acceptance:

- Load the map at the default Czechia view. Confirm one `/pois/map` request and no `/pois?offset=` series in the network panel.
- Pan and zoom. Confirm one debounced request per settled viewport, cached responses show `X-Cache: HIT`, and markers do not flash empty.
- Toggle category and collected chips. Confirm counts update and the map matches the filter.
- Type a search. Confirm one debounced request and global results, then clear it and return to the viewport map.
- Open the list. Confirm it loads quickly and shows nearest POIs.
- Open profile. Confirm history names render without a full POI load.
- Open `/?poi=<id>` for a POI outside Czechia center. Confirm it is fetched, selected, and shown.

Commands:

```bash
pnpm test
pnpm -C apps/web typecheck
cd apps/api && uv run pytest
```

There is no mobile test requirement for this slice; mobile is unchanged.

## Rollout

- Ship the API first. It is additive and does not break existing clients.
- Ship the web client second. The old `/pois` paging code is removed in the same web change.
- Keep the feature behind no flag. The fallback path is the old code, and the goal is to delete it.
- Monitor the API request log for `/pois/map` p95 and cache hit rate for the first day. If p95 exceeds the section 1 success criterion of 200 ms for Czechia, inspect the count and group-by queries before adding indexes.

## Risks and mitigations

- Network-dependent panning: debounce, `keepPreviousData`, and 5 minute cache.
- Search behavior changes from viewport-filtered to global: document it in the UI release note and keep the 100 result cap.
- Collected filter semantics differ for anonymous users: canonicalize `not_collected` to `all` and return empty for `collected`.
- Large test rewrite: `fetchAllPois.test.ts` and parts of `MapList.test.ts` lock in the old behavior; delete or rewrite them instead of trying to preserve them.
- Mobile remains on the old path: track as a follow-up, do not silently break its endpoints.
- Cluster edge drift on pan: clusters are computed from the requested bbox, so cells can shift slightly between pans. This is acceptable for a count bubble and avoids global grid alignment complexity.
- Race between count and feature queries during ingest: `total` may be momentarily larger or smaller than the returned features. Acceptable at hobby scale.

## Decisions made by the author

- One endpoint, `GET /pois/map`, with a `mode` field, instead of a separate clusters endpoint plus a client-side mode decision.
- Grid clustering, not `ST_ClusterDBSCAN`, because grid cells are stable, cheap, and easy to test.
- 24 cells per longer bbox axis, square cells, cell-center coordinates.
- Points mode at zoom 14 or higher, or when the count is at most 1000. `MAP_POINT_LIMIT = 1000`.
- No area cap on `/pois/map` beyond valid lon/lat ranges, because the query is aggregated and the dataset is bounded.
- Collected filtering is server-side on `/pois/map`, `/pois`, and `/pois/near`.
- Anonymous `collected=collected` returns empty; anonymous `collected=not_collected` is treated as `all`.
- User-specific collected responses bypass the server cache. The web invalidates the `["pois"]` query family on collect and undo.
- The profile `onThisMap` line uses `stats.total_pois`, because there is no loaded POI array anymore.
- Search is global, capped at 100, debounced, and rendered as individual pins.
- List uses `/pois/near` around the user or map center with a 500 km radius and 100 limit.
- Profile history names come from `/visits/me`, not from a POI download.
- MapView drops supercluster from the render path; the pure helper functions remain only while tests or other callers need them.
- Search is diacritic-insensitive through the Postgres `unaccent` extension. No custom functional index in this slice.
- No new npm or Python dependencies.

## Left to the builder

- The exact SQLAlchemy expression for the grid, as long as the contract holds and the GIST index is used for the bbox predicate.
- Whether to put the shared filter builder in `pois/service.py` as a private helper or as a small public function.
- The exact shape of the `useDebouncedValue` hook and whether debounce lives in MapPage or in each hook.
- Whether to keep the now-unused pure supercluster wrappers in `clustering.ts` or delete them after tests are rewritten.
- Component-level layout and CSS for cluster markers; reuse the existing `.cluster-marker` styles.
- Exact i18n wording for any new loading or truncation hint. Reuse existing keys where possible.
- Whether to expose a truncation hint when `truncated=true`; not required for v1.
- Test fixtures for multiple POIs in one grid cell.
- Whether to add nginx gzip for `/api/`; not required because cluster responses are small.
