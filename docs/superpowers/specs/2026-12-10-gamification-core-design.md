# Gamification Core Design

Date: 2026-12-10
Status: approved
Plan: `docs/superpowers/plans/2026-12-10-gamification-core.md`

## Intent

Reward exploration with points, a leaderboard, and revisits. This is the first
of five planned slices: scoring core, logbook and photos, collections,
achievements, and social activity.

The score should reward breadth, first discovery, and effort. It must stay
bounded for global expansion, especially at high elevations. The rules must be
public in a user-facing rulebook, not buried in code.

## Goals

- Award points for a verified visit.
- First finder bonus, decreasing top-10 bonus, regular points after rank 10.
- Elevation difficulty multiplier with a bounded curve.
- Revisit after a configurable cooldown for a smaller amount of points.
- Ranking API and UI.
- Points ledger with audit and reversal.
- Admin-configurable base points, cooldown, revisit percentage, and cap.
- Public rulebook in `docs/rulebook.md` and a `/rules` web page.

## Non-goals

- No achievements or badges in this slice.
- No collections or povodí groups.
- No logbook comments, ratings, or photos.
- No follows, activity feed, or likes.
- No DEM enrichment yet. Strahler order is the confluence fallback.
- No anti-cheat beyond existing GPS validation and cooldown.
- No points for admin edits or manual adjustments in the UI.

## Current state

`visits` has `UNIQUE (user_id, poi_id)`, so a user cannot visit the same POI
twice. `POST /visits` returns the existing visit for a repeated user and POI
before rate limiting. There is no points table, leaderboard, or cooldown.
Springs have `metadata.elevation_m`; most confluences do not. Confluences have
`metadata.strahler_order`. The profile shows counts and completion, not points.

## Approaches

1. Immutable `point_events` ledger. Chosen. Ranking is a sum, every award is
   explainable, and reversals or future achievements fit.
2. Recompute points from visits on read. Smaller schema, but rank bonuses,
   cooldowns, reversals, and audits become fragile.
3. Store only `users.points_total`. Fast board, no history or explanation.

For revisits:

1. Drop the unique visit constraint and keep idempotency on `client_uuid`.
   Chosen. Revisits become normal visit rows with a `poi_visit_rank`.
2. Separate `revisits` table. More joins and two visit concepts.
3. Keep one visit and log revisits elsewhere. Breaks visit history.

## Scoring rules

All points are integers, rounded with Python `round`.

Base:

- `base_points` from category config, default 100.

Difficulty:

- If `metadata.elevation_m` is present:
  `difficulty = 1 + elevation_m / (elevation_m + 1000)`, bounded by 2.0.
- Else if `metadata.strahler_order` is present:
  `difficulty = min(1.6, 1 + 0.08 * max(0, strahler_order - 1))`.
- Else `difficulty = 1.0`.

Elevation examples:

| Elevation | Multiplier |
|---:|---:|
| 0 m | 1.00 |
| 500 m | 1.33 |
| 1000 m | 1.50 |
| 2000 m | 1.67 |
| 4000 m | 1.80 |
| 8000 m | 1.89 |

Base value:

`value = round(base_points * difficulty)`

Discovery bonus:

- `poi_visit_rank` is the first-visit order for that POI, starting at 1.
  Revisits do not get a rank and do not consume a top-10 slot.
- Rank 1 gets `+100%` of value.
- Rank 2 gets `+90%`.
- Rank 3 gets `+80%`.
- Down to rank 10, which gets `+10%`.
- Rank 11 and later gets no discovery bonus.
- Formula: `pct = max(0, 110 - 10 * rank)` for rank 1 to 10.

Award for a first visit:

`points = value + round(value * pct / 100)`

Revisit:

- Cooldown default 30 days, configurable per category.
- Revisit value is `round(value * revisit_points_pct / 100)`, default 25%.
- No discovery bonus on a revisit.
- Paid revisits are capped at `max_paid_revisits_per_year`, default 4, per
  user and POI in a rolling 365-day window.
- A visit after the cap is allowed but awards 0 points and returns
  `revisit_capped=true`. Capped visits do not consume a paid revisit slot.
- A visit before cooldown is rejected with 409 `REVISIT_COOLDOWN` and
  `next_revisit_at`.

Examples at base 100:

| POI | Value | First finder | Rank 10 | Regular | Revisit |
|---|---:|---:|---:|---:|---:|
| 200 m | 117 | 234 | 129 | 117 | 29 |
| 1400 m | 158 | 316 | 174 | 158 | 40 |

