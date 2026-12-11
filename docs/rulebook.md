# su-tu scoring rulebook

This document explains how points work in su-tu. It is the canonical rulebook for
the gamification core slice. The web page at `/rules` presents the same rules, and
the API reads the live category config, so the published values and the awarded
values do not drift.

Points are always integers. Rounding follows Python `round`, which rounds half to
even. For example, `39.5` becomes `40` and `38.5` becomes `38`.

## Summary for users (English)

- A verified visit awards the base points for its category, 100 by default.
- Effort raises the value. Elevation uses `1 + elevation_m / (elevation_m + 1000)`
  and is capped at `2.0`. Without elevation, stream order is used and capped at
  `1.6`. Without either, the value stays at the base.
- The first finder of a POI gets a `+100%` bonus. The second gets `+90%`, and the
  bonus drops by 10 percentage points per place down to `+10%` for the tenth visitor. From
  the eleventh visit on there is no discovery bonus.
- A POI can be revisited after 30 days for 25% of its value. Up to 4 paid
  revisits per user and POI are allowed in a rolling 365-day window. A later
  revisit is still allowed but awards 0 points.
- The leaderboard sorts by points descending, then by user id ascending. Points
  can be filtered by all time, the current year, the current month, and category.
- Undo within 24 hours removes the visit and its points. The first-find rank and
  the revisit cooldown stay.

## Shrnutí pro uživatele (česky)

- Ověřená návštěva přinese základní body podle kategorie, ve výchozím nastavení
  100.
- Obtížnost zvyšuje nadmořská výška: `1 + výška / (výška + 1000)`, nejvýše `2.0`.
  Když výška chybí, použije se Strahlerovo číslo toku, nejvýše `1.6`. Bez údajů
  zůstane násobitel `1.0`.
- První nálezce dostane `+100 %`, druhý `+90 %` a bonus klesá o 10 procentních
  bodů až na `+10 %` pro desátého návštěvníka. Od jedenáctého místa bonus není.
- POI lze znovu navštívit po 30 dnech za 25 % hodnoty. Za 365 dní jsou povolené
  nejvýše 4 placené návštěvy na uživatele a POI. Další návštěva je povolená, ale
  přinese 0 bodů.
- Žebříček řadí podle bodů sestupně, při shodě podle ID uživatele vzestupně. Body
  lze filtrovat za celou dobu, aktuální rok, aktuální měsíc a kategorii.
- Undo do 24 hodin návštěvu i její body odebere. Pořadí prvního nálezu a cooldown
  pro opakovanou návštěvu zůstávají.

## Points for a visit

Each visit is scored from the category config of its POI:

| Value | Meaning |
|---|---|
| `base_points` | Base points for a visit, default `100` |
| `revisit_cooldown_days` | Days before the same POI can be revisited, default `30` |
| `revisit_points_pct` | Percentage of the value paid on a revisit, default `25` |
| `max_paid_revisits_per_year` | Paid revisits per user and POI in a rolling year, default `4` |

The base value for a POI is:

```
value = round(base_points * difficulty)
```

A first visit pays the base value plus a discovery bonus. A revisit pays a
percentage of the base value and never pays a discovery bonus.

## Elevation difficulty

When a POI has `metadata.elevation_m`, the difficulty multiplier is:

```
difficulty = 1 + elevation_m / (elevation_m + 1000)
```

Negative elevations are clamped to `0` before the formula. The difficulty
multiplier is bounded by `2.0`, so elevation alone never raises the base value
above twice `base_points`; discovery bonuses apply on top. The curve rises quickly
at low elevations and then flattens.

| Elevation | Difficulty | Value at 100 base |
|---:|---:|---:|
| 0 m | 1.0000 | 100 |
| 200 m | 1.1667 | 117 |
| 500 m | 1.3333 | 133 |
| 1000 m | 1.5000 | 150 |
| 1400 m | 1.5833 | 158 |
| 2000 m | 1.6667 | 167 |
| 4000 m | 1.8000 | 180 |
| 8000 m | 1.8889 | 189 |
| limit | 2.0000 | 200 |

## Strahler fallback

When elevation is missing but the POI has `metadata.strahler_order`, the
difficulty multiplier is:

```
difficulty = min(1.6, 1 + 0.08 * max(0, strahler_order - 1))
```

| Strahler order | Difficulty |
|---:|---:|
| 1 | 1.00 |
| 2 | 1.08 |
| 3 | 1.16 |
| 4 | 1.24 |
| 5 | 1.32 |
| 6 | 1.40 |
| 7 | 1.48 |
| 8 | 1.56 |
| 9 and higher | 1.60 |

Malformed elevation is treated as missing. If no usable elevation or stream order
remains, difficulty is `1.00` and the value equals the base points.

## First finder and top-10 bonus

`poi_visit_rank` is the first-visit order for a POI, starting at 1. Only a user's
first visit to that POI gets a rank. Revisits leave the rank empty, do not consume
a top-10 slot, and never receive a discovery bonus.

