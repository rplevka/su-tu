# Slovakia dataset expansion

Date: 2026-12-11
Status: draft for approval

## Intent

Expand the POI dataset from Czechia to Czechia and Slovakia. Use the same
local Geofabrik PBF pipeline for all three layers: confluences, OSM springs,
and named stream source prameny. Keep Czech POI ids, visits, and seeds
untouched.

## Goals

- Download and verify the Slovakia Geofabrik PBF.
- Extract and load Slovak confluences with the existing PBF pipeline.
- Extract and load Slovak `natural=spring` and `man_made=spring` nodes.
- Extract and load Slovak named river/stream source prameny.
- Add `country` metadata (`CZ`, `SK`, or null) to every POI by physical
  location, and backfill the existing rows.
- Keep 100 m dedup and cross-border duplicate handling.
- Add a Slovakia boundary polygon for stream source filtering.
- Keep the API, web, and mobile contracts unchanged. Slovak POIs appear
  through the existing category filters.
- Update the design decision log for the end of Czechia-only scope.

## Non-goals

- No country filter in the API or UI in this slice.
- No Slovak seeds.
- No new category.
- No DIBAVOD or Slovak hydrogeology merge.
- No DEM or field verification.
- No world or EU import beyond Slovakia.
- No change to visit validation radius or category config.

## Counts

Czechia baseline:

- 7,672 soutoky
- 8,459 prameny
- 16,131 total POIs

Slovakia is expected to add roughly 6,000 to 10,000 POIs, but the exact
number comes from the fixture counts. The PBF is 349 MB.

## Approaches

1. Per-country PBF pipeline with shared parsers and a `--country` flag.
   Chosen. Same code path as Czechia, isolated downloads, simple rollback by
   country metadata.
2. One combined Europe PBF. Rejected. Multi-gigabyte download, slower runs,
   and no benefit for two countries.
3. Overpass for Slovakia. Rejected. The project already uses local PBF for
   full-country extraction and Overpass only for spot checks.

## Country metadata

`metadata.country` means physical location, not source extract. Use the
committed Czech and Slovak boundary polygons.

Add `etl/assign_country.py`:

```bash
uv run python -m etl.assign_country --dry-run
uv run python -m etl.assign_country
```

For every POI it sets:

- `country: "CZ"` when the point is inside the Czech polygon
- `country: "SK"` when the point is inside the Slovak polygon
- `country: null` when it is outside both

The Czech polygon wins on a simplification overlap. The command is idempotent
and prints changed, CZ, SK, and null counts.

Run it after the Slovakia loads and after any future admin publish. It is not
automatic in this slice.

The loaders do not get a `--country` flag. Country is derived from geometry,
so CZ extract border spill and SK extract border spill are both corrected.

## Slovakia boundary

Add `etl/build_country_boundary.py`, a deterministic generator:

```bash
uv run python -m etl.build_country_boundary \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --relation-id 14296 \
  --out etl/fixtures/slovakia_boundary.geojson \
  --simplify-deg 0.0001
```

It assembles the relation outer ring, simplifies with Shapely
`preserve_topology`, and writes a one-feature GeoJSON. Use the same tool to
regenerate the Czech boundary from relation 51684 when needed.

`etl/pbf_stream_sources.py` gains a `--boundary` CLI option. The default
stays the Czech boundary so existing commands do not change. The Slovak run
passes the Slovakia file explicitly.

## Confluence bank pins

The confluence extractor and loader keep the OSM crossing coordinate. The
bank pin pass is a separate mandatory step:

```bash
uv run python -m etl.bank_pins \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --candidates etl/fixtures/osm_confluences_sk.json \
  --out /tmp/opencode/su-tu-pbf/bank-pins-sk.json

DATABASE_URL=postgresql://... uv run python -m etl.apply_bank_pins \
  --json /tmp/opencode/su-tu-pbf/bank-pins-sk.json --dry-run
DATABASE_URL=postgresql://... uv run python -m etl.apply_bank_pins \
  --json /tmp/opencode/su-tu-pbf/bank-pins-sk.json
```

It moves `wedge_tip` and `synthetic_bank` rows to the upstream bank, caps
that movement at 300 m, and preserves primary keys, visits, and metadata.
Inside a lake or reservoir of at least 10,000 m2 with no wedge tip within
300 m, it uses the river-mouth fallback: the tributary connected same-name ways are walked upstream
to its first crossing of the water boundary, capped at 3,000 m
(`pin_rule=river_mouth`). Run it after every confluence load and before
`assign_country`. The 2026-12-11 Slovakia load missed this step. The
2026-12-13 repair moved 4,750 rows.

