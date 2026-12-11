# POI reports and admin resolution

Date: 2026-12-10
Status: draft for approval

## Intent

Let users flag a POI as wrong or unusable and optionally suggest a corrected
location. Give admins one queue to resolve those reports. Keep the report
history queryable through the admin API so a later MCP or agent can triage
and evaluate reports without scraping the UI.

## Goals

- Report a POI with reason `misplaced`, `inaccessible`, or `other`.
- Optional comment. Required for `other`.
- If `misplaced`, optionally suggest a new point by tapping the map.
- Web and mobile both expose the report flow.
- One open report per user and POI, idempotent retry.
- Web admin dashboard lists reports, shows current and suggested points, and
  supports apply suggestion, move manually, hide POI, resolve, and dismiss.
- Admin API supports filters, summary counts, stable JSON, and pagination for
  agents.
- Preserve existing POI ids, visits, and caches.

## Non-goals

- No photo or file evidence in this slice.
- No reporter-facing status page or notifications.
- No public report list.
- No mobile admin dashboard.
- No separate agent API key. Agents use an admin JWT for now.
- No automatic report triage or scoring in this slice.
- No offline report queue in mobile.

## Current state

There is no report model, table, endpoint, or UI. Admin routes live under
`/api/v1/admin` and use `require_admin`. The web admin page is a single
form-based page with staging, move-pin, hide/restore, ingest, and category
sections. Web and mobile each have their own POI detail UI and API client.
POI list responses are cached in memory and Redis for five minutes.

## Approaches

1. Dedicated `poi_reports` table plus public report endpoint and admin report
   endpoints. Chosen. Typed constraints, clear audit trail, simple agent
   contract, no pollution of ingestion data.
2. Reuse `staging_pois` with a report source. Less schema work, but mixes user
   feedback with ingestion candidates, lacks reporter and resolution fields,
   and corrupts staging counts.
3. Generic feedback table for any entity. Flexible but polymorphic, weaker
   constraints, and unnecessary for a POI-only feature.

## Data model

New table `poi_reports`:

- `id` serial primary key
- `poi_id` integer not null references `pois(id)` on delete cascade
- `reporter_user_id` integer not null references `users(id)` on delete cascade
- `reason` text not null check in (`misplaced`, `inaccessible`, `other`)
- `comment` text null, max 2000 chars
- `suggested_geom` geography(Point,4326) null
- `status` text not null default `open` check in (`open`, `resolved`, `dismissed`)
- `resolution` text null check in (`location_updated`, `poi_hidden`, `no_change`, `invalid`)
- `admin_note` text null, max 2000 chars
- `resolved_by_user_id` integer null references `users(id)` on delete set null
- `resolved_at` timestamptz null
- `client_uuid` text null
- `created_at` timestamptz not null default now()
- `updated_at` timestamptz not null default now()

Constraints and indexes:

- Check: `reason <> 'other' OR length(btrim(comment)) > 0`.
- Check: `suggested_geom IS NULL OR reason = 'misplaced'`.
- Unique partial index on `(poi_id, reporter_user_id)` where `status = 'open'`.
- Unique index on `(reporter_user_id, client_uuid)` where `client_uuid` is not null.
- Index on `(status, created_at)`.
- Index on `(poi_id)`.
- GIST index on `suggested_geom`.

Alembic revision `005_poi_reports`, down revision `004_fix_soutok_coord`.

## API

All paths below are under `/api/v1`. JSON, RFC 7807 errors, ISO timestamps.

### Create a report

`POST /pois/{poi_id}/reports`, authenticated user.

Body:

```json
{
  "reason": "misplaced",
  "comment": "The pin is north of the river.",
  "suggested_lon": 14.47523,
  "suggested_lat": 50.34699,
  "client_uuid": "8b4d7f6e-..."
}
```

Rules:

- `POI` must exist and be `published`, else 404.
- `reason=other` requires a non-empty comment.
- `suggested_lon` and `suggested_lat` are allowed only with `reason=misplaced`
  and must be supplied together.
- Max 2000 characters for comment.
- Rate limit: 20 reports per hour per user, fail-open on Redis failure.
- Matching `client_uuid` returns the existing report unchanged with HTTP 200.
- A second open report for the same user and POI is merged into the existing
  row: non-empty comment replaces the old comment, a new suggested point
  replaces the old one, and a changed reason is applied. It returns HTTP 200
  with `deduplicated: true`.
- New report returns HTTP 201 with `deduplicated: false`.

Response:

```json
{
  "id": 12,
  "poi_id": 7268,
  "reason": "misplaced",
  "comment": "The pin is north of the river.",
  "suggested": {"lon": 14.47523, "lat": 50.34699},
  "status": "open",
  "resolution": null,
  "admin_note": null,
  "created_at": "2026-12-10T20:00:00Z",
  "deduplicated": false
}
```

### Admin list

`GET /admin/reports`, admin role.

Query: `status`, `reason`, `poi_id`, `created_after`, `updated_after`,
`limit` (default 50, max 100), `offset`.

`status` defaults to `open`. Use `status=all` to list every status. `total`
respects the filters. The summary endpoint is always global.

Response:

```json
{
  "items": [
    {
      "id": 12,
      "reason": "misplaced",
      "comment": "The pin is north of the river.",
      "status": "open",
      "resolution": null,
      "admin_note": null,
      "created_at": "2026-12-10T20:00:00Z",
      "updated_at": "2026-12-10T20:00:00Z",
      "reporter": {"id": 3, "display_name": "Anna"},
      "poi": {
        "id": 7268,
        "name": "Soutok Litava a Rakovec",
        "category_slug": "soutok",
        "status": "published",
        "lon": 16.8398345,
        "lat": 49.12716
      },
      "suggested": {"lon": 14.47523, "lat": 50.34699}
    }
  ],
  "total": 1,
  "limit": 50,
  "offset": 0
}
```

