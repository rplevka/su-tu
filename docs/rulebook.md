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
- Completing all published confluences of an eligible major river earns its
  landmark badge. The all-time top collector, the top collector in Czechia or
  Slovakia, and the first three collectors at a confluence also earn badges.
  Badges are computed live from current visits and points; undoing a visit
  removes its badge.
- Activity badges reward unique places, total visits, first finds, categories,
  both countries, longest weekly and daily streaks, weekend visits, early
  visits, all four seasons, and five visits in a month. Their names, artwork,
  order, active flag, and thresholds live in `achievement_definitions` and can
  change without a migration.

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
- Dokončení všech publikovaných soutoků vybrané velké řeky přinese odznak s jejím
  charakteristickým místem. Odznak dostane i celkový nejlepší sběratel, nejlepší
  sběratel v Česku nebo na Slovensku a první tři sběratelé na soutoku. Odznaky se
  počítají průběžně ze současných návštěv a bodů; vrácení návštěvy odznak odebere.
- Odznaky aktivity odměňují unikátní místa, celkové návštěvy, první nálezy,
  kategorie, obě země, nejdelší týdenní a denní série, víkendové návštěvy,
  návštěvy před snídaní, čtyři roční období a pět návštěv v měsíci. Jejich názvy,
  obrázky, pořadí, aktivní příznak a prahy jsou uložené v tabulce
  `achievement_definitions` a lze je změnit bez migrace.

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

## Achievements and badges

Profile achievements are computed on read, like the leaderboard. They do not
change points and there is no achievement ledger. Undoing a visit removes badges
that depended on it.

`GET /achievements/me` returns the caller's earned badges, every river badge
with `collected` and `total` progress, every activity badge with `value` and
`target` progress, and summary counts. River badges are ordered by completion
ratio from highest to lowest, with ties broken by the collected confluence
count. Activity badges follow `achievement_definitions.sort_order`. `<img>`
artwork uses `/badges/<key>.svg`.

### River completion badges

A river badge is earned when the caller has a non-deleted visit to every
published `soutok` POI in Czechia or Slovakia whose `metadata.river_a` or
`metadata.river_b` normalizes to that river. Hidden and non-CZ/SK POIs do not
count. Each badge keeps partial progress visible.

Eligible rivers come from a curated catalog selected on 2026-12-23 from the
published CZ/SK `soutok` dataset:

1. Count each normalized `river_a` and `river_b` name.
2. Exclude generic creek, mill race, canal, ditch, and nameless stream words such
   as `potok`, `potůček`, `jarok`, `náhon`, `stoka`, `strouha`, `kanál`,
   `příkop`, `svodnice`, `přítok`, and `rameno`.
3. Exclude names shared by several unrelated waterways, which cannot form one
   river completion badge: `Blanice`, `Bělá`, `Bystřice`, `Olšava`, `Kamenice`,
   and `Rakovec`. `Litava` is kept as a requested exception and counts matches
   in both Czechia and Slovakia.
4. Keep names with at least 39 confluences. `Bečva` groups its `Vsetínská Bečva`
   and `Rožnovská Bečva` branches as aliases and has 113 confluences in the
   union. The catalog has 32 rivers: Vltava 174, Labe 169, Hron 135, Bečva 113,
   Váh 100, Morava 92, Sázava 92, Odra 80, Torysa 76, Topľa 75, Ohře 75, Hornád
   73, Svratka 73, Poprad 67, Lužnice 67, Jihlava 64, Turiec 64, Jizera 64,
   Berounka 61, Oslava 54, Nitra 53, Slaná 48, Rimava 46, Svitava 44, Kysuca 43,
   Dyje 41, Ostravice 40, Otava 40, Laborec 39, Litava 39, Slatina 39, and
   Hnilec 39.

The catalog is static until re-curated, so existing badge keys and artwork stay
stable as new OSM confluences arrive. Each river badge carries a hand-drawn SVG
medallion with a characteristic landmark:

