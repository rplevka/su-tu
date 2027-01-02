# su-tu - Design Document

**Project:** su-tu (from Moravian Czech dialect *su tu* - *"jsem tu"* / *"I am here"*) - Czech sibling to hory.app for collecting river confluences and springs, extensible to churches, caves, etc.
**Status:** Draft v0.1 - base for all future implementation sessions
**Date:** 2026-09-01
**Scope at launch:** Czechia and Slovakia, hikers/geocachers, web + Android + iOS, OSM + DIBAVOD hybrid, minimal social (just collect)
**Stack decision:** Lean monolith - Postgres + PostGIS + Python/FastAPI, React (Vite) web + React Native (Expo) mobile, OpenStreetMap vector tiles
**Author:** brainstorm session 2026-09-01

> This document is the single source of truth for architecture, domain, and constraints. All future implementation sessions are small and isolated - each must reference the relevant section here and not contradict it. Update this file via explicit decision log, not ad-hoc drift.

---

## Table of Contents

1. [Goals & Non-Goals](#1-goals--non-goals)
2. [Inspiration & Lessons](#2-inspiration--lessons)
3. [Users & User Stories](#3-users--user-stories)
4. [Functional Requirements](#4-functional-requirements)
5. [Domain Model & Extensibility](#5-domain-model--extensibility)
6. [Data Sourcing & Ingestion](#6-data-sourcing--ingestion)
7. [System Architecture](#7-system-architecture)
8. [Backend Design](#8-backend-design)
9. [Frontend & Mobile Design](#9-frontend--mobile-design)
10. [Map Stack](#10-map-stack)
11. [GPS Validation & Anti-Cheat](#11-gps-validation--anti-cheat)
12. [Auth, Privacy, Legal](#12-auth-privacy-legal)
13. [API Design](#13-api-design)
14. [Data Model (DDL Sketch)](#14-data-model-ddl-sketch)
15. [Infrastructure & DevOps](#15-infrastructure--devops)
16. [Observability & Ops](#16-observability--ops)
17. [Testing Strategy](#17-testing-strategy)
18. [Monorepo & Code Organization](#18-monorepo--code-organization)
19. [Roadmap - Isolated Sessions](#19-roadmap--isolated-sessions)
20. [Risks & Mitigations](#20-risks--mitigations)
21. [Decision Log](#21-decision-log)
22. [Open Questions](#22-open-questions)
23. [Appendices](#23-appendices)

---

## 1. Goals & Non-Goals

### Goals (v1 must have)

- User can register/login (email + password for v1), see map of all POIs, filter by category, see collected vs not, visit a POI within buffered radius and log it server-side, see personal stats and completion % per category/region.
- Admin can ingest, review, correct, publish, and retire POIs without code deploy.
- Works on web (desktop planning) + Android + iOS (field logging). Map-centric like hory.app.
- Extensible taxonomy: adding a new category (e.g. `churches`) is a DB row + ingestion job, not a migration or app release.
- Czechia and Slovakia at launch, but geo stack must not block EU/world later.
- F-Droid main repository publishing is a broad compatibility goal: keep the Android client FLOSS-only (no proprietary Google Play Services/Firebase/analytics dependencies), public API defaults, source-buildable, and free of hardcoded LAN endpoints; choose a FOSS license and replace Play Services location before submission.

### Non-Goals (v1 explicitly will NOT have)

- Social: friends, feeds, comments, likes, groups, chat, events, leaderboards. Schema reserves space, UI hides it.
- Photo uploads for proof (configurable per category for v2, but not required for soutok/pramen).
- Offline maps. Designed for, not shipped (see §9.5).
- Payment/premium, ads.
- Strong anti-spoofing beyond basic server checks. Honest hiker threat model only for v1.
- Global data import.

### Success Criteria

- 400 curated confluences + 1200 curated springs published with confidence scoring.
- p95 `GET /pois?bbox=` < 200ms for CZ, p95 `POST /visits` < 300ms.
- App Store / Play Store approval with location justification on first submission.

---

## 2. Inspiration & Lessons

**hory.app:** ~18k peaks in CZ, mobile GPS verification, offline maps, web for planning, challenges/leaderboards drive retention, native mobile + complementary web (not PWA-only). Validates map-centric, collect-by-proximity loop, and CZ-local success without global day-one.

**Geocaching:** user-generated caches vs our curated POIs - we control quality. Geocaching log variety (found/did-not-find/needs maintenance) informs our `visit` + `status` model but we start with binary collected.

**Lessons applied:** curate by authority (DIBAVOD) not just OSM; offline is expected in valleys but can be Phase 3; premium/challenges monetize later but schema must allow; fair-play GPS check is social contract more than tech for v1.

---

## 3. Users & User Stories

### Personas

- **Primary:** Hiker/geocacher (30-55), carries phone, knows mapy.cz, wants new reason to explore valleys. Tolerates 500m detour, wants stats.
- **Secondary:** Admin/curator (you), needs fast bulk review, move-pin, hide-duplicate.
- **Future:** Family tourist, school group - needs easier filters and difficulty tiers (not v1).

### Core User Stories

```
As a user I can:
- register/login and stay logged in on mobile
- see all soutoky+prameny on a map, clustered, filtered by category/collected/region/river
- tap a POI to see name, rivers, coords, distance to me, collected state, description
- see my position and accuracy circle and target radius circle
- when within radius, tap "Log visit" and get success/failure with reason
- view my profile: total collected, % per category, list of visits with dates, map of collected
- browse without account (read-only)

As an admin I can:
- run ingestion from OSM + DIBAVOD
- review staging POIs: confirm, move, merge, hide, edit metadata, publish
- edit radius/threshold per category without deploy
- retire or relocate a POI and keep visit history integrity
```

---

## 4. Functional Requirements

| Area | Requirement | Priority |
|------|-------------|----------|
| POI taxonomy | Categories are dynamic (DB-driven). New category = new row + ingestion config, no code | Must |
| POI display | Filter by category, collected state, region (kraj), river name; search by name | Must |
| POI detail | Name, category, coords (WGS84), accuracy, source, rivers (for soutok), description, status | Must |
| Collection | Server-validated proximity check; idempotent (retry safe) | Must |
| Auth | Email + password (OAuth deferred to later phase) | Must |
| Profile | Stats, history, completion % | Must |
| Admin | Staging review, publish, move pin, hide, edit metadata | Must |
| Map | Vector tiles, clustering, user location, offline design but not ship | Must-design |
| Ingestion | Weekly OSM+DIBAVOD sync, confidence scoring, dedup within 100m | Must |
| Extensible validation | Per-category radius/accuracy/proof config | Must |
| Offline | Log queue + tile cache - designed, not shipped | Should-design |
| Social | Schema ready, UI hidden | Should-design |
| Anti-cheat | Basic checks v1, pluggable hardening v2 | Should-design |

---

## 5. Domain Model & Extensibility

This is the most load-bearing design decision. Do not create per-type tables.

### 5.1 Concepts

- **Category** - a collectible taxonomy entry (`soutok`, `pramen`, future `kostel`, `jeskyne`, `rozhledna`). Holds presentation + validation config.
- **POI** - a single collectible point with `category_id`, `geom`, metadata. The only geo truth.
- **Visit** - a user + POI + timestamp + device fix. Immutable once verified.
- **Staging POI** - ingested candidate before admin publish.
- **Region** - CZ kraj/okres derived via PostGIS `ST_Within` against admin boundaries (for filtering, not a separate hierarchy).

### 5.2 Extensibility Principle

> Categories are data, not code.

Adding `kostely` means:

1. Insert into `categories` with `validation_config` and `metadata_schema`.
2. Add ingestion job `ingest_churches` writing to `staging_pois` with `category_slug='kostel'`.
3. No backend migration, no mobile release (if generic POI rendering). Only if new proof type (e.g. photo) is required does client need update, and that is gated by `categories.requires_proof` flag.

### 5.3 Per-Category Config (stored as JSONB in `categories`)

```json
{
  "default_radius_m": 50,
  "max_accuracy_m": 50,
  "max_age_seconds": 300,
  "requires_proof": null,         // future: "photo" | "quiz" | null
  "clustering": true,
  "icon": "confluence",
  "color": "#1e40af",
  "base_points": 100,
  "revisit_cooldown_days": 30,
  "revisit_points_pct": 25,
  "max_paid_revisits_per_year": 4,
  "metadata_schema": {
    "type": "object",
    "properties": {
      "river_a": {"type": "string"},
      "river_b": {"type": "string"},
      "strahler_order": {"type": "integer"}
    }
  }
}
```

Backend dispatches validation via strategy keyed by `category.validation_config`.

### 5.4 Visit Semantics

- One user can collect a POI once as a first visit. Later visits are revisits,
  allowed after the category cooldown for a smaller amount of points.
- Moving a POI's `geom` does not invalidate past visits (visits store `poi_id` + `distance_m` at time of log).
- Retiring a POI (hide) keeps visits but POI disappears from map (filtered `status='published'`).

---

## 6. Data Sourcing & Ingestion

### 6.1 Sources

| Category | Primary Source | Secondary / Enrichment | License |
|----------|---------------|------------------------|---------|
| soutok | DIBAVOD water network (VÚV TGM) shapefiles - official river axes | OSM `waterway=river` intersections for names + snapping | DIBAVOD free for non-commercial with attribution; verify current terms |
| pramen | OSM `natural=spring`, `man_made=spring` | ČGS hydrogeology, DIBAVOD prameny, `amenity=drinking_water` dedup | ODbL (OSM) |

### 6.2 Confluence Derivation

DIBAVOD gives river axes but not explicit confluence points. Algorithm:

1. Load axes, build topology: nodes where ≥2 linestrings meet (within 1m tolerance snapped to DEM).
2. Enrich with OSM: reverse-geocode river names from `name` on waterways near node.
3. Compute Strahler order; filter to order ≥2 for notable confluences (~400) vs all (~800).
4. Snap to 10m DEM (CUZK) to avoid highway-bridge misalignment.
5. Score confidence: `high` (DIBAVOD+OSM agree) / `medium` (one source) / `low` (dedup candidate).
6. Dedup within 100m (keep highest order / confidence).

### 6.3 Spring Ingestion

- Pull OSM via `osmium`/`pyrosm` for `natural=spring` in CZ bbox.
- Normalize: many `spring` nodes are actually `drinking_water` taps near villages - filter `drinking_water=yes` + `natural=spring` double-tag as spring, bare `amenity=drinking_water` is not.
- Merge with ČGS point dataset via spatial join 50m.
- Confidence scoring; admin review is mandatory - springs have ~20% false positive in OSM (seasonal, culverted).

### 6.4 Pipeline Architecture

```
[Scheduled: weekly cron / GH Action]
  OSM PBF (geofabrik CZ) + DIBAVOD SHP + ČGS
    → Python ETL (GeoPandas, Shapely, osmium)
    → staging_pois (status=pending, confidence, source_id)
    → Admin review UI (map diff: existing vs candidate, move/merge/hide)
    → publish: INSERT/UPDATE pois WHERE approved
```

- Store `source_id` + `source_version` for traceability and ODbL share-alike compliance if you republish derived DB.
- Ingestion is idempotent: re-running produces same staging diff.

### 6.5 Scale Estimate

Czechia: ~800 theoretical confluences, ~400 notable; ~3000 spring candidates, ~1200 curated. The published set now exceeds 27,400 POIs after the bulk imports (§21). PostGIS handles this easily; server-side clustering engages when a viewport holds more than 1000 POIs and zoom is below 14; at zoom 14 and above the server returns up to 1000 points with `truncated: true` when more match (§10), so the full set never ships to the client. Design supports 100k+ without change (partial indexes, tile caching).

### 6.6 Attribution

Map tiles © OpenStreetMap contributors; POIs derived from OSM must credit ODbL on about page and offer to share derived DB on request if you redistribute. DIBAVOD/ČGS attribution per their terms.

---

## 7. System Architecture

### 7.1 High-Level

```
apps/web (Vite React) ──┐
apps/mobile (Expo RN) ──┼─→ API (FastAPI) ─→ Postgres + PostGIS
apps/admin (Vite)* ─────┘        │                ├─ Redis (cache + rate limit + job queue optional)
                                ├─ Auth (JWT)
                                ├─ Validation Service
                                └─ ETL Worker (cron, separate process)

Tiles: PMTiles on R2/S3 or MapTiler Cloud → MapLibre GL (web & mobile)

* Admin can be part of web app with role guard for v1.
```

All components are a **lean monolith**: one API codebase, one DB, one deployment. No microservices until proven need. ETL worker is a CLI entrypoint in same repo, not a separate service.

### 7.2 Request Flow (log visit)

1. Mobile/web obtains GPS fix (`accuracy_m`, `timestamp`).
2. `POST /api/v1/visits { poi_id, lat, lon, accuracy, timestamp, client_uuid }`.
3. API loads `poi` + `category.validation_config`, checks `ST_DWithin`, accuracy, age, rate limit, idempotency.
4. On success: inserts `visits`, returns visit with `distance_m`; increments user stats (materialized or counted).
5. On failure: returns `400` with code `TOO_FAR` / `BAD_ACCURACY` / `STALE_FIX`.

### 7.3 Monolith Boundaries (internal modules)

For testability and future extraction, keep internal cohesion:

- `auth` - register/login/jwt/refresh (OAuth as future extension)
- `pois` - categories, pois, staging, search, bbox query
- `visits` - validation strategies, insertion, idempotency
- `ingestion` - ETL, staging diff, admin publish
- `users` - profile, stats, GDPR export/delete
- `tiles` - not a module, external service

Each module has its own router, service, and tests; they communicate via Python imports, not HTTP.

---

## 8. Backend Design

### 8.1 Stack: Postgres + PostGIS + Python/FastAPI (Chosen)

**Why FastAPI:** Fastest ingestion velocity (GeoPandas ecosystem), auto OpenAPI, great async support, sufficient perf for hobby scale (~10 users) and CZ scope. Go would be second choice if ops simplicity of single binary outweighed data-science speed - it doesn't for this domain. Rust is premature optimization.

**PostGIS is non-negotiable:** `geography(Point,4326)` gives correct meters without manual haversine; `GIST` and `ST_DWithin` are required.

### 8.2 Key Dependencies

- `FastAPI` + `pydantic v2` + `SQLAlchemy 2.0` + `asyncpg` + `alembic`
- `PostGIS` via `geoalchemy2`
- `authlib` or `python-jose` + `passlib[argon2]`
- `redis` for cache/rate limit
- ETL: `geopandas`, `shapely`, `pyproj`, `osmium`, `pyrosm`

### 8.3 Validation Extension Point (Strategy Pattern)

```python
class ValidationStrategy(Protocol):
    def validate(self, fix: GpsFix, poi: Poi, cat: Category) -> ValidationResult: ...

strategies: dict[str, ValidationStrategy] = {
  "proximity": ProximityStrategy,  # v1 for all
  # v2: "photo": PhotoStrategy, "quiz": QuizStrategy
}
```

`Category.validation_config.strategy` selects implementation; adding a strategy is code, but enabling it per category is still data.

### 8.4 Error Handling

- Use RFC 7807 problem+json for API errors: `{type, title, detail, code}`.
- Distinguish user errors (TOO_FAR) vs client bugs (INVALID_GPS) vs server.
- Log visits with `validation_code` for analytics even on failure.

### 8.5 Security Considerations

- Rate limit `POST /visits` per user + IP (Redis sliding window).
- JWT access 15m, refresh 30d rotation, store `jti` to allow revocation.
- Validate `lat ∈ [-90,90]`, `lon ∈ [-180,180]`, `accuracy > 0`.
- No trust in client distance - server computes `ST_Distance`.

### 8.6 Supply Chain Security

- **NPM (all workspaces):** enforce `minimumReleaseAge` ≥ 7 days to mitigate Shai Hulud-style worm attacks. Configure via `pnpm` setting (`minimumReleaseAge: 10080` in `pnpm-workspace.yaml` / `.npmrc`) and verify with `scripts/check-age.mjs`. No package younger than 7d may be installed, even transitively. Lockfile (`pnpm-lock.yaml`) is committed and updates only via reviewed PRs.
- **Python (pip/uv):** apply same 7-day age gate. Pin all deps with `uv.lock`, and enforce in CI that no version was released within last 7 days (`scripts/check-python-age.py`).
- **Automated updates:** Dependabot version updates for npm and uv use a 7-day cooldown, and Dependabot PRs auto-merge only after all required checks pass. Security-update PRs remain disabled because they ignore cooldown and would open before the age gate allows the fix (§21).
- **Vulnerability scanning:** Trivy filesystem scan blocks CRITICAL/HIGH vulnerabilities and secrets, and OSV-Scanner blocks vulnerable lockfile entries. Both run on PRs, pushes to `main`, daily schedule, and manual dispatch.
- **Change control:** `main` is protected. Every change goes through a PR from a branch and is merged only after required checks are green. Direct pushes to `main` are forbidden.
- Lockfiles are source of truth for both ecosystems; CI fails if `pnpm install --frozen-lockfile` or `uv sync --frozen` would change them.

---

## 9. Frontend & Mobile Design

### 9.1 Decision: React (Vite) Web + React Native (Expo)

Web and mobile share a monorepo via `pnpm` workspaces. Shared code lives in `packages/shared` (Zod schemas, API client, geo utils, design tokens) - expect ~30% reuse; map screens and UI are platform-specific. Expo provides managed workflow, foreground location, SecureStore, EAS Build and OTA updates.

### 9.2 Web (Vite + React + TypeScript)

- **Core:** `react`, `react-router`, `tanstack-query`, `zod`, `maplibre-gl`, `shadcn/ui`.
- **Screens:** Map (home), POI detail bottom sheet, Filters drawer, Profile/stats, Lists, Auth, About/attribution.
- **Map home:** vector base + POI GeoJSON source (clustered). Controls: locate-me, zoom, filter chips (soutok/pramen, collected/not). Bottom sheet handles 80% of POI interaction without route change (like hory.app).
- **Planning nicety:** clicking POI shows distance from user / from map center + copy coords + open in mapy.cz.
- **State:** TanStack Query for server cache; local filter state in URL query params (shareable links).

### 9.3 Mobile (Expo)

- **Why Expo:** managed workflow, `expo-location` (foreground), `expo-secure-store` for refresh token, EAS Build + Updates, OTA.
- **Screens mirror web** but bottom tab: Map | List | Profile. List is second-class - map is primary.
- **GPS flow:** `requestForegroundPermissionsAsync` with rationale, show accuracy line, enable "Log visit" only when `accuracy < threshold && distance < radius`. Haptics on success.
- **Permissions copy (for store):** "Location is used to verify you're within X m of a confluence/spring to log a visit. No background tracking."
- **Share packages:** import `packages/shared` for same Zod schemas, same `haversine` helper for optimistic UI before server check.

### 9.4 Design System

Shared tokens (colors per category, radius, icon sets) in `packages/shared`. Web and mobile consume via `tailwind` (web) + `nativewind` (mobile) or style objects. Keep icons consistent: soutok = merging arrows, pramen = droplet.

### 9.5 Offline

- **Tiles:** PMTiles CZ (~300MB). Designed, not shipped. Future: download packs via `protomaps` offline manager.
- **Visits:** shipped. Mobile queues full visit payloads in encrypted SecureStore (`pending_visits_v1`, Android Keystore-backed); web queues in localStorage. Each entry keeps its original capture timestamp, `client_uuid`, `is_mock` and `speed_mps`. Replay sends `offline: true`, preserves the original visit timestamp server-side, and retries automatically on network restoration, foreground/visibility, route changes and a periodic timer. Server idempotency guarantees safe retries.
- **Reads:** cache last `GET /pois?bbox=` in SQLite. Designed, not shipped.
- Offline replays use `offline_max_age_seconds` (default 7 days, per-category configurable) instead of the 300s online stale check; future timestamps remain bounded and the `offline` flag is client-asserted.

---

## 10. Map Stack

- **Base tiles:** OSM Standard raster for v1 velocity (`https://tile.openstreetmap.org/{z}/{x}/{y}.png`) with visible OSM attribution per OSMF tile policy. Web builds its MapLibre v8 raster style in code from a small provider registry that ships only `osm` for now and accepts new raster providers later without touching call sites, plus full style override via `VITE_MAP_STYLE`. Vector PMTiles self-host stays deferred until traffic or styling needs it.
- **Style:** MapLibre v8 raster styles built in code from the active provider. No checked-in bright fork for v1. Custom water emphasis can return as a provider later.
- **Client:** `maplibre-gl` on web with raster sources. On mobile render base tiles through URL templates so the same provider ids work there too. Avoid `mapbox-gl` (license).
- **POI layer:** not baked into tiles (dynamic collected state). Served as `GET /pois/map?bbox=&zoom=&category=&status=&collected=` → GeoJSON with server-side clustering. Points are returned at zoom 14+ or when the viewport holds 1000 or fewer POIs, capped at 1000 points (`truncated: true` when more match); otherwise the server returns a 24x24 grid of cluster features with counts. Web fetches one settled viewport at a time and does not cluster client-side. Cache in Redis keyed by bbox, zoom, and filters 5m (`X-Cache: HIT|MISS|BYPASS`, BYPASS for uncacheable collected-filtered requests).
- **Shading/terrain:** optional hillshade via `dem` source (CUZK DEM) - nice but not v1.

---

## 11. GPS Validation & Anti-Cheat

### 11.1 v1 - Honest Hiker Model

Server computes:

```sql
SELECT ST_Distance(poi.geom, ST_MakePoint(:lon,:lat)::geography) AS dist
-- success if dist <= category.default_radius_m
--   AND fix.accuracy <= category.max_accuracy_m
--   AND abs(now() - fix.timestamp) <= category.max_age_seconds
--   AND not rate-limited
```

- `default_radius_m`: soutok 50m, pramen 30m (springs are precise). Configurable per category.
- `max_accuracy_m`: 50m (reject fixes reporting 200m accuracy - user is indoors). Show "poor GPS" message.
- `max_age_seconds`: 300 (reject cached fixes).
- `offline_max_age_seconds`: 604800 (7 days) for explicit offline replays (`offline: true` with `client_uuid`), which keep their original `timestamp` as `visited_at`.
- Store `fix.accuracy`, `dist`, `validation_code` on `visits` (even failures in separate `visit_attempts` if you want analytics).

### 11.2 UX for Poor GPS

Forests/valleys give 20-30m accuracy even when at point. Strict `dist < 50` + `accuracy < 50` can feel unfair. Consider soft check: `dist < radius + min(accuracy, 30)` but never allow `accuracy > 50`. Tune after field testing; keep server single source of truth, client shows optimistic green when within `radius + accuracy`.

### 11.3 Future Hardening (not v1, but schema-ready)

- Reject `isFromMockProvider` (Android) / `is_simulator`.
- Play Integrity / App Attest token binding.
- Speed check: `distance_between_last_two_fixes / delta_t < 30 m/s` (reject teleport; allow car for approach but not collection).
- Client nonce + HMAC to prevent replay (overkill v1).
- All hardening is pluggable via `ValidationStrategy` without DB change.

---

## 12. Auth, Privacy, Legal

- **Methods (v1):** Email + password (Argon2). No anonymous v1 (simplifies visits). OAuth (Google, Apple) deferred to a later phase; schema reserves `provider`/`provider_sub` but v1 flow is local only.
- **Registration mode:** `REGISTRATION_MODE=open|invite` (env only, no DB flag). `open` registers without a token; `invite` requires a single-use invitation created by an admin. Invitations live in the `invitations` table, may bind one email and grant the `admin` role, expire after 7 days by default, and are stored only as SHA-256 hashes (§13.1, §14).
- **Tokens:** JWT (access 15m, RS256 or HS256), refresh 30d rotation, `jti` stored for revocation on logout/password change.
- **PII:** `users` has `email`, `display_name`, `avatar_url`, `created_at`. No precise home address. `visits` stores POI_id not raw coords beyond validation record.
- **GDPR:** endpoints `GET /me/export` (JSON) and `DELETE /me` (hard delete PII, keep anonymous visit counts if needed). Consent checkbox on register, privacy page.
- **iOS privacy:** `NSLocationWhenInUseUsageDescription` localized.
- **Licensing:** About page credits OSM/ODbL, DIBAVOD, ČGS; include link to offer derived DB if you redistribute OSM-derived data per ODbL §4.6.

---

## 13. API Design

Base: `/api/v1`, OpenAPI via FastAPI, versioned, JSON, RFC 7807 errors.

### 13.1 Endpoints (v1)

```
Auth (v1: local; OAuth deferred):
  GET  /auth/config              -> {registration_mode: open|invite}
  POST /auth/register            {email,password,display_name,invite_token?}
                                 invite mode: 403 INVITE_REQUIRED without a valid token
                                 invalid token 403 INVALID_INVITATION
                                 email-bound mismatch 403 INVITATION_EMAIL_MISMATCH
                                 spent token 410 INVITATION_USED|INVITATION_REVOKED|INVITATION_EXPIRED
  POST /auth/invitations/validate {token} -> {valid, email?, expires_at?, reason?}
                                 always 200; reason is invalid|used|revoked|expired
  POST /auth/login               {email,password} -> {access,refresh}
  POST /auth/refresh             {refresh} -> {access,refresh}
  POST /auth/logout              (revoke refresh)

Categories:
  GET  /categories               -> [{id,slug,name,icon,color,config}]
  GET  /categories/{slug}

POIs:
  GET  /pois?bbox=&category=&status=published&search=&collected=all&limit=&offset=
  GET  /pois/map?bbox=&zoom=&category=&status=published&collected=all
                                 (map payload: points or server clusters, §10)
  GET  /pois/{id}
  GET  /pois/{id}/visits         public: {visit_count, last_visit_at}
                                 signed in: adds entries, rating_count, average_rating,
                                 entry transport and photos
  GET  /pois/near?lat=&lon=&radius_m=&category=&status=published&search=&collected=all
                                 (alternative to bbox for list view)
  collected=all|collected|not_collected; anonymous collected=collected returns
  an empty result, anonymous not_collected behaves as all

Visits:
  POST /visits                   {poi_id, lat,lon, accuracy,timestamp, client_uuid}
                                 -> {..., visit_rank, points_awarded, points_breakdown,
                                     total_points, next_revisit_at, revisit_capped}
                                 409 REVISIT_COOLDOWN {next_revisit_at} before cooldown
  GET  /visits/me                (history)
  GET  /visits/me?poi_id=        (check if collected)
  PUT  /visits/{id}/review       {rating: 1..5, comment?, transport?: walk|bike|car|raft}
                                 owner only, visit book entry
  POST /visits/{id}/photos       {image_base64}: owner-only photo upload, max 5 per visit,
                                 server validates and re-encodes JPEG (max 1024 px long edge)
  DELETE /visits/{id}/photos/{photo_id} owner-only photo removal
  GET  /visit-photos/{photo_id}  public stored JPEG by UUID, cacheable and nosniff
  DELETE /visits/{id}            (undo own visit within 24h, soft delete + ledger reversal)

Leaderboard (public):
  GET  /leaderboard?period=all|year|month&category=&limit=&offset=
  GET  /leaderboard/me?period=&category=  (auth, current user row)

Points:
  GET  /points/me?limit=&offset=          (auth, ledger history)

Users:
  GET  /me                       (profile + stats)
  PATCH /me                      {display_name}
  GET  /me/stats                 {by_category, total, completion_pct}
  GET  /me/export
  DELETE /me

Admin (role=admin):
  POST /admin/ingest/run
  GET  /admin/staging?status=pending&name=
  GET  /admin/staging/candidates (compact pending map points)
  PATCH /admin/staging/{id}     {action: approve|hide|move, geom?, metadata?}
  PATCH /admin/pois/{id}        {geom, status, metadata}
  PATCH /admin/categories/{slug} {config}
  POST /admin/invitations       {role: user|admin, email?, expires_in_days=7, note?}
                                 -> {id, url, role, email, expires_at, created_at}
                                 url is the only place the raw token appears
  GET  /admin/invitations?status=all|pending|used|revoked|expired&limit=&offset=
  POST /admin/invitations/{id}/revoke   (used or already revoked 409)
  GET  /admin/users?q=&status=all|active|inactive&limit=&offset=
                                 -> {items, total, limit, offset}
  PATCH /admin/users/{id}       {is_active} (cannot deactivate self 409)
  GET  /admin/users/{id}/visits?limit=&offset=  (includes rejected rows)
  DELETE /admin/visits/{id}     (soft delete + ledger reversal)
  POST /admin/visits/{id}/reject  (alias for DELETE)
```

### 13.2 Idempotency

`POST /visits` is idempotent on `client_uuid` (offline replay). A repeat for the same user and POI is a revisit, not a duplicate: it is allowed after the category cooldown and awards revisit points. A second call with the same `client_uuid` returns the existing visit with `was_already_collected: true` rather than error - friendly for retries.

### 13.3 Filtering & Pagination

- `bbox` is `minLon,minLat,maxLon,maxLat`. The `bbox` parameter on `/pois` is capped at ~2 degrees width/height to avoid full-table scans. `/pois/near` takes no bbox; it validates `lat`/`lon` and caps `radius_m` at 500 km. `/pois/map` skips the bbox area cap but validates bbox shape and bounds, and its response is capped at 1000 points or a 24x24 cluster grid. Enforce `GIST` usage.
- Pagination `limit<=100`, `offset` or cursor for list view.
- Search uses `unaccent` plus `ILIKE` on `unaccent(name)` and `unaccent(alt_names)`, so unaccented queries match accented names. This slice ships no functional trigram index. LIKE wildcards in user input are escaped. Avoid full-text complexity.

---

## 14. Data Model (DDL Sketch)

```sql
-- Enable
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Categories: taxonomy, data-driven
CREATE TABLE categories (
  id            SERIAL PRIMARY KEY,
  slug          TEXT UNIQUE NOT NULL CHECK (slug ~ '^[a-z0-9-]+$'),
  name          TEXT NOT NULL,
  name_en       TEXT,
  icon          TEXT NOT NULL,
  color         TEXT NOT NULL,
  sort_order    INT NOT NULL DEFAULT 0,
  config        JSONB NOT NULL DEFAULT '{}'::jsonb,  -- validation + metadata_schema
  is_enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Seed: ('soutok','Soutok',...), ('pramen','Pramen',...)

-- POIs: single table for all categories
CREATE TABLE pois (
  id            SERIAL PRIMARY KEY,
  category_id   INT NOT NULL REFERENCES categories(id),
  slug          TEXT UNIQUE,                -- e.g. soutok-vltava-berounka
  name          TEXT NOT NULL,              -- e.g. Soutok Vltavy a Berounky
  alt_names     TEXT[],
  description   TEXT,
  geom          geography(Point,4326) NOT NULL,
  accuracy_m    REAL,                       -- source accuracy if known
  source        TEXT NOT NULL,              -- 'dibavod'|'osm'|'csgs'|'manual'|'merged'
  source_id     TEXT,                       -- original id for traceability
  source_version TEXT,
  confidence    TEXT NOT NULL CHECK (confidence IN ('high','medium','low')),
  status        TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published','hidden','pending')),
  metadata      JSONB NOT NULL DEFAULT '{}'::jsonb, -- validated per categories.config
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON pois USING GIST (geom);
CREATE INDEX ON pois (category_id) WHERE status='published';
CREATE INDEX ON pois USING GIN (metadata);
CREATE INDEX ON pois USING GIN (alt_names);

-- Generic directed relations between POIs (e.g. confluence -> river spring)
CREATE TABLE poi_relations (
  id            SERIAL PRIMARY KEY,
  from_poi_id   INT NOT NULL REFERENCES pois(id) ON DELETE CASCADE,
  to_poi_id     INT NOT NULL REFERENCES pois(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL,
  metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (from_poi_id <> to_poi_id),
  UNIQUE (from_poi_id, to_poi_id, relation_type)
);
CREATE INDEX ON poi_relations (from_poi_id, relation_type);
CREATE INDEX ON poi_relations (to_poi_id);

-- Staging: ingestion candidates before publish
CREATE TABLE staging_pois (
  id            SERIAL PRIMARY KEY,
  category_slug TEXT NOT NULL,
  name          TEXT NOT NULL,
  geom          geography(Point,4326) NOT NULL,
  source        TEXT NOT NULL,
  source_id     TEXT,
  confidence    TEXT NOT NULL,
  metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reason        TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON staging_pois USING GIST (geom);

-- Users
CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  email         TEXT UNIQUE NOT NULL,
  display_name  TEXT NOT NULL,
  password_hash TEXT,                       -- null only if future OAuth-only accounts
  provider      TEXT,                       -- 'local' for v1, 'google'/'apple' reserved for later
  provider_sub  TEXT,
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ,
  preferences   JSONB NOT NULL DEFAULT '{}'::jsonb
);
CREATE UNIQUE INDEX ON users (provider, provider_sub) WHERE provider_sub IS NOT NULL;

-- Refresh tokens (for revocation)
CREATE TABLE refresh_tokens (
  id            SERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  jti           TEXT UNIQUE NOT NULL,
  expires_at    TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Invitations: single-use invite-only registration (§12)
CREATE TABLE invitations (
  id                 SERIAL PRIMARY KEY,
  token_hash         TEXT NOT NULL UNIQUE,   -- sha256 hex of the raw token, never the raw token
  role               TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  email              TEXT,                   -- optional binding, lower(email) enforced
  note               TEXT,                   -- admin memo, max 500 chars
  created_by_user_id INT REFERENCES users(id) ON DELETE SET NULL,
  used_by_user_id    INT REFERENCES users(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at         TIMESTAMPTZ NOT NULL,   -- required; the API applies the 7-day default
  used_at            TIMESTAMPTZ,
  revoked_at         TIMESTAMPTZ,
  CHECK (email IS NULL OR email = lower(email)),
  CHECK (note IS NULL OR char_length(note) <= 500)
);
CREATE INDEX ON invitations (created_at DESC);
CREATE INDEX ON invitations (email) WHERE email IS NOT NULL;

-- Visits: immutable log, revisits are normal rows
CREATE TABLE visits (
  id            SERIAL PRIMARY KEY,
  user_id       INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  poi_id        INT NOT NULL REFERENCES pois(id) ON DELETE RESTRICT,
  client_uuid   TEXT UNIQUE,                -- idempotency for offline
  visited_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  fix_geom      geography(Point,4326),      -- where device thought it was
  fix_accuracy_m REAL,
  fix_timestamp TIMESTAMPTZ,
  distance_m    REAL,                       -- server-computed ST_Distance
  is_verified   BOOLEAN NOT NULL DEFAULT TRUE,
  validation_code TEXT,                     -- 'OK'|'TOO_FAR' etc if storing attempts
  poi_visit_rank INT,                       -- first-visit order per POI; null on revisit
  rating        SMALLINT CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  comment       TEXT CHECK (comment IS NULL OR char_length(comment) <= 500),
  transport     TEXT CHECK (transport IS NULL OR transport IN ('walk','bike','car','raft')),
  reviewed_at   TIMESTAMPTZ,
  deleted_at    TIMESTAMPTZ,                -- 24h undo is a soft delete
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON visits (user_id);
CREATE INDEX ON visits (poi_id);
CREATE INDEX ON visits USING GIST (fix_geom);
CREATE INDEX ON visits (user_id, poi_id, visited_at DESC);
CREATE INDEX ON visits (poi_id, visited_at DESC);

-- Re-encoded visit photos (max 5 per visit, uuid public id)
CREATE TABLE visit_photos (
  id            UUID PRIMARY KEY,
  visit_id      INT NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  sort_order    SMALLINT NOT NULL CHECK (sort_order BETWEEN 0 AND 4),
  image_data    BYTEA NOT NULL,
  mime          TEXT NOT NULL DEFAULT 'image/jpeg' CHECK (mime = 'image/jpeg'),
  width         INT NOT NULL CHECK (width > 0),
  height        INT NOT NULL CHECK (height > 0),
  byte_size     INT NOT NULL CHECK (byte_size > 0),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON visit_photos (visit_id, sort_order);

-- Append-only points ledger: awards, discovery bonuses, revisits, reversals
CREATE TABLE point_events (
  id                SERIAL PRIMARY KEY,
  user_id           INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  poi_id            INT REFERENCES pois(id) ON DELETE SET NULL,
  visit_id          INT REFERENCES visits(id) ON DELETE SET NULL,
  reverses_event_id INT REFERENCES point_events(id) ON DELETE SET NULL,
  kind              TEXT NOT NULL CHECK (kind IN
                    ('visit','discovery_bonus','revisit','reversal','achievement','adjustment')),
  points            INT NOT NULL,
  metadata          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON point_events (user_id, created_at DESC);
CREATE INDEX ON point_events (poi_id, created_at DESC);
CREATE UNIQUE INDEX ON point_events (visit_id, kind)
  WHERE visit_id IS NOT NULL AND reverses_event_id IS NULL;
CREATE UNIQUE INDEX ON point_events (reverses_event_id)
  WHERE reverses_event_id IS NOT NULL;

-- Optional: visit attempts (failures for analytics, not required v1)
-- CREATE TABLE visit_attempts (...)

-- Materialized or view for stats (compute on read for v1)
-- SELECT category_id, count(*) FROM visits JOIN pois ...
```

**Notes:**
- Use `geography` not `geometry` so `ST_Distance` is meters without projection.
- `pois.metadata` is JSONB but validated by app layer against `categories.config.metadata_schema`.
- Keep `staging_pois` separate to avoid polluting `pois` with low-confidence imports.
- `categories.config` also carries `base_points`, `revisit_cooldown_days`, `revisit_points_pct`, and `max_paid_revisits_per_year` (§5.3).
- Migration 005 backfills `visits.poi_visit_rank` for existing first visits, leaves repeat visits null, and awards no retroactive points. Rank assignment uses `max(poi_visit_rank) + 1`, so a deleted visit leaves a gap.
- `point_events` is append-only. Undo writes one negative `reversal` row per positive row and keeps `visits.deleted_at` set instead of deleting history.
- `invitations` has no status column: status is derived as `revoked` when `revoked_at` is set, else `used` when `used_at` is set, else `expired` when `expires_at <= now()`, else `pending`. Migration `007_invitations` creates the table; consumption happens in the same transaction as the user insert.

---

## 15. Infrastructure & DevOps

- **Hosting (hobby scale):** Oracle Always Free VM (Ampere A1 or similar) for v1 - ~10 users. Single VM runs API (systemd/Docker), Postgres + PostGIS, Redis, Martin tile server. Keep Docker Compose so migrating to a larger VM or Hetzner/Fly later is a config change, not a redesign. Scale vertically first; horizontal only if it blows up.
- **DB:** Postgres 16 + PostGIS 3.4, daily `pg_basebackup` + WAL + offsite to R2/object storage. Test restore monthly.
- **Deploy:** Docker Compose (`api`, `db`, `redis`, `tiles`). CI via GitHub Actions: lint+test+build and publish `su-tu-api` and `su-tu-web` images to GHCR. The shared Portainer updater webhook pulls the latest images and redeploys the stack after image publication. EAS Build for mobile. Main is branch-protected; every change lands through a PR after green required checks, never by direct push to `main`.
- **Domains:** `api.su-tu.cz`, `tiles.su-tu.cz`, `su-tu.cz` (web). TLS via Caddy/Traefik + Let's Encrypt.
- **Costs target:** Near-zero infra on Oracle Free Tier + ~€10/yr domain for MVP (excluding MapTiler if used).

---

## 16. Observability & Ops

- **Logging:** structured JSON logs, request_id propagation.
- **Metrics:** `prometheus` endpoint + Grafana (or lightweight `prom` + `node_exporter` on the Free VM); p95 latency, visit success rate, ingestion confidence distribution.
- **Error tracking & alerting:** Telegram bot for alerts (existing bot) - API posts to bot on error/exception, DB down, p95 >1s, ingestion failure. No Sentry in v1.
- **Audit:** log admin publish actions with `user_id` + `staging_id` + diff.

---

## 17. Testing Strategy

- **Backend:** `pytest` + `httpx` + `pytest-asyncio`; unit tests for validation strategies (property-based with `hypothesis` for geo edge cases: poles, antimeridian not needed for CZ but keep), integration tests with ephemeral Postgres (testcontainers). Cover bbox queries, idempotency, auth.
- **Ingestion:** snapshot tests for DIBAVOD→staging diff on fixture PBFs.
- **Frontend:** `vitest` + `playwright` for critical flows (login, map loads, log visit mocked). Mobile: `jest` + `maestro`/`detox` for GPS mock test.
- **Field test:** manual checklist: log soutok in forest (poor GPS), airplane mode idempotency.

---

## 18. Monorepo & Code Organization

```
su-tu/
├── apps/
│   ├── api/                 # FastAPI, alembic, tests
│   │   ├── app/
│   │   │   ├── modules/{auth,pois,visits,users,ingestion}/
│   │   │   └── core/ (config, db, redis)
│   │   └── etl/             # ingestion CLI
│   ├── web/                 # Vite React
│   └── mobile/              # Expo RN
│   └── admin/               # maybe folder inside web with role guard
├── packages/
│   ├── shared/              # zod schemas, api client, geo utils, tokens
│   ├── tsconfig/
│   └── eslint-config/
├── infra/
│   ├── docker-compose.yml
│   ├── tiles/               # martin config, style.json
│   └── caddy/
├── docs/
│   └── design.md            # this file
├── scripts/
└── pnpm-workspace.yaml
```

- **Package manager:** `pnpm` workspaces with `minimumReleaseAge: 10080` (7 days) per §8.6; lockfiles committed, `frozen-lockfile` enforced in CI.
- **Contracts:** `packages/shared` exports Zod schemas used by both API (via `openapi` generation) and clients - single source of truth for `GpsFix`, `Poi`, `Visit`.
- **DB migrations:** `alembic` in `apps/api`.

### 18.1 Developer Setup (Docker-first)

Parity with Oracle Free VM; one command for vibe onboarding.

- **Prereqs:** Docker + Compose (required), Node 20+ / pnpm 9+ and uv / Python 3.12 only for local escape hatch.
- **Start (recommended):** `cp .env.example .env` → `docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build` - builds `api` (FastAPI `--reload` via volume mount), `web` (Vite HMR), plus `db` (PostGIS 16), `redis`, `tiles`. Endpoints: `http://localhost:8000/docs`, `http://localhost:5173`.
- **Escape hatch (optional):** run `pnpm dev` / `uv run fastapi dev` locally against the same docker infra (`db`, `redis`) for faster loops - same code, same env.
- **Lockfiles & age gate:** `pnpm install --frozen-lockfile` and `uv sync --frozen` enforced; §8.6 7-day `minimumReleaseAge` check runs in CI and can be run locally (`pnpm audit`, `pip-audit`).

---

## 19. Roadmap - Isolated Sessions

Each future session must be small, reference its section, and update the decision log if it diverges.

| Phase | Session (isolated) | Section | Deliverable |
|-------|--------------------|---------|-------------|
| 0 | ETL spike - prove confluence derivation | §6 | Python notebook + fixture showing 10 confluences from DIBAVOD+OSM |
| 0 | Schema & seed - categories + pois + visits DDL | §14 | Alembic migration + seed for 5 sample POIs |
| 1 | Auth - email + password + JWT | §12, §8 | `POST /auth/*` working, web login |
| 1 | POI read API - bbox+filter+search | §13, §8 | `GET /pois`, `GET /categories`, Redis cache |
| 1 | Visit write API - validation + idempotency | §11, §8 | `POST /visits` with strategy |
| 1 | Web map - base tiles + POI layer | §9, §10 | Vite app with MapLibre, clustering, filters, locate |
| 1 | Mobile map - Expo port of web map | §9 | EAS build, GPS → visit flow |
| 1 | Profile & stats | §8, §9 | `GET /me/stats`, UI |
| 1 | Admin staging UI | §6 | Review/move/publish screen |
| 2 | Ingestion automation | §6 | Weekly cron + staging diff |
| 2 | Tile self-host | §10 | PMTiles on R2 + Martin |
| 2 | Hardening & rate limits | §11 | Speed check, mock flag |
| 3 | Offline queue & tile packs | §9.5 | AsyncStorage + sync |
| 3 | New category (churches/caves) | §5 | Demonstrate extensibility without migration |
| 3 | Social (leaderboard, badges) | §4 | If retention needs it |

Order is flexible; dependencies: Schema before APIs; Auth before Visits; POI read before Map; ETL before Admin.

---

## 20. Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Confluence position disputes (DIBAVOD vs reality) | User at "real" confluence fails check | Admin move tool + accuracy circle + `radius + accuracy` soft check; field test 20 sites |
| Spring data spam (3000 low-value) | Collection feels meaningless | Curate to ~1200, confidence gate, hide `low` by default |
| RN code-share assumption | Timeline slip | Scope shared package honestly (~30% reuse); budget for two UIs |
| OSM/DTD license surprise | Legal trouble | Attribute clearly, keep `source_id`, legal review before launch |
| GPS poor in valleys | Support tickets | Tune `max_accuracy_m`, show actionable message, allow manual "appeal" later |
| Apple rejection (location) | Launch block | Precise `NSLocationWhenInUseUsageDescription`, no background request |
| Map costs | Runaway bill | PMTiles self-host cap, bbox area limit |
| Single VM failure | Downtime | Daily backup, tested restore, status page |

---

## 21. Decision Log

| Date | Decision | Rationale | Reversible? |
|------|----------|-----------|-------------|
| 2026-09-01 | Postgres+PostGIS+FastAPI lean monolith | Velocity for ingestion, sufficient for hobby scale + CZ scope | Yes - extract ETL later |
| 2026-09-01 | React Web (Vite) + RN (Expo) monorepo, shared package | MapLibre maturity, single-language (TypeScript) monorepo | Yes - can add alternative mobile later |
| 2026-09-01 | Vector tiles PMTiles/R2 or MapTiler, MapLibre GL | OSM compliance, offline-ready, no Google fees | Yes |
| 2026-09-01 | Single `pois` table with `category_id`, JSONB metadata | Extensibility without migrations | No - foundational |
| 2026-09-01 | Czechia-only, curated ~400+1200 POIs | Focus, data quality over quantity | Expandable |
| 2026-09-01 | v1 honest-hiker GPS check, pluggable hardening | Ship faster, log for future audit | Additive |
| 2026-09-01 | No offline maps v1, but idempotent API | Avoid scope creep | Additive |
| 2026-09-01 | Email + password auth (OAuth deferred) | Minimal v1, easy local dev, OAuth additive later | Additive |
| 2026-09-03 | OSM raster with minimal provider registry shipping only osm plus custom style override, vector PMTiles deferred | Velocity for hobby scale, OSM policy fits current traffic, registry keeps future providers additive without touching call sites | Yes |
| 2026-09-04 | ETL spike proves 10 real soutoky via OSM intersections through existing build_diff dry-run, DIBAVOD geometry deferred | A02 terms and download awkward, bytes never committed; Overpass fallback documented; Strahler stubbed, no DEM snapping; Melnik pin moved to derived land wedge tip | Yes - full A02 parse and DEM snapping deferred to Phase 2 |
| 2026-09-04 | Soutok pins go on the visitable land wedge tip with a deterministic fallback chain, 100 percent automation with confidence-routed review | Keeps the 50 m radius on walkable ground for wide rivers; chain is tip, crossing, river-mouth rule, culvert-entry rule, so no candidate ever blocks the import and admin only reviews low-confidence rows | Yes - thresholds and rule order tunable |
| 2026-09-04 | Inaccessible POIs (private land and similar, hory.app parity) deferred as known gap | Needs status and metadata modeling plus filter, stats and visit semantics; tracked in §22 Q10 | Yes - additive |
| 2026-09-04 | Full-CZ hybrid confluence build: DIBAVOD A02 topology plus geometric Strahler plus Geofabrik name and polygon proxy, DEM deferred with dem_snapped=false, pin fallback tip/crossing/mouth/culvert with QA counts, fixture real_confluences_cz.json via ingest build_diff to staging pending | Neither source alone suffices (A02 has no polygons, OSM has no stable topology); keeps 50 m radius on walkable ground where polygons exist; Q9 measured in coverage report (93.6 percent lacking polygons, mouth 0, culvert 0); scale corrects §6.5 to about 7400 named junctions | Yes - thresholds and rule order tunable |
| 2026-09-04 | Melnik tip from a single merged water polygon rejected on map check, verified spike tip kept, builder row hidden not deleted | find_wedge_tip needs two separate river polygons; one merged ring picks a water vertex. Fixture labe-vltava back to crossing rule, tip count 0 until dual-polygon input lands | Yes - re-pin when dual polygons available |
| 2026-12-11 | Bulk OSM spring import publishes 2,460 named, public, non-seasonal springs directly with requires_review=false; unnamed, seasonal, intermittent, and private springs skipped; staging review deferred | User approved the quality gate for the downloaded Czechia PBF; map needs real prameny now; in-app reports and admin resolution will catch bad pins later | Yes - hide or delete by osm source id, no visits yet |
| 2026-12-10 | Append-only `point_events` ledger, totals are a sum of rows | Every award is explainable; undo, audit, and future achievements fit without recomputing visits | Yes - a derived view can replace it |
| 2026-12-10 | Bounded elevation curve `1 + elevation_m / (elevation_m + 1000)`, cap 2.0, Strahler fallback cap 1.6 | Rewards effort and stays bounded for global expansion; springs carry elevation, confluences carry stream order | Yes - tune constants |
| 2026-12-10 | Revisit after category cooldown, 25 percent of value, 4 paid revisits per user and POI per rolling year | Encourages return visits without farming; cooldown, percentage, and cap are category config | Yes |
| 2026-12-10 | Undo is a 24h soft delete with ledger reversals, rank and cooldown kept | Keeps leaderboard integrity and audit; rank gaps prevent duplicate first finds | Yes |
| 2026-12-11 | Invite-only registration via an `invitations` table with SHA-256-hashed single-use tokens, a `REGISTRATION_MODE` of `open` or `invite`, and free advisory CI scanning (Trivy, OSV-Scanner) | Live app opens to friends only; revocable, expiring, email-bindable invites beat a shared secret; hashes keep raw tokens out of the DB; free scanners need no token or budget. Trivy CRITICAL and HIGH plus OSV are report-only for this slice because the current lockfiles carry known findings - blocking returns after dependency remediation | Yes - flip to `open`, drop the table; make scans blocking |
| 2026-12-11 | Trivy `v0.77.0` blocks CRITICAL and HIGH findings; dependency remediation fixes the existing lockfile findings; OSV-Scanner stays report-only | A blocking gate keeps vulnerable dependencies out; every finding had a fixed version, so no suppression was needed. OSV stays advisory because it covers a broader advisory feed without a severity filter | Yes - raise or lower the severity threshold |
| 2026-12-12 | Map clustering moves server-side in `GET /pois/map`; web no longer loads full POI sets or clusters client-side. Points are served at zoom 14+ or at 1000 or fewer POIs per viewport, otherwise a 24x24 grid of clusters | 27,400+ published POIs make full-load and client supercluster untenable; one request per settled viewport keeps payloads bounded and caches per bbox and zoom. Replaces the earlier >10k trigger in §10 with the shipped point limit | Yes - tune `MAP_POINT_LIMIT`, `MAP_POINT_ZOOM`, or grid size |
| 2026-12-18 | Each visit can carry a 1 to 5 star rating and optional 500 character comment; the POI visit book shows entries only to signed-in users, while anonymous viewers see only visit count and last visit date | Turns visits into a shared log without exposing who visited to anonymous traffic; one review per visit row keeps undo and soft delete consistent; no new social graph or notification system | Yes - add comment-only edits, moderation, or public summaries later |
| 2026-12-21 | River-mouth fallback for submerged lake/reservoir confluences: when a containing water polygon of at least 10,000 m2 has no wedge tip within 300 m, walk the tributary's connected same-name ways upstream and pin at the first boundary node or crossing, cap 3,000 m, `pin_rule=river_mouth` | Submerged OSM confluences in Nové Mlýny (Dyje a Štinkovka, Dyje a Popický potok, Dyje a Svratka) sat 486-1,177 m from the nearest shore, so the 300 m cap left them mid-lake; the 2026-09-04 fallback chain already named the river-mouth rule but bank_pins.py never implemented it | Yes - recompute bank pins and reapply; rows keep original_lon/lat |
| 2026-12-23 | Achievement badges are computed on read: 12 river-completion badges, all-time global and regional top collector, and first-three confluence podium medals; no new table and no extra points | Fits the read-computed leaderboard and append-only points ledger; undoing a visit or adding confluences stays consistent without backfill, and no scoring economy changes | Yes - add a persisted award ledger if permanent trophies are needed |
| 2026-12-23 | Activity, visit, and streak achievements are read-computed from DB-editable `achievement_definitions` rows seeded with 41 named tiers; definitions hold localized names, artwork, sort order, active flag, and a JSONB rule threshold | Award names and thresholds can change without a migration; keeps the no-ledger model and zero extra points; the profile collapses river and activity grids to earned or in-progress badges with Show more and Show less, so the default card stays compact | Yes - add an admin editor for definitions or a persisted award ledger |
| 2026-12-23 | Eligible river badges use published CZ/SK soutok names in `river_a` or `river_b` with at least 70 confluences after dropping generic creek/canal tokens; top 12 become the catalog with hand-drawn landmark SVG art. Regional honors use `metadata.country` CZ/SK as v1 regions | Frequency plus token filter removes small and colliding creeks while giving 12 representative rivers; vector art stays small and unique; country is the region metadata available today, kraje can replace it later | Yes - re-curate the catalog or add a kraj region registry |
| 2026-12-23 | River badge catalog expanded from 12 to 32 by lowering the confluence threshold to 39 and adding Bečva (with Vsetínská and Rožnovská Bečva aliases), Nitra, Litava, Svitava, and other major named rivers; shared-name multi-river matches (Blanice, Bělá, Bystřice, Olšava, Kamenice, Rakovec) stay excluded | Approved follow-up keeps confluence-count curation but covers mid-sized Czech and Slovak rivers; aliases keep the Bečva system complete, while ambiguous shared names would make a completion badge misleading | Yes - re-curate or add a kraj region registry |
| 2026-12-11 | Named OSM river and stream relations publish one inferred source point per relation as a low-confidence pramen with requires_review=true; no new stream category; source must fall inside the Czech boundary polygon | Covers creeks such as Nizkovicky potok that have no spring node; relation member order gives a usable first point, but low confidence and reports handle wrong sources; boundary polygon blocks foreign border spill | Yes - delete dependent visits, then rows with source_id LIKE osm:relation:% |
| 2026-12-12 | Stream source selection uses the upstream leaf farthest from the relation mouth leaves instead of the first main-stream member; Kyjovka and 247 other CZ relations move to their true source | Kyjovka relation member 1 starts at a southern branch near Kyjov, not the northern source; way direction and mouth leaves distinguish the branches | Yes - recompute fixture and reload stream rows |
| 2026-12-12 | Stream source load skips a matching named spring within 5 km; 184 duplicates hidden, including Handlovka downstream of the lake | Handlovka relation starts after a lake and does not contain the real spring node; normalized name and distance catch the duplicate without a new category | Yes - unhide rows or adjust the 5 km threshold |
| 2026-12-12 | Broaden the stream/spring duplicate guard to significant head roots with stream-type compatibility; 151 more hidden, 335 total | Exact names missed inflected names such as Upa/Pramen Upy, Rokytka/Prameniste Rokytky, and Vlar/Pramen Vlary; type compatibility rejects false pairs like Suchy potok and Suchy jarok | Yes - unhide rows or tighten the matcher |
| 2026-12-12 | River stream sources skip a same-river spring within 15 km when every significant name stem matches; explicit river-source spring names or rare river stems get 30 km; 8 more hidden, 343 total | Nitra relation source sits 7.7 km below Pramen rieky Nitra, Revuca 24.9 km below pramen rieky Revuca, and Vltava 27.5 km below Pramen Vltavy; streams keep the 5 km rule and common stems such as Zlaty potok stay on 15 km so unrelated streams stay published | Yes - unhide rows or change the river radius |
| 2026-12-12 | Suspend the inferred stream-source layer; all 10,445 `osm:relation:*` prameny hidden, including 1,473 pins within 1 km of a same-name confluence |
| 2026-12-13 | OSM spring nodes and wiki-sourced seed coordinates are authoritative; calculated stream sources are subordinate and suppressed by matching spring name or 100 m proximity | User treats OSM and wiki coordinates as source of truth; an official-registry-only tier would drop valid mapped springs | Yes - add a stricter quality tier or adjust the guard | 350 pins sat exactly on a confluence and 4,435 rows came from the mouth-biased first-member method; the previous fixture has the same coordinates, so a revert would not help; real springs and confluences stay published | Yes - restore selected rows from the two stream-source backup snapshots |
| 2026-12-12 | Dataset expands from Czechia to Czechia and Slovakia across confluences, springs, and stream sources; metadata.country is physical location from boundary polygons and may be null outside both; Slovakia rollback hides rows and keeps visits | User requested the neighboring dataset; same PBF pipeline and schemas, no client contract change; physical country supports future country filters without trusting border-spill extracts | Yes - hide rows with country=SK; boundary assignment rerunnable |
| 2026-12-22 | Connected stream sources also emit one way-component source per named component no relation anchors, anchored by a published confluence leaf and keyed `source_id=osm:way:<lowest way id>`; components without such a confluence stay skipped | The relation-only loop missed entire relationless stream components and same-name basins whose relation sits elsewhere, such as Dražovický potok, Lysovický potok, and the Slavkov Němčanský potok; OSM way direction is not trusted to guess an unanchored mouth | Yes - recompute fixture and reload; hide or delete `osm:way:%` rows to roll back |
| 2026-12-21 | Admin user and submission moderation: searchable user list with stats, activate/deactivate accounts, per-user visit list including rejected rows, reject visit as soft delete plus ledger reversal; visit log opens from the POI detail sheet visit count on web and mobile | Gives admins moderation control without erasing audit rows; deactivation blocks logins and access tokens, self-deactivation is rejected; rejected visits leave stats, leaderboard and visit book while the row remains for audit; the visit log modal keeps the POI detail sheet compact | Yes - add hard delete, role management, or restore if needed |
| 2026-12-24 | Time-bound activity badges convert each visit to the POI country's local timezone (`CZ` `Europe/Prague`, `SK` `Europe/Bratislava`, fallback `Europe/Prague`) instead of a fixed Prague zone | Keeps early visits, weekends, seasons, monthly counts, and streaks aligned with where the place actually is; the mapping stays a small registry as the dataset expands | Yes - add more country mappings or per-POI timezone metadata |
| 2026-12-24 | Portainer dev stack serves the production nginx static build instead of exposing Vite dev server publicly | Public Vite dev server was exploited through malformed requests and its node_modules were tampered with; the static nginx build removes the dev server attack surface and matches the production compose web image | Yes - keep Vite only for local development |
| 2026-12-24 | Dependencies upgraded to latest 7-day-age-compliant releases; Trivy and OSV-Scanner block CRITICAL/HIGH and vulnerable lockfiles on PR, main push, daily schedule, and manual dispatch; `main` requires PRs with green checks and no direct pushes | Security incident came from outdated Vite RCE exposed by public dev server and advisory scans that did not gate main; updated locks, blocking scans, scheduled runs, and branch protection enforce the §8.6 supply-chain policy | Yes - add image scanning and automated OpenCode finding agents once GitHub secrets are configured |
| 2026-12-24 | Replace `python-jose` with `PyJWT[crypto]`; override vulnerable transitive npm packages (`css-what`, `domutils`, `minimatch`, `node-forge`) to 7-day-aged fixes | Trivy and OSV flagged `python-jose`/`ecdsa` with no fixed releases and transitive Expo/React Native packages with available fixes; PyJWT removes the vulnerable ECDSA chain and overrides clear the remaining advisories | Yes - revisit overrides when upstream Expo/React Native packages update their dependencies |
| 2026-12-24 | Generalize the Portainer webhook updater to redeploy any stack by name; `su-tu-api` and `su-tu-web` are published to GHCR and the deploy workflow triggers the shared updater after push | Avoids duplicate updater stacks and gives `su-tu` the same image-publish redeploy flow as `gde-su`; stack 81 keeps its DB volume, env vars, ports, and Traefik routes | Yes - add more stacks via `/webhook/restart/<stack_name>` |
| 2026-12-26 | Confluence detail dialog links to persistable `river_spring` edges in generic `poi_relations`, not name matching | Name matching can collide and does not fit future POI categories; one relation table supports any POI-to-POI edge while API reads only persisted relations | Yes - add admin/ETL relation editors if needed |
| 2026-12-26 | Backfill `poi_relations` from existing published confluences and named spring POIs | Existing data needs relations before the API can drop name matching; ETL backfill is idempotent and runs after seed/load | Yes - rerun backfill after bulk POI imports |
| 2026-12-26 | Mobile locate button toggles a pressed follow mode that pans to live position fixes without changing zoom; a rotate-map button toggles between north-up azimuth display and compass-driven heading-up rotation using an inlined MIT Leaflet rotate plugin | Field use needs hands-free following and compass orientation; panTo preserves zoom while following and the plugin keeps tiles and markers aligned in the WebView | Yes - release follow on drag or selection and switch back to north-up |
| 2026-12-27 | Mobile POI detail offers two navigation actions: in-app line-of-sight navigation with a dashed Leaflet line, live distance/bearing HUD and an updatable lock-screen notification via the expo-location next foreground session, plus external navigation through an Android geo: URI with mapy.cz web fallback | Matches the web navigate handoff while adding an offline straight-line guide; expo-location next keeps location and notification updates alive when the app is backgrounded or the screen is locked without extra dependencies | Yes - stop foreground session on exit and keep the external geo handoff |
| 2026-12-27 | Add a local Expo module `sutu-heading` that streams TYPE_ROTATION_VECTOR compass heading without activity lifecycle pausing, and show notification arrow and azimuth relative to current phone heading | Activity-bound expo-location and expo-sensors heading watchers pause on lock screen, leaving the persistent notification's direction frozen; an un-paused rotation vector listener + foreground service keeps arrow and relative azimuth updating while rotating on the lock screen | Yes - disable sensor when navigation stops and fall back to absolute bearing when unavailable |
| 2026-12-27 | Mobile POI detail includes a Share button opening the Android share sheet with the web map link `/?poi=<id>` | Mirrors the web POI deep-link share format so shared links open the selected POI on the web map without adding a mobile URL scheme | Yes - change the shared URL builder or add mobile deep-link handling |
| 2026-12-27 | Web map mirrors mobile follow and rotate controls: locate button toggles live follow mode that centers on each fix without changing zoom, rotate-map button switches between north-up azimuth display and compass heading-up MapLibre bearing, and the POI detail Share button shares the canonical `/?poi=<id>` link | Keeps web and Android navigation UX consistent; follow releases on drag, selection and location error, and heading uses device orientation with a permission request on supported browsers | Yes - tune heading smoothing or add in-app navigation-line parity |

| 2026-12-28 | Each visit can carry an optional means-of-transport vote (`walk`, `bike`, `car`, `raft`) beside its rating; visit book entries show the selected emoji and localized label on web and mobile | The vote enriches the shared visit log without extra scoring or social features; a nullable single-choice column keeps old clients and existing review rows valid | Yes - add scoring, aggregates, or extra modes |
| 2026-12-28 | Visit photos are stored as server-revalidated JPEG bytea rows in `visit_photos` (max 5 per visit, 5 MB decoded upload cap), with ffprobe format/dimension validation and ffmpeg decode, metadata stripping, alpha flattening, downscaling to a 1024 px long edge, and serving fixed image/jpeg from UUID URLs with `nosniff`; visit book lists photos only to signed-in viewers | Server-side re-encoding blocks malware and MIME spoofing, removes EXIF/GPS, and avoids new object-storage infrastructure at hobby scale; system ffprobe/ffmpeg replaces Pillow because Pillow 13.0.0 is blocked by OSV GHSA-rr9w-vmjp-9cg9 with no fixed release; UUID URLs stay non-enumerable and match avatar storage patterns | Yes - add image moderation, object storage, or require authentication for photo bytes |

| 2026-12-28 | Open `su-tu.plevka.cz` public Traefik routers to internet by removing `lan-only@file`; keep LAN routers and invite-only registration; friend invitations now load outside LAN | Invitation URLs use the public domain, so LAN-only middleware blocked external friends with 403 before the app; static nginx and hardened dependencies keep public surface controlled | Yes - re-add LAN-only middleware or narrow public routes if abuse appears |
| 2026-12-28 | Wedge bank pins clip containing water polygon edges to the upstream wedge and select the nearest boundary point; boundary points shared with named-waterway centerlines remain eligible instead of being skipped | Sparse river-bank polygons can lack a vertex near the confluence, so vertex-only selection jumped 85-107 m up one bank at Dubnička, Dubnica and Kanianka with Nitra; skipping shared centerline nodes also moved Prievidza-area tributary mouths (Ťakov, Lelovský potok, Lazný potok) 104-115 m from their near bank nodes. Edge clipping and keeping shared bank nodes refresh all `wedge_tip` rows | Yes - recompute bank pins and reapply after PBF updates |
| 2026-12-28 | Time-boxed OSV ignore for seven `node-forge` advisories until 2027-01-04 so the bank-pin PR can merge while the fixed `node-forge` 1.5.0 is blocked by the 7-day age gate | Seven advisories landed on 2026-12-28 and `node-forge` 1.5.0 was released 2026-12-27, so the blocking scanner and age gate deadlock every PR until 2027-01-03; the package is only pulled by Expo CLI tooling. The expiry forces re-review; upgrade to 1.5.0 and delete the ignore after the gate passes | Yes - upgrade `node-forge` to 1.5.0 and remove `osv-scanner.toml` after 2027-01-03 |
| 2026-12-28 | Dependabot version updates cover npm and uv daily with a 7-day cooldown, grouped minor/patch and separate major PRs; auto-merge is enabled for Dependabot PRs and waits for all required checks. Security-update PRs stay disabled | Dependabot cooldown only applies to version updates; security updates ignore it and would open red PRs until fixes pass the 7-day age gate. Version updates avoid that deadlock, and auto-merge keeps routine maintenance hands-off without weakening branch protection or tests | Yes - enable security-update PRs if GitHub adds age-gate control, or add more ecosystems |
| 2026-12-29 | CI runs `knip --dependencies` on every PR to reject unused npm dependencies; unused direct web/mobile deps were removed and GitHub Actions are pinned to commit SHAs | Prevents the Expo/React graph from accumulating stale packages and closes mutable-tag risk for CI actions; knip is pinned to a 7-day-age-compliant release | Yes - add the same unused-dependency check for Python/uv later if needed |
| 2026-12-29 | A `dependabot-refresh` workflow updates open Dependabot PR branches on main pushes, schedule, and manual runs, approves the resulting `action_required` workflow runs, then re-arms auto-merge when missing | Strict branch protection leaves Dependabot PRs behind after any other merge, so auto-merge alone can stall; branch updates made with `GITHUB_TOKEN` start CI in `action_required`, so the refresh job approves only these trusted Dependabot heads | Yes - disable or narrow if branch churn becomes noisy |
| 2026-12-30 | Mobile follow mode glides Leaflet pans across the full GPS interval, throttles heading UI and region refreshes, and updates user/marker layers in place instead of clearing them | Car-follow choppiness came from 250 ms animations restarting at 1 Hz, 10 Hz whole-screen heading rerenders, and full marker DOM teardown after each `moveend`; in-place bridge updates and throttles cut jank without changing follow semantics | Yes - tune intervals or add GPS filtering if car jitter remains |
| 2026-12-30 | Replace stale `node-forge` OSV ignores with a time-boxed ignore for GHSA-p9q2-3w37-w9wr until 2027-01-02 | `node-forge` is no longer present in the resolved lockfile, so its ignores became unused and failed the scanner; `minimatch` 11.0.25 fixes a newly disclosed advisory but is blocked by the 7-day age gate until 2027-01-01. The ignore stays explicitly time-boxed | Yes - bump the `minimatch` override to 11.0.25 after 2027-01-01 and remove `osv-scanner.toml` |
| 2026-12-29 | Offline POI collections persist full visit payloads with original captured timestamp and client_uuid in SecureStore (Android Keystore-backed encrypted storage) on mobile and localStorage on web; replay sends `offline: true`, is accepted by the API with a 7-day configurable `offline_max_age_seconds` window instead of the 300s online stale check, and retries automatically on network restoration, app foreground, visibility change, route changes, and periodic timers while retaining 401/403/429/5xx/network failures | Makes offline collection survive app restarts and sync when connectivity returns; storing the capture timestamp as `visited_at` and keeping idempotent `client_uuid` keeps visit history and cooldowns accurate while server validation remains bounded to 7 days for offline replays (client-asserted offline flag is documented as the trust tradeoff) | Yes - tune `offline_max_age_seconds` or add stronger offline attestation later |
| 2026-12-30 | Mobile supports iOS through Expo Go with SDK 59-aligned Expo modules, live API defaults, location and photo permission strings, Apple Maps external handoff, and foreground navigation and compass fallbacks when Android-only background or heading modules are missing | One Expo codebase keeps Android and iOS parity; Expo Go needs no paid Apple account or Mac, while full iOS background navigation still requires a native build; the fallbacks keep in-app navigation working where expo-location next or SutuHeading is unavailable | Yes - remove fallbacks and require a native build once an Apple Developer account is available |
| 2026-12-30 | Mobile Leaflet gestures use `zoomSnap: 0` and a rAF-throttled pinch-style `_move` path for continuous fractional double-tap-hold slide zoom, retaining and fading tile levels; +/- and slider keep short animated integer steps | Pinch and slide previously snapped or restarted integer zoom animations, producing visible steps; keeping fractional zoom during gestures with Leaflet's tile retention/fade makes zooming fluid while preserving predictable integer controls | Yes - tune slide sensitivity or fall back to integer snaps if fractional zoom causes tile blur |
| 2026-12-30 | Store user preferences in a JSONB `users.preferences` column exposed on `GET /me` and merged through authenticated `PATCH /me/preferences`; the first preference is `show_tips_on_startup` with a client default of true and device-local fallback for guests | Account persistence syncs the startup tips choice across web and mobile, while a merged JSONB column allows future validated preference keys without schema churn; the dedicated endpoint avoids accidental overwrite of other keys | Yes - add validated preference keys to `PatchPreferencesRequest` or move a preference to a dedicated column if queried heavily |
| 2026-12-30 | Web supports two-finger hold distance measurement with pinch/rotate/pitch/pan locked while active; the MapLibre top-right compass click routes through the shared live heading-up versus north-up toggle; both web and mobile request location on map startup and center once without entering follow mode | Brings mobile measurement and rotation behavior to web, removes the native compass reset fighting heading updates, and shows users their position immediately while keeping live follow explicit and permission denial on the existing button fallback | Yes - tune measurement hold threshold or disable startup auto-locate for returning users if permission prompts feel intrusive |
| 2026-12-30 | Both clients show a localized scrollable startup tips dialog covering compass rotation, two-finger measurement, locate/follow, river-spring navigation, and collect/review/photo/offline sync; the do-not-show checkbox persists locally immediately and syncs `show_tips_on_startup` through `PATCH /me/preferences` when signed in, with a profile preferences toggle to re-enable it | Teaches new map gestures and navigation flows without blocking the map, keeps guest preference on-device, and syncs signed-in users across web and mobile; profile control gives a clear way back if tips are dismissed | Yes - add more contextual onboarding or move preferences to a dedicated settings page if tips grow |
| 2026-12-30 | Tips display one card at a time with previous/next arrows and an `n/5` counter on web and mobile; the web top-right compass under zoom controls is a rotation lock toggle that snaps north-up and blocks manual and heading-up rotation when locked, then unlocks and restores heading-up only if it was active | Carousel keeps each tip readable on small screens instead of a long list; rotation lock matches user expectations for the classic map compass control while preserving the separate heading-up control and zoom gestures | Yes - allow looping carousel or add mobile rotation lock if requested |
| 2026-12-30 | Move the "Show tips on startup" preference from the profile page into the Settings sheet on web and into the Settings modal on mobile; cap river and activity achievement grids to the 10 most-completed active items before Show more expands all | Profile stays focused on identity, stats, history and achievements while Settings owns preferences; capping the default grids keeps the profile compact when many badges are in progress | Yes - adjust the collapsed limit or add more preferences to Settings |
| 2026-12-30 | Mobile rotation lock matches web: shared rotation state machine controls compass lock and heading-up, a compass lock button is grouped with mobile zoom controls, locking snaps north-up and pauses heading-up, unlocking restores heading-up only if it was active; mobile manual rotate gestures stay disabled | Preserves web/mobile parity for rotation lock behavior while keeping the existing bottom-right heading-up control separate and avoiding drift between two state machines | Yes - change mobile compass lock placement or allow mobile manual rotation later |
| 2026-12-30 | Settings shows the app version and a localized changelog dialog on web and mobile summarizing recent map, map UX, achievement and offline changes | Surfaces version and release notes where users already look for app preferences without cluttering profile, and keeps the changelog available on both clients | Yes - add versioned changelog history when the app version increments |
| 2026-12-31 | Mobile map enables Leaflet rotate touch gestures (`touchRotate` and `dragRotate`) and centers the compass lock icon inside its circular button; rotation lock disables rotate handling through map options and `dragRotate` while keeping pinch/pan, and two-finger distance measurement locks `touchGestures` as well as `touchZoom` | Users expect two-finger rotation gestures on Android and a centered icon; toggling `touchRotate` and the drag handler preserves zoom and pan while locked, and measurement must disable the combined touch gesture handler used when touch rotation is on | Yes - tune rotate gesture threshold or disable gesture rotation if it conflicts with drag/zoom |
| 2026-12-31 | Map POI load errors render as a fixed/absolute overlay pill on mobile and web, and both clients keep the last error visible across new viewport requests until a successful settled load clears it; mobile shows the localized `map.loadFailed` copy instead of raw server text | Repeated viewport/page failures made the in-flow mobile top bar appear and disappear rapidly, resizing the WebView and jumping the map; an overlay plus sticky error state eliminates layout shift and flicker while preserving recovery clearing | Yes - revisit if error dismissal or an explicit retry action is added |
| 2026-12-31 | Add first-launch permissions onboarding on mobile listing Location, Notifications, and optional Camera with per-row runtime requests (`Grant`), blocked fallback (`Open settings` via `Linking.openSettings()`), permission status refresh on foreground, and seen flag in SecureStore; defer auto-locate and startup tips until onboarding closes, prompt contextually for Location on locate and Camera when taking a visit photo, and add visit camera capture via `expo-image-picker`; web shows an equivalent geolocation permission dialog with Retry/Not now and localStorage seen flag | Gives users a clear upfront permissions rationale without forcing every permission, avoids raw system prompts behind the modal, and keeps camera optional until visit photos need it; web cannot open system settings so Retry requests browser geolocation again | Yes - replace app settings fallback with per-permission native deep link only if OEM settings behavior requires it |
| 2026-12-31 | Bump the `minimatch` override to 11.0.14 to clear GHSA-x3pc-7mcg-p4r2 and add a time-boxed OSV ignore for GHSA-69rp-mmxg-f33g until 2027-01-02 | `minimatch` 11.0.23 and `@isaacs/nonrecursive-glob-match` 1.1.11 fix the remaining advisory but were released 2026-12-25 and are blocked by the 7-day age gate until 2027-01-01; these packages are only pulled by dev tooling, and the expiry forces removal once the gate passes | Yes - bump the override to 11.0.23 and remove the ignore after 2027-01-01 |
| 2026-12-31 | Make F-Droid main repository publishing a broad compatibility goal; default mobile API and web/share links to the public `https://su-tu.plevka.cz` origin, and keep the LAN API only behind the explicit `EXPO_PUBLIC_USE_LAN_API=true` development flag or `EXPO_PUBLIC_API_URL` override | Public installs from F-Droid cannot resolve `su-tu.lan.plevka.cz`; opt-in LAN preset preserves local development while new work avoids proprietary Play Services/Firebase/analytics dependencies and tracks license and AOSP location replacement in §22 | Yes - choose license and replace GMS-dependent location module before actual F-Droid submission |
| 2026-12-31 | Add an Android `dev` build variant via Expo config plugin `withDevVariant`: package `cz.sutu.app.dev`, label `su-tu dev`, `-dev` version suffix, and tracked dev signing keystore (`plugins/dev.keystore`); release remains `cz.sutu.app` with debug signing | Android requires distinct package IDs for side-by-side installation; a separate dev signing key prevents signature collisions with release builds and preserves existing release update identity | Yes - remove tracked dev key if a team release keystore or F-Droid-only signing flow replaces it |
| 2027-01-02 | Bump `minimatch` overrides to 11.0.25 and remove the expired `osv-scanner.toml` ignores | The 7-day age gate now accepts the fixed `minimatch` 11.0.25 and `@isaacs/nonrecursive-glob-match` 1.1.13 releases, clearing GHSA-p9q2-3w37-w9wr, GHSA-x3pc-7mcg-p4r2 and GHSA-69rp-mmxg-f33g without time-boxed ignores | Yes - remove or adjust overrides when Expo/ESLint dependencies update upstream |
| 2027-01-02 | Auto-close the mobile permissions dialog and persist onboarding as seen when all three permissions are granted; skip opening on launch when all are already granted; add `matchingFallbacks = ['debug']` to the dev build type | Users with everything granted should not have to tap Not now, and plain `assembleDev` must resolve debug dependency variants without an extra init script | Yes - revisit if a future optional permission should stay visible after all current rows are granted |
Append new rows when future sessions change direction - do not edit history.

---

## 22. Open Questions

1. **Branding:** confirm `su-tu` vs `sutok` vs new name before App Store.
2. **River name authoritative list:** does DIBAVOD or HEIS provide canonical river naming for soutok labels? Check VÚV license for commercial use even if free.
3. **Radius tuning:** 50/30m is proposal - field test in Bohemian Karst vs flat Labe?
4. **Admin granularity:** single admin vs role `curator` who can publish but not edit categories?
5. **Visit undo window (resolved 2026-12-10):** 24h soft-delete undo with ledger reversal; first-find rank and cooldown are kept (§13.1, §14).
6. **Analytics:** PostHog/self-host vs plausible? GDPR minimal.
7. **Hosting scale-up:** if Oracle Free Tier outgrown, Hetzner vs Fly vs CZ provider (Master Internet)?
8. **Map style:** commission water-emphasis style or fork OMT bright now?
9. **Fallback coverage (measured 2026-09-04, Phase 2 run):** of 7385 kept confluences, 6909 lack both water polygons (93.6 percent, tip falls back to crossing), 473 partial, 3 full. River-mouth rule hits 0 and culvert-entry rule hits 0 at current polygon density (thresholds LAKE_MIN_AREA_M2 10000, CULVERT_MAX_LEN_M 500). Rule definitions: river-mouth rule pins where the tributary centerline crosses the lake or reservoir polygon boundary; culvert-entry rule pins where the tributary centerline enters the `tunnel=culvert` section. Full numbers in `apps/api/etl/fixtures/coverage_report.json/.md`. Follow-up: local 400 m ring geometry per crossing when polygon density allows; tip geometry proven on Melnik (recomputed 14.47458,50.34719). Resolved 2026-12-21: the river-mouth fallback is implemented in `bank_pins.py` (water area >= 10,000 m2, 3,000 m cap, first boundary node or crossing along the tributary's connected same-name ways); the 2026-09-04 zero hits predate that code.
10. **Inaccessible POIs (known gap):** model as `status='inaccessible'` vs metadata flag? Hidden from the map by default with an opt-in filter? Excluded from completion %? Visit logging disabled with an explanation? See hory.app reference behavior before launch.
11. **F-Droid license:** choose a FOSS license (for example GPL-3.0-or-later or Apache-2.0/MIT) and add `LICENSE` plus license metadata before any F-Droid submission.
12. **F-Droid location provider:** replace the Play Services location dependency in `expo-location` with an AOSP `LocationManager`-based Expo module (foreground + background navigation notification) or another FLOSS provider; decide whether to keep a Play build flavor or use the FOSS implementation everywhere.

Track answers here; block launch if any remain open on legal/licensing.

---

## 23. Appendices

### A. API Example - Log Visit

```http
POST /api/v1/visits
Authorization: Bearer <jwt>
Content-Type: application/json

{
  "poi_id": 123,
  "lat": 49.99528,
  "lon": 14.40139,
  "accuracy": 12.5,
  "timestamp": "2026-09-01T10:00:00Z",
  "client_uuid": "550e8400-e29b-41d4-a716-446655440000"
}

200 OK
{
  "id": 456,
  "poi_id": 123,
  "was_already_collected": false,
  "distance_m": 28.4,
  "visited_at": "2026-09-01T10:00:02Z"
}

400 Too Far
{
  "type": "https://su-tu.cz/errors/too-far",
  "title": "Too far from POI",
  "detail": "48.2m away, need within 30.0m (accuracy 12.5m)",
  "code": "TOO_FAR"
}
```

### B. Shared Package Example

```ts
// packages/shared/src/schemas.ts
export const GpsFixSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  accuracy: z.number().positive().max(200),
  timestamp: z.string().datetime()
});
export const PoiSchema = z.object({
  id: z.number(),
  category_slug: z.string(),
  name: z.string(),
  geom: z.tuple([z.number(), z.number()]), // [lon,lat]
  distance_m: z.number().optional()
});
```

### C. References

- hory.app (https://hory.app) - product reference
- DIBAVOD (http://www.dibavod.cz) - Czech hydro data
- OSM `natural=spring`, `waterway=river` - tag docs
- OpenMapTiles + MapLibre GL + PMTiles
- PostGIS `geography` docs

---

**Next step:** Create empty monorepo skeleton (`pnpm-workspace.yaml`, `apps/api`, `apps/web`, `apps/mobile`, `packages/shared`) in next isolated session - Phase 0 ETL spike or Schema & seed. Do not start all phases at once.