### Admin detail

`GET /admin/reports/{id}`, admin role. Same shape as one list item, plus
`resolved_by` and `resolved_at`.

### Admin summary

`GET /admin/reports/summary`, admin role. Counts are global and ignore the
list filters. The list `total` covers the filtered set.

```json
{
  "open": 3,
  "resolved": 10,
  "dismissed": 2,
  "by_reason": {"misplaced": 8, "inaccessible": 4, "other": 3}
}
```

### Admin resolve

`PATCH /admin/reports/{id}`, admin role.

Body:

```json
{"action": "apply_suggestion", "admin_note": "Moved to the bank tip."}
```

Allowed actions:

- `apply_suggestion`: move POI to `suggested_geom`, set status `resolved`,
  resolution `location_updated`. 422 when no suggested point exists.
- `move_poi`: requires `lon` and `lat`, moves POI, status `resolved`,
  resolution `location_updated`.
- `hide_poi`: sets POI status `hidden`, report status `resolved`, resolution
  `poi_hidden`.
- `resolve`: no POI change, status `resolved`, resolution `no_change`.
- `dismiss`: status `dismissed`, resolution `invalid`.

Only `open` reports can transition, else 409. `admin_note` is optional and
stored on the report. `resolved_by_user_id` and `resolved_at` are set on
every resolved or dismissed report, including dismiss.

Sibling reports on the same POI:

- `apply_suggestion` and `move_poi` also resolve any other open `misplaced`
  reports for that POI with resolution `location_updated`, and an admin note
  `Auto-resolved by report #<id>`. Open reports with other reasons stay open.
- `hide_poi` resolves every other open report for that POI with resolution
  `poi_hidden`, and the same auto-resolve note.
- `resolve` and `dismiss` do not touch sibling reports.

The PATCH response uses the same full detail shape as `GET /admin/reports/{id}`,
including the updated POI summary.

Moving or hiding a POI invalidates the POI list and near caches through the
shared cache helper. Every action appends an existing structured admin action
log entry with `report.resolve` or `report.dismiss` and before/after values.
The report rows remain the queryable history for agents. No separate audit
table is added in this slice.

### Agent access

The admin endpoints are the agent contract. An admin JWT can list with
filters, page through all results, read full detail, and resolve. JSON field
names and enums are stable. No HTML is required. The summary endpoint gives
counts for a quick triage loop.

## Web UI

POI bottom sheet:

- New Report action.
- Logged-out users see a login prompt.
- Form: reason radio group, comment textarea, submit.
- Choosing `misplaced` reveals "Pick suggested location on map".
- Pick mode closes the sheet, shows a banner, changes the map cursor, and
  places a temporary marker on click.
- Confirm stores the suggested point and returns to the form. Cancel clears it.
- Submit shows inline success or RFC 7807 detail.

Admin page:

- New Reports section above staging.
- Summary counts for open, resolved, dismissed, and by reason.
- Filters: status, reason, POI id.
- Each row shows POI name and id, reason, comment, reporter, current coords,
  suggested coords, created time.
- Actions: Apply suggestion, Move to coords, Hide POI, Resolve, Dismiss.
- Move inputs prefill with suggested coords when present, else current coords.
- Action success refreshes the list and summary.

No embedded admin map in this slice. Each report links to `/?poi={id}` for
the existing map.

## Mobile UI

- Report action in the POI detail sheet.
- Modal form with reason chips, comment input, and submit.
- Misplaced form offers "Suggest on map".
- Map pick mode closes the detail sheet, shows a banner and temporary marker,
  and returns to the form on confirm.
- Logged-out users see a login hint.
- Reports are online-only in this slice. A failed submit shows the server
  detail and keeps the form values.

## Shared contracts

Add report reason, status, resolution, and payload types to
`packages/shared` so web and mobile validate the same enums. Both clients use
the same API paths.

## Error handling

- 401 for unauthenticated report creation.
- 403 for non-admin admin endpoints.
- 404 for missing or unpublished POI.
- 409 for already closed reports.
- 422 for reason/comment/suggestion validation.
- 429 with `Retry-After` when the report rate limit is hit.
- RFC 7807 problem+json for all errors.

## Testing

API:

- Report creation auth, reason validation, other-comment requirement,
  suggestion only with misplaced, published-POI requirement.
- Duplicate open report and client_uuid idempotency.
- Duplicate open report merges comment, reason, and suggested point.
- Rate limit response.
- Admin list filters, default open status, pagination, detail, summary.
- Each PATCH action, 409 on closed, 422 on missing suggestion or coords.
- Sibling auto-resolution for move and hide, with other reasons left open.
- PATCH returns the full detail shape.
- Non-admin 403 and unauth 401.
- Cache invalidation after move or hide.
- Agent-shaped JSON fields and enums.

Web:

- API client paths and payloads.
- Report form validation and login prompt.
- Map pick mode stores and clears the suggested point.
- Admin reports list, filters, summary, and action calls.

Mobile:

- API client paths and payloads.
- Reason selection, comment, and suggestion payload.
- Map pick mode wiring and cancel.
- Offline failure keeps form values.

CI already runs PostGIS and migrations, so the new migration and API tests run
there.

## Rollout

1. Add migration and model.
2. Add shared types and API.
3. Add web and mobile report flows.
4. Add admin dashboard section.
5. Run API, web, mobile, mypy, ruff, and migration checks.
6. Deploy with the normal stack.

No backfill. The table starts empty.