## Data model

### `visits` changes

- Drop unique constraint `uq_visits_user_poi`.
- Add `poi_visit_rank INTEGER NULL`. It is set only on a user's first visit
  to a POI. Revisits leave it null and do not consume a top-10 slot.
- Add `deleted_at TIMESTAMPTZ NULL` for the 24-hour undo. Undo is a soft
  delete, never a row delete, so the discovery rank and cooldown history stay.
- Add index `ix_visits_user_poi_visited` on
  `(user_id, poi_id, visited_at DESC)`.
- Keep `client_uuid` unique for idempotency.
- Backfill existing rows with a first-visit rank:
  `row_number() over (partition by poi_id order by first_visited_at)` over one
  row per user and POI. Existing repeat visits get null rank.

Rank assignment uses `max(poi_visit_rank) + 1` for the POI, not a count, so a
deleted first visit leaves a gap and never gives two users the same rank.

### `point_events`

- `id` serial primary key
- `user_id` integer not null references `users(id)` on delete cascade
- `poi_id` integer null references `pois(id)` on delete set null
- `visit_id` integer null references `visits(id)` on delete set null
- `reverses_event_id` integer null references `point_events(id)` on delete set null
- `kind` text not null check in
  (`visit`, `discovery_bonus`, `revisit`, `reversal`, `achievement`, `adjustment`)
- `points` integer not null
- `metadata` jsonb not null default `{}`
- `created_at` timestamptz not null default now()

Indexes:

- `(user_id, created_at desc)`
- `(poi_id, created_at desc)`
- `(visit_id, kind)` unique where `visit_id is not null` and
  `reverses_event_id is null`
- `(reverses_event_id)` unique where `reverses_event_id is not null`

`point_events` is append-only. A reversal is a negative row that points at the
positive event it reverses. Positive events keep their `visit_id` even when
the visit is soft-deleted.

### Category config additions

Stored in the existing `categories.config` JSONB:

- `base_points`: default 100
- `revisit_cooldown_days`: default 30
- `revisit_points_pct`: default 25
- `max_paid_revisits_per_year`: default 4

Seed migration updates the existing `soutok` and `pramen` rows with these
defaults. Admin category config can edit them.

## Visit flow

`POST /visits` changes:

1. Keep `client_uuid` idempotency first. Return the existing visit and its
   original points.
2. Remove the early return for the same user and POI.
3. Load POI and category. Require `status='published'`; otherwise return 404.
4. Acquire advisory locks in this order: `pg_advisory_xact_lock(2, user_id)`,
   then `pg_advisory_xact_lock(1, poi_id)`. The user lock serializes a user's
   own visits, the POI lock serializes first-visit ranks.
5. Read the latest visit for that user and POI, including soft-deleted rows.
   If it exists and `now < last.visited_at + cooldown`, return 409
   `REVISIT_COOLDOWN` with `next_revisit_at`.
6. If the user has never visited the POI, set
   `poi_visit_rank = max(poi_visit_rank) + 1` for that POI. Otherwise leave it
   null.
7. Insert the visit with `deleted_at = null`.
8. Award points:
   - first visit at rank 1 to 10: base value plus discovery bonus.
   - first visit at rank 11 and later: base value.
   - revisit: revisit percentage, subject to the yearly cap.
9. Write one `visit` or `revisit` ledger row plus one `discovery_bonus` row
   when applicable.
10. Commit and return the visit plus points breakdown.

GPS validation and rate limiting stay before the write. Rate limit order stays
after idempotency.

Undo within 24 hours sets `visits.deleted_at`, writes a negative `reversal`
row for every positive event tied to that visit, and leaves the rank in place.
The next visit by that user to the POI is a revisit, not a fresh first visit,
and still respects the cooldown from the original visit time.

## API

### Visit response extension

`POST /visits` keeps existing fields and adds:

```json
{
  "visit_rank": 3,
  "points_awarded": 180,
  "points_breakdown": {
    "base_points": 100,
    "difficulty": 1.0,
    "base_value": 100,
    "base_awarded": 100,
    "discovery_bonus": 80,
    "revisit_awarded": 0
  },
  "total_points": 1234,
  "next_revisit_at": "2027-01-09T20:00:00Z",
  "revisit_capped": false
}
```

For a revisit, `base_awarded` is 0, `discovery_bonus` is 0, and
`revisit_awarded` is the smaller amount. The three awarded fields sum to
`points_awarded`.