| River | Landmark |
|---|---|
| Vltava | Karlův most a Pražský hrad |
| Labe | Hrad Střekov |
| Morava | Sloup Nejsvětější Trojice v Olomouci |
| Sázava | Český Šternberk |
| Ohře | Hrad Loket |
| Odra | Dolní Vítkovice |
| Svratka | Hrad Špilberk a Petrov |
| Bečva | Hrad Helfštýn |
| Lužnice | Hrad Kotnov v Táboře |
| Jihlava | Brána Matky Boží v Jihlavě |
| Jizera | Suché skály |
| Berounka | Hrad Karlštejn |
| Oslava | Zámek Náměšť nad Oslavou |
| Svitava | Zámek Blansko |
| Dyje | Zámek Vranov nad Dyjí |
| Ostravice | Kostel sv. Bartoloměje v Ostravě |
| Otava | Kamenný most v Písku |
| Litava | Bitva tří císařů u Slavkova |
| Hron | Zvolenský zámok |
| Váh | Trenčiansky hrad |
| Hornád | Spišský hrad |
| Torysa | Šarišský hrad |
| Topľa | Bardejov |
| Poprad | Kriváň a Popradské pleso |
| Turiec | Matica slovenská v Martine |
| Nitra | Bojnický zámok |
| Slaná | Hrad Krásna Hôrka |
| Rimava | Kostol sv. Jána Krstiteľa v Rimavskej Sobote |
| Kysuca | Budatínsky hrad |
| Laborec | Hrad Brekov |
| Slatina | Pustý hrad pri Zvolene |
| Hnilec | Dobšinská ľadová jaskyňa |

### Collector honor badges

- **Top collector**: rank 1 on the all-time, all-category leaderboard with
  positive points. Ties follow the leaderboard: lower `user_id` wins.
- **Region top collector**: rank 1 by all-time points among POIs whose
  `metadata.country` is `CZ` or `SK`; ties use lower `user_id`. In v1 each
  app-country is a region. The region registry can later map to kraje without
  changing the badge contract.
- **Confluence podium**: every non-deleted visit whose `poi_visit_rank` is 1,
  2, or 3 earns a gold, silver, or bronze finder badge for that POI. Deleted
  visits do not earn a podium badge; the stored rank gap remains.

### Activity, visit, and streak badges

Activity badges are seeded into `achievement_definitions` and computed on read
from non-deleted visits to currently published POIs. No rows are written per
user and badges add no points. Each definition row stores `key`, `group_key`,
`name`, `name_en`, `description`, `description_en`, `image_url`, a JSONB `rule`,
`sort_order`, and `is_active`. Editing a row changes the profile response and
new artwork path without a migration; setting `is_active = false` hides it.
The API also exposes `activities` in `GET /achievements/me`; earned activity
badges appear in `earned` with kind `activity`. The profile shows each
definition's localized `description` under its badge title.

Each river and activity badge carries `earned_pct`: the whole-number percentage
of active registered users who currently satisfy that badge rule. It is
recomputed on read from all users' non-deleted visits to published POIs. The
profile shows it as small text under the progress line, using the earned
wording for badges the caller holds and the general wording for locked badges.

| Metric | Rule fields | Value | Default tiers |
|---|---|---|---|
| `unique_places` | `threshold` | Distinct published POIs visited | 1, 10, 25, 50, 100, 250 |
| `total_visits` | `threshold` | Non-deleted visits, revisits included | 10, 25, 50, 100, 250, 500 |
| `first_finds` | `threshold` | Visits with `poi_visit_rank = 1` | 1, 10, 25, 50 |
| `category_unique` | `category_slug`, `threshold` | Distinct published POIs in category | `pramen` 10/50/100, `soutok` 10/50/100 |
| `country_both` | none | Number of CZ and SK with at least one visit, target 2 | 2 |
| `country_each` | `threshold` | Lower of CZ and SK distinct POI counts | 10, 50, 100 |
| `weekly_streak` | `threshold` | Longest run of consecutive ISO weeks with a visit | 2, 4, 8, 12, 26, 52 |
| `daily_streak` | `threshold` | Longest run of consecutive local calendar days | 3, 7, 14, 30, 100 |
| `weekend_visit` | none | 1 when any visit falls on Saturday or Sunday | 1 |
| `early_visit` | none | 1 when any visit starts before 09:00 local time | 1 |
| `four_seasons` | none | Meteorological seasons with at least one visit, target 4 | 4 |
| `monthly_visits` | `threshold` | Largest visit count in one local calendar month | 5 |

Date and time metrics convert each visit to the local timezone of the POI's
country: `CZ` uses `Europe/Prague`, `SK` uses `Europe/Bratislava`, and missing
or unknown countries fall back to `Europe/Prague`. Daily streaks use
consecutive local dates; weekly streaks use consecutive Monday-start ISO weeks.
Streak badges use the longest run in the user's current visit history, so a
later gap does not remove them while the supporting visits remain. A
returned or soft-deleted visit removes its contribution immediately. The 41
seeded names are the Czech and English award names in migration
`010_achievement_definitions`.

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
