# OSM spring import for Czechia

Date: 2026-12-10
Status: draft for approval

## Intent

Fill the `pramen` category from the downloaded Czechia OSM PBF. The app
already has the spring taxonomy, validation config, seed rows, mobile and web
filters, and the `score_pramen` filter in `etl/ingest.py`. This slice extracts
real OSM springs, writes a reproducible fixture, and loads the selected rows
as published POIs.

## Gate

Publish only springs that are:

- tagged `natural=spring` or `man_made=spring`
- named with `name`, falling back to `name:cs`
- not seasonal or intermittent (`seasonal`, `intermittent`, `permanence`)
- not `access=private` or `access=no`
- not `disused=yes` or `abandoned=yes`

Snapshot counts:

- 4,866 spring nodes total
- 2,678 with `name`, 3 more with only `name:cs`
- 2,584 pass the gate before spatial dedup
- about 2,500 remain after 100 m dedup

Unnamed, seasonal, intermittent, and private springs are not imported. They
can be staged later if needed.

## Approach

Local PBF extraction, not Overpass. The full Czechia extract is already in
`tmp/pbf/`. Overpass stays a spot-check tool. The parser is read-only and
streaming, like `etl/pbf_confluences.py`.

1. `etl/pbf_springs.py` reads node tags from plain and dense PBF nodes,
   keeps `natural=spring` and `man_made=spring`, and writes the full raw set
   to `etl/fixtures/osm_springs_cz.json` with node id, lon, lat, name, and
   tags. It also prints stats-only counts.
2. `etl/load_pbf_springs.py` applies the gate, maps raw tags to POI rows, and
   loads them through the existing idempotent published-POI path.
3. The API serves the new prameny through the existing `GET /pois` endpoint.
   No API change.

## Loader mapping

- `category_slug`: `pramen`
- `slug`: `pramen-osm-<node_id>`
- `name`: OSM `name`, else `name:cs`
- `source`: `osm`
- `source_id`: `osm:node:<node_id>`
- `source_version`: `osm-pbf-2026-12-10`
- `confidence`: `medium` for every imported row
- `status`: `published`

Metadata:

- `permanence`: `perennial`
- `spring_type`: `spring`, `spring_box`, or `well` from `man_made`
- `drinking_water`: OSM value when present
- `elevation_m`: parsed from `ele` when present
- `access`: OSM value when present
- `water_characteristic`: OSM value when present
- `wikidata`, `wikipedia`, `website`: OSM values when present
- `osm_node_id`: node id
- `requires_review`: `false` for this selected set

## Dedup and seeds

- Existing published prameny within 100 m win, matching the current loader.
- The three seed prameny (`id 3`, `id 4`, `id 5`) are protected. Incoming
  springs within 1 km of a seed are skipped and counted, so the Morava source
  does not appear twice.
- Incoming rows are ordered by confidence then `source_id`, so repeats are
  deterministic.
- The loader is idempotent on `(source, source_id)` and never deletes.

## CLI

```
cd apps/api
uv run python -m etl.pbf_springs \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --out etl/fixtures/osm_springs_cz.json

uv run python -m etl.load_pbf_springs \
  --json etl/fixtures/osm_springs_cz.json \
  --source-version osm-pbf-2026-12-10 --dry-run
```

Then run without `--dry-run`.

## Tests

- PBF parser: plain node, dense node, spring tag, non-spring exclusion,
  `man_made=spring`, name fallback.
- Gate: unnamed, seasonal, intermittent, private, and disused excluded.
- Metadata mapping: drinking water, elevation, spring box, wikidata.
- Loader validation and idempotent counts.
- Full fixture counts and a sample with valid Czechia coordinates.
- Live database verification after load: total prameny, no rows within 100 m
  of another published pramen, seed rows still present.

## Non-goals

- No staging review for this bulk import.
- No DIBAVOD or ČGS merge.
- No reverse-geocoded names for unnamed springs.
- No elevation lookup outside the OSM `ele` tag.
- No new API, web, or mobile UI. The existing pramen filter and droplet marker
  are used.
- No delete of existing prameny.