Idempotent retry returns the same `points_awarded` and breakdown.

409 cooldown problem:

```json
{
  "type": "https://su-tu.cz/errors/revisit_cooldown",
  "title": "Revisit cooldown",
  "detail": "This POI can be revisited on 2027-01-09T20:00:00Z.",
  "code": "REVISIT_COOLDOWN",
  "next_revisit_at": "2027-01-09T20:00:00Z"
}
```

### Leaderboard

`GET /leaderboard?period=all|year|month&category=&limit=50&offset=0`

Public. Returns:

```json
{
  "items": [
    {
      "rank": 1,
      "user_id": 3,
      "display_name": "Anna",
      "points": 12340,
      "poi_count": 87,
      "first_finds": 12
    }
  ],
  "total": 1,
  "limit": 50,
  "offset": 0,
  "period": "all",
  "category": null
}
```

`GET /leaderboard/me` returns the same item plus `rank` for the current user.
Authentication required.

Ranking order: points desc, then user_id asc.

`first_finds` counts non-deleted visits with `poi_visit_rank = 1`.
`poi_count` counts distinct POIs with a non-deleted visit row.
Points earned at a POI that is later hidden stay counted, but new visits to a
hidden or pending POI are rejected with 404.

### Points history

`GET /points/me?limit=50&offset=0`, authenticated. Returns ledger rows with
kind, points, POI summary, visit id, and created_at. This lets the profile
explain where points came from.

## UI

Web:

- Profile shows total points, global rank, POI count, and first finds.
- New `/leaderboard` page with period and category filters, top 50, and the
  current user's row pinned.
- POI detail shows base value, discovery bonus availability, visit rank if
  collected, and next revisit date.
- Visit success message shows points earned and a first-finder or top-10 note.
- Admin category config adds the four gamification fields.
- Map header and About link to `/rules`.

Mobile:

- Profile shows total points, rank, and recent point events.
- POI detail shows base value and revisit availability.
- Collect success shows points earned and rank note.
- Leaderboard top 10 sits in the profile, with the current user highlighted.
- Cooldown error shows the next revisit date.

## Rulebook

Canonical document: `docs/rulebook.md`.

Public web page: `/rules`, linked from the map header, About page, and profile.
It explains:

- points per visit
- elevation curve and Strahler fallback
- first-finder and top-10 percentages
- revisit cooldown, percentage, and yearly cap
- ranking order
- worked examples
- admin tunables

The page uses the current category config where possible, so defaults and
actual values do not drift.

## Testing

Scoring unit tests:

- elevation curve at 0, 500, 1000, 2000, 4000, 8000
- Strahler fallback
- missing elevation and Strahler
- rank bonus percentages for ranks 1, 2, 10, 11
- revisit percentage and yearly cap

Visit API tests:

- first visit awards base plus 100 percent
- second visitor gets 90 percent bonus
- rank 11 gets base only
- revisit before cooldown returns 409
- revisit after cooldown awards 25 percent
- fifth paid revisit in a year awards 0 and sets `revisit_capped`
- client_uuid retry returns the same points
- undo soft-deletes the visit, writes one reversal per positive event, and
  keeps the rank plus cooldown
- the next visit after undo is a revisit, not a fresh first visit
- concurrent first visits to one POI get distinct ranks
- two concurrent visits by one user to one POI cannot both pass cooldown
- hidden and pending POIs reject new visits with 404
- points breakdown fields sum to `points_awarded`

Leaderboard tests:

- sums by period and category
- tie order
- current user rank
- hidden POI points remain counted
- `first_finds` excludes soft-deleted visits

Migration tests:

- unique constraint is gone
- existing visits get first-visit ranks with no duplicate ranks
- `deleted_at` exists and is null for existing rows
- point event indexes and reversal uniqueness exist

UI tests:

- profile points and rank
- leaderboard filters
- visit success points message
- cooldown message
- admin config fields
- `/rules` page exists and includes the formula

## Rollout

1. Migration and backfill.
2. Scoring service and ledger.
3. Visit flow changes and reversal.
4. Leaderboard and points history APIs.
5. Web and mobile UI.
6. Rulebook page and docs.
7. Full verification.

No points are awarded retroactively. Existing visits get ranks but no ledger
rows. The production database currently has zero visits, so this only affects
test data.

## Later-slice hooks

- Logbook entries attach to `visits.id`.
- Achievements award `point_events` with kind `achievement`.
- Collections use POI membership and can add completion bonuses.
- Social activities read visit, point, and achievement events.