The discovery bonus percentage is:

```
bonus_pct = max(0, 110 - 10 * rank)
```

| Visit rank | Discovery bonus |
|---:|---:|
| 1 | +100% |
| 2 | +90% |
| 3 | +80% |
| 4 | +70% |
| 5 | +60% |
| 6 | +50% |
| 7 | +40% |
| 8 | +30% |
| 9 | +20% |
| 10 | +10% |
| 11 and later | 0% |

A first visit pays:

```
points = value + round(value * bonus_pct / 100)
```

Rank assignment uses the highest existing rank for the POI plus one, not a count
of visits. A deleted first visit therefore leaves a gap and two users never share
the same rank.

## Revisits

A user can visit the same POI again after the category cooldown, 30 days by
default. The cooldown is measured from the previous visit time, including a
soft-deleted visit.

A revisit pays:

```
points = round(value * revisit_points_pct / 100)
```

The default percentage is `25`. A revisit never receives a discovery bonus.

Paid revisits are capped per user and POI at `max_paid_revisits_per_year`, default
`4`, in a rolling 365-day window. Only positive, unreversed `revisit` ledger rows
count toward the cap. Capped visits:

- are still allowed and recorded,
- award `0` points,
- return `revisit_capped: true`,
- do not consume a paid revisit slot.

A visit before the cooldown ends is rejected with HTTP `409` and problem code
`REVISIT_COOLDOWN`. The response includes `next_revisit_at`.

## Ranking

The leaderboard uses this order:

```
ORDER BY points DESC, user_id ASC
```

Points are the sum of all ledger rows, reversals included. Ties go to the lower
user id. Users with zero or negative points are not listed.

`GET /leaderboard` accepts `period=all|year|month` and an optional category slug.
`year` starts on January 1 of the current UTC year. `month` starts on the first
day of the current UTC month. `all` has no start.

Each row includes:

- `points`: ledger sum in the period and category.
- `poi_count`: distinct POIs with a non-deleted visit in the period.
- `first_finds`: non-deleted visits with `poi_visit_rank = 1` in the period.

Points earned at a POI that is later hidden stay counted. New visits to a hidden
or pending POI are rejected with `404`.

## Undo

A user can undo their own visit within 24 hours. Undo is a soft delete:

- the visit is marked with `deleted_at` and is excluded from visit counts,
- every positive ledger row for that visit gets one negative `reversal` row,
- the first-visit rank stays in place,
- the revisit cooldown still starts from the original visit time.

The next visit after undo is a revisit, not a fresh first visit.

## Worked examples

Examples use the default `base_points = 100`, `revisit_points_pct = 25`, and a
first visit by the first finder unless stated otherwise.

### POI at 200 m

```
difficulty = 1 + 200 / (200 + 1000)
           = 1 + 0.166666...
           = 1.166666...
value      = round(100 * 1.166666...)
           = 117
```

| Case | Calculation | Points |
|---|---|---:|
| Rank 1, first finder | `117 + round(117 * 100 / 100)` | 234 |
| Rank 10 | `117 + round(117 * 10 / 100)` = `117 + 12` | 129 |
| Rank 11 or later | `117` | 117 |
| Revisit at 25% | `round(117 * 25 / 100)` = `round(29.25)` | 29 |

### POI at 1400 m

```
difficulty = 1 + 1400 / (1400 + 1000)
           = 1 + 0.583333...
           = 1.583333...
value      = round(100 * 1.583333...)
           = 158
```

| Case | Calculation | Points |
|---|---|---:|
| Rank 1, first finder | `158 + round(158 * 100 / 100)` | 316 |
| Rank 10 | `158 + round(158 * 10 / 100)` = `158 + 16` | 174 |
| Rank 11 or later | `158` | 158 |
| Revisit at 25% | `round(158 * 25 / 100)` = `round(39.5)` | 40 |

The revisit at 1400 m shows half-to-even rounding: `39.5` becomes `40` because 40
is the even neighbour.

## Admin tunables

Admins can change these values per category in `categories.config`:

| Key | Default | Effect |
|---|---:|---|
| `base_points` | 100 | Base points before difficulty and bonuses |
| `revisit_cooldown_days` | 30 | Days before a revisit is allowed |
| `revisit_points_pct` | 25 | Percentage paid on a revisit |
| `max_paid_revisits_per_year` | 4 | Paid revisits per user and POI per rolling year |

Changes apply to future awards. Existing ledger rows keep their awarded points,
so history and the leaderboard stay stable after a config change.

## Points ledger

Every award is stored in `point_events` as an append-only row. A visit writes one
`visit` row, a top-10 first visit also writes one `discovery_bonus` row, and a
revisit writes one `revisit` row. Undo writes one `reversal` row per reversed
positive row.

The ledger makes every point explainable and allows an audit of any total.
Positive rows keep their `visit_id` after a soft delete.