## Pipelines

Slovakia PBF:

```
tmp/pbf/slovakia-latest.osm.pbf
```

Fixtures:

```
apps/api/etl/fixtures/osm_confluences_sk.json
apps/api/etl/fixtures/osm_springs_sk.json
apps/api/etl/fixtures/osm_stream_sources_sk.json
```

Commands:

```
cd apps/api

uv run python -m etl.pbf_confluences \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --out etl/fixtures/osm_confluences_sk.json

uv run python -m etl.load_pbf_confluences \
  --json etl/fixtures/osm_confluences_sk.json \
  --source-version osm-pbf-sk-2026-12-11

uv run python -m etl.bank_pins \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --candidates etl/fixtures/osm_confluences_sk.json \
  --out /tmp/opencode/su-tu-pbf/bank-pins-sk.json

DATABASE_URL=postgresql://... uv run python -m etl.apply_bank_pins \
  --json /tmp/opencode/su-tu-pbf/bank-pins-sk.json

uv run python -m etl.pbf_springs \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --out etl/fixtures/osm_springs_sk.json

uv run python -m etl.load_pbf_springs \
  --json etl/fixtures/osm_springs_sk.json \
  --source-version osm-pbf-sk-2026-12-11

uv run python -m etl.pbf_stream_sources \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --boundary etl/fixtures/slovakia_boundary.geojson \
  --out etl/fixtures/osm_stream_sources_sk.json

uv run python -m etl.load_pbf_stream_sources \
  --json etl/fixtures/osm_stream_sources_sk.json \
  --source-version osm-pbf-sk-2026-12-11

uv run python -m etl.assign_country --dry-run
uv run python -m etl.assign_country
```

## Dedup and cross-border behavior

- Same pipeline gates as Czechia: named public non-seasonal springs, named
  river/stream relations, first main-stream source node.
- `apply_launch_to_pois` is idempotent on `(source, source_id)`.
- Same OSM object in both extracts has the same node or relation id and is
  skipped as an existing source.
- Different objects within 100 m are deduped by the existing loader.
- Czech seed prameny keep their 1 km guard. No Slovak seeds are added.
- Spring and stream loaders already prefilter every existing prameny row
  within 100 m. Add the same prefilter to the confluence loader so a Slovak
  confluence cannot overwrite a Czech row when confidence differs.
- No loader deletes or overwrites a cross-border row in place.

## Names

Slovak rows keep the app's Czech naming convention for consistency:

- POI name uses `name:cs` when present, else the local `name`.
- Confluence names stay `Soutok <a> a <b>`.
- Metadata keeps the original OSM `name` and `name:cs` where present.

## Admin staging

`etl.assign_country` is the country backfill tool. The admin staging publish
path does not get automatic country assignment in this slice. Run the tool
after an admin publish batch or accept `country=null` until the next run.
This is documented as a known gap, not a silent invariant.

## Rollback

Rollback hides Slovakia rows, it does not delete them:

```sql
UPDATE pois
SET status='hidden', updated_at=now()
WHERE metadata->>'country'='SK';
```

This preserves visits and history. A destructive delete is an explicit admin
decision, not part of this slice. The stream source rollback section keeps
the delete path for a full import mistake, but Slovakia rollback defaults to
hide.

## Testing

- Country assignment: inside CZ, inside SK, outside both, dry-run counts,
  idempotent second run.
- Every existing POI gets a country value or null after the backfill.
- Slovakia boundary fixture rejects known Austrian, Hungarian, Polish, and
  Czech points; accepts Bratislava and Košice.
- Slovak stream source sample resolves inside Slovakia.
- Confluence prefilter prevents low-confidence overwrite within 100 m.
- Idempotent rerun for all three loaders.
- Cross-border duplicate check around the Czech-Slovak border.
- Full API suite, ruff, mypy.
- API bbox around Bratislava returns Slovak POIs.

## Prerequisite

This slice builds on the unmerged `feat/stream-sources` branch. Merge that
stream source work first, or base this branch on it and merge both. The
design assumes the stream source parser, loader, Czech boundary, and 5,996
live stream prameny exist.

## Decision log

Update `docs/design.md` scope line and add a decision-log row for the
Czechia + Slovakia dataset. Keep the Czech-only launch rationale in history.
