# su-tu ETL

Ingestion CLI per design section 6 (Data Sourcing & Ingestion).

## ETL spike - real confluences (section 6.2)

Spike proving 10 real soutoky from DIBAVOD A02 + OSM via
`etl/spike_real_confluences.py` into `etl/fixtures/real_confluences_10.json`
(validated with `uv run python -m etl.ingest --dry-run --fixture etl/fixtures/real_confluences_10.json`).

Sources (manual download, bytes never committed):

- DIBAVOD A02 vodni toky jemne useky (VUV TGM,
  https://www.dibavod.cz/27/struktura-dibavod.html), object A02 74.92 MB SHP
  ZIP, fields NAZ_TOK/TOK_ID/UTOKJ_ID/UTOKJN_ID, referenced 2026-09-04.
  Free for non-commercial with attribution - verify current terms before
  automating. SHP bytes stay in /tmp, never committed. For this spike the
  geometry comes from the Overpass fallback; dibavod=true means expected in
  A02 per structure plus HEIS viewer, to be verified by a full A02 parse in
  Phase 2.
- Geofabrik Czechia regions
  (https://download.geofabrik.de/europe/czech-republic.html), single kraj PBF
  (e.g. jihomoravsky-latest.osm.pbf) stays the Phase 2 vehicle, ODbL. Not
  downloaded in this spike - Overpass was sufficient.
- Overpass fallback query 2026-09-04, bbox 48.9,16.0,49.6,17.0,
  `way["waterway"="river"]["name"]`, endpoint
  https://overpass-api.de/api/interpreter, ODbL. Returned 94 ways, 10
  intersections via shapely (1 m tolerance), deduped within 100 m.
- Dry-run result: 10 kept / 1 deduped / 0 filtered from 11 raw,
  high=4 medium=5 low=1 review_required=1.

Method: axes intersection within 1 m tolerance, OSM name attach from
intersecting way tags, Strahler stubbed (5 merged / 3 single with names / 1
low), no DEM snapping. launch_volume.py untouched.

Pinning convention (2026-09-04): soutok pins sit on the visitable tip of
the land wedge between the two rivers, not the mid-water centerline
crossing (`find_wedge_tip` in `spike_real_confluences.py`: nearest
water-land boundary vertex to the crossing inside the upstream wedge
sector, from OSM `natural=water` + `water=river` polygons). Applied to
Melnik Labe+Vltava: seed coordinate 14.47450,50.34890 (bank, 155 m off)
replaced by derived wedge tip 14.47523,50.34699 (85 m ESE of the
14.47436,50.34751 centerline crossing, on the water boundary). Small-river
pins keep their crossing coordinates (tip and crossing differ by meters).

## Full-CZ build - Phase 2 (section 6.2, section 19)

Builder `etl/build_real_confluences_cz.py` expands the spike to all Czech
named confluences from hybrid DIBAVOD A02 + Geofabrik CZ PBF.

Inputs (manual download, bytes in /tmp only, never committed):

- DIBAVOD A02 vodni tok jemne useky (`/tmp/dibavod-a02`, SHP ZIP 74.92 MB,
  249904 segments, EPSG:5514 native, cp1250 names). Authority for topology,
  identity and Strahler. UTOKJ_ID field semantics remain unverified, so the
  builder uses a geometric watercourse graph instead of ID chasing.
- Geofabrik Czechia PBF (`/tmp/czech-republic.osm.pbf`, 902 MB, dated
  2026-09-03). Single file for CZ (no per-kraj splits exist). ODbL. Used
  for the OSM waterway name set (6745 names), the water=river polygon proxy
  (683 river polygons, 15 named) and culvert counts. Bytes stay in /tmp.
- Overpass fallback only for the Melnik wedge-tip demo polygon
  (fresh 2026-09-04 fetch, 345-node river polygon).

Method:

- EPSG:5514 STRtree 1 m endpoint-involved crossings over valid named axes
  (placeholder names `*` and numeric codes excluded), distinct TOK_ID and
  distinct NAZ_TOK, interior-interior bridge hits dropped.
- Real Strahler from directed watercourse topology (shorter flows into
  longer by total A02 length, strict ordering gives a DAG, Kahn order from
  headwaters, merge rule 2-plus-equal-max increments). Named-subgraph
  order, a lower bound vs the full network with unnamed ditches.
- 50 m OSM enrichment via name-set match with NAZ_TOK canonical
  (spatial nearest-neighbor per crossing is deferred, documented below).
- Kraj-by-kraj polygon indexing is replaced by a single-file pass: only 15
  named river polygons exist in CZ, so coverage is a name-level proxy
  (full 3, partial 473, none 6909). Local 400 m ring geometry per crossing
  is the follow-up when polygon density allows.
- Fallback chain tip, crossing, mouth, culvert with thresholds
  LAKE_MIN_AREA_M2 10000 and CULVERT_MAX_LEN_M 500 recorded per row.
  Mouth and culvert branches measure 0 hits at current polygon density.
- 100 m dedup keeping order then confidence, CZ bbox 12.0-18.9 lon and
  48.5-51.1 lat enforced, `dem_snapped=false` on every row (DEM deferred).
- Repeat meetings of the same river pair (236 pairs meet twice, 308 rows)
  get `-2`, `-3` source_id suffixes ordered by coords, otherwise staging
  would silently drop them on (source, source_id).
- `launch_volume.py` untouched. `ingest.py` reused unchanged via dry-run.

Run:

```
uv run --extra etl python etl/build_real_confluences_cz.py --stats-only
uv run --extra etl python etl/build_real_confluences_cz.py \
  --out etl/fixtures/real_confluences_cz.json \
  --coverage etl/fixtures/coverage_report.json
uv run python -m etl.ingest --dry-run --fixture etl/fixtures/real_confluences_cz.json
```

Result 2026-09-04: 15295 raw crossings, 7910 deduped, 7385 kept.
Strahler histogram 1:4111 2:2974 3:249 4:26 5:25, zero stub fallback.
Confidence high 1969, medium 2497, low 2919 (review_required 2919).
Pin rules tip 0, crossing 7385,
mouth 0, culvert 0. Q9 numbers in `fixtures/coverage_report.md`.
Melnik lesson 2026-09-04: a tip recomputed with find_wedge_tip on a single
merged river polygon landed in-water and was rejected on map check against
the verified spike tip (seed row dibavod:soutok:labe-vltava-melnik, kept
published; the builder row was hidden, not deleted). Wedge-tip needs two
separate river polygons, not one merged ring - dual-polygon input is the
follow-up before any tip pin ships again.
Scale note: A02 yields about 7400 named junctions after 100 m dedup vs the
section 6.5 estimate of 800 theoretical; the estimate counted significant
rivers only, while A02 names every potok (5565 distinct names).

## Local named-waterway extraction - PBF (section 6.2)

`etl/pbf_confluences.py` is a dependency-free streaming alternative to the
Overpass endpoint query. It reads the Geofabrik Czechia `.osm.pbf` directly,
keeps open `waterway=river|stream` ways with a real name, and returns
endpoint nodes shared by at least two distinct waterway names. Numeric-only
names, tunnel ways, and covered ways are excluded.

It emits raw JSON candidates with stable `osm:node:<id>` source keys. This
is not the final POI set: it does not yet apply 100 m deduplication,
confidence scoring, or pin placement.

Download the source outside the repo (about 911 MB, ODbL):

```
mkdir -p /tmp/opencode/su-tu-pbf
curl -L -o /tmp/opencode/su-tu-pbf/czech-republic-latest.osm.pbf \
  https://download.geofabrik.de/europe/czech-republic-latest.osm.pbf
curl -L -o /tmp/opencode/su-tu-pbf/czech-republic-latest.osm.pbf.md5 \
  https://download.geofabrik.de/europe/czech-republic-latest.osm.pbf.md5
cd /tmp/opencode/su-tu-pbf && md5sum -c czech-republic-latest.osm.pbf.md5
```

Run:

```
cd apps/api
uv run python -m etl.pbf_confluences \
  --pbf /tmp/opencode/su-tu-pbf/czech-republic-latest.osm.pbf \
  --out /tmp/opencode/su-tu-pbf/confluences-cz.json
```

Use `--stats-only` to print counts without the candidate list. The extractor
reads the PBF twice, once for ways and once for node coordinates, so a full
Czechia run takes several minutes.

Load into Postgres after categories are seeded:

```
cd apps/api
uv run python -m app.core.seed
uv run python -m etl.load_pbf_confluences \
  --json etl/fixtures/osm_confluences_cz.json \
  --source-version osm-pbf-2026-12-10
```

The loader reuses the published-POI path from `launch_volume`: idempotent
on `(source, source_id)`, skips existing rows within 100 m, and never
deletes. `--dry-run` validates the JSON without touching the database.

Tests:

```
uv run pytest --noconftest apps/api/tests/test_pbf_confluences.py
```

## Bank pin wedge pass - dry run

`etl/bank_pins.py` moves each candidate from the river centerline to the
nearest water-land boundary point inside the upstream wedge between river
A and river B. The pin is an exact boundary point; there is no inland
offset. The configurable collection radius is expected to cover standing
on the bank.

When OSM has no river area polygon, the pass estimates the bank from the
two centerline rays and the river width. The width comes from the OSM
`width` tag, or a default of 10 m for `river` and 3 m for `stream`. The
estimated pin is the intersection of the two offset bank lines. This is a
fallback, not a mapped boundary point.

Rules:

- Prefer a crossing inside a water area or on its boundary. A nearby
  unrelated water polygon cannot supply a boundary point.
- Boundary edges are clipped to the upstream wedge and the nearest point
  on those edges is selected. A sparse bank polygon cannot force the pin
  onto a distant mapped vertex when the near bank edge has no vertex
  inside the wedge.
- Boundary points shared with named-waterway centerlines stay eligible:
  tributary mouths often share their bank node with the water polygon.
- Water areas come from closed `natural=water`, `water=*`, or
  `waterway=riverbank` ways and from multipolygon relations. Relation
  outer member ways are stitched into rings; inner rings are ignored.
- If no containing water area exists, use the estimated bank fallback.
  Rows are marked `pin_rule=synthetic_bank` instead of `wedge_tip`.
- Wedge tip and synthetic bank movement is capped at 300 m. If no bank
  point is available, the pin stays at the crossing.
- Inside a lake or reservoir polygon of at least 10,000 m2, when the wedge
  search finds no boundary point within 300 m, the river-mouth fallback
  walks the tributary's connected same-name ways upstream and pins at its
  first boundary node or boundary crossing, up to 3,000 m
  (`pin_rule=river_mouth`, `reason=lake_mouth`). Tributary priority is a
  `stream` way before a `river` way, an endpoint way before a through way,
  then narrower width and lower way id.
- The pass is dry-run only and writes JSON; it never touches Postgres.

```
cd apps/api
uv run python -m etl.bank_pins \
  --pbf /tmp/opencode/su-tu-pbf/czech-republic-latest.osm.pbf \
  --candidates etl/fixtures/osm_confluences_cz.json \
  --out /tmp/opencode/su-tu-pbf/bank-pins-cz.json
```

The PBF is read three times: relations and ways, relation member way refs,
then node coordinates.

Tests:

```
uv run pytest --noconftest apps/api/tests/test_bank_pins.py
```

Apply reviewed pins to Postgres:

```
cd apps/api
DATABASE_URL=postgresql://... uv run python -m etl.apply_bank_pins \
  --json /tmp/opencode/su-tu-pbf/bank-pins-cz.json --dry-run
DATABASE_URL=postgresql://... uv run python -m etl.apply_bank_pins \
  --json /tmp/opencode/su-tu-pbf/bank-pins-cz.json
```

Only bank pin rows are written, `pin_rule=wedge_tip`,
`pin_rule=synthetic_bank`, or `pin_rule=river_mouth`, matched by
`source_id` on `source='osm'`. The update sets the point geometry, adds
`pin_rule`, `original_lon`, `original_lat`, and `pin_moved_m` to metadata,
and keeps the primary key, name, and visits unchanged. Rows already
deduplicated or deleted are reported as missing and skipped.

## OSM spring import - PBF (section 6.3)

`etl/pbf_springs.py` streams plain and dense PBF nodes and keeps
`natural=spring` or `man_made=spring`. It writes every spring with its tags
to a fixture. `etl/load_pbf_springs.py` publishes only springs that are
named (`name` or `name:cs`), public, and not seasonal or intermittent.

```
cd apps/api
uv run python -m etl.pbf_springs \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --out etl/fixtures/osm_springs_cz.json

uv run python -m etl.load_pbf_springs \
  --json etl/fixtures/osm_springs_cz.json \
  --source-version osm-pbf-2026-12-10 --dry-run
```

Run the second command without `--dry-run` to publish. The loader is
idempotent on `(source, source_id)`, skips existing published prameny
within 100 m, and protects the three seed prameny by skipping incoming
springs within 1 km of them. Metadata keeps drinking-water, elevation,
spring type, access, water characteristic, Wikidata, and the OSM node id.

ODbL attribution: springs are derived from OpenStreetMap contributors.

## Named stream source prameny - PBF

`etl/pbf_stream_sources.py` reads named OSM waterway relations
(`waterway=river|stream`) and takes the upstream leaf farthest from the
relation mouth leaves as the inferred source. It prefers main-stream or
empty-role members and skips side-stream first members.
`etl/load_pbf_stream_sources.py` publishes them as low-confidence `pramen`
POIs with `requires_review=true`.

Status 2026-12-12: the inferred stream-source layer is suspended. All
`osm:relation:*` prameny are hidden. 1,473 published pins sat within 1 km of a
same-name confluence, including Moštenica, and the remaining pins were not
verified. Do not republish the layer until upstream selection is rebuilt and
audited. Rollback snapshots:
`/workspace/su-tu/tmp/backups/su-tu-confluence-pins-20261212.json` and
`/workspace/su-tu/tmp/backups/su-tu-all-stream-sources-20261212.json`.

```
cd apps/api
uv run python -m etl.pbf_stream_sources \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --out etl/fixtures/osm_stream_sources_cz.json

uv run python -m etl.load_pbf_stream_sources \
  --json etl/fixtures/osm_stream_sources_cz.json \
  --source-version osm-pbf-2026-12-10 --dry-run
```

Rules:

- `name:cs` wins over `name`.
- Skip relations with no usable source leaf or missing member ways.
- Skip sources outside Czechia.
- 100 m dedup against existing published prameny and 1 km seed protection.
- Every row uses `source_id=osm:relation:<id>`.
- Skip a stream source when an existing published spring with a matching
  significant name root is within 5 km. Stream-type words must also match, so
  `Suchý potok` does not match `Suchý jarok`. For `waterway=river` sources the
  radius is 15 km and every significant name stem must match. A spring name
  with an explicit river marker such as `Prameň rieky Nitra`, or a river stem
  shared by at most two stream sources, gets 30 km. This catches Nitra at
  7.7 km, Revúca at 24.9 km, and Vltava at 27.5 km while generic names such as
  `Zlatý potok` stay on the short radius. 343 such duplicates were hidden on
  2026-12-12.

Snapshot 2026-12-12: 6,417 named river/stream relations, 6,156 source
candidates inside the Czech boundary polygon, 6,010 published after 100 m
dedup against existing prameny, 141 skipped nearby, 5 skipped by the seed
guard.

Rollback removes dependent visits first, then the stream source POIs:

```sql
CREATE TEMP TABLE stream_pois AS
SELECT id FROM pois
WHERE category_id = (SELECT id FROM categories WHERE slug='pramen')
  AND source='osm' AND source_id LIKE 'osm:relation:%';

DELETE FROM visits WHERE poi_id IN (SELECT id FROM stream_pois);
DELETE FROM pois WHERE id IN (SELECT id FROM stream_pois);
DROP TABLE stream_pois;
```

ODbL attribution: stream sources are derived from OpenStreetMap contributors.

## Connected named-network stream sources - PBF

`etl/build_connected_stream_sources.py` is the rebuild of the suspended
inferred stream-source layer. It joins every named `waterway=river|stream` way
into one in-memory graph per normalized primary name, anchors each waterway
relation at a published `soutok` or its own mouth, walks upstream, and scores
the result. It also resolves every connected named-way component that no
relation anchors when a published `soutok` with another watercourse sits near
one of its leaves. Named ways are primary. When the named network ends, a
connected unnamed continuation is followed to its leaf and marked medium
confidence; if the unnamed graph branches, the candidate is low. Relation
member ways tagged `tunnel=yes` or `tunnel=culvert` are included for
connectivity, so a walk can cross an underground reach and continue to the
upstream open segment instead of stopping at the tunnel exit.

One combined CZ+SK fixture keeps the loader command unchanged. Build it and
load it. The CZ and SK extracts overlap on border rivers, so a border relation
can appear twice with identical coordinates. The loader keys rows on
`(source, source_id)` and collapses the duplicate.

```
cd apps/api
uv run python -m etl.build_connected_stream_sources \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --database-url postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu \
  --source-version connected-2026-12-22-way-components \
  --out etl/fixtures/osm_stream_sources_connected.json

uv run python -m etl.load_pbf_stream_sources \
  --json etl/fixtures/osm_stream_sources_connected.json \
  --source-version connected-2026-12-22-way-components --dry-run
```

The builder prints relation, relation-candidate, way-component,
way-candidate, `skipped_no_anchor`, `skipped_way_no_anchor`,
`skipped_way_alias`, `skipped_spring_endpoint`, and
`skipped_way_spring_endpoint` counts and writes no database rows. The output
has `generated_at`, `source_version`, and a `candidates` list. Each candidate
carries `source_id`, `node_id`, `lon`/`lat`, `source_confidence`,
`anchor_confluence_id`, `gap_snapped_m`, `lake_bridge_m`, and `branch_count`.
Relation candidates also carry `relation_id`; way-component candidates carry
`relation_id=null` and `component_way_id`. The loader writes
`metadata.source_method=connected_named_network`, keeps
`source_id=osm:relation:<id>` for relation candidates, uses
`source_id=osm:way:<component_way_id>` for way-component candidates, and copies
those fields into metadata. The builder `--source-version` (default `osm-pbf`)
labels the scan. The loader `--source-version` sets `pois.source_version` on
published rows, so pass the label you want stored.

Way-component fallback: after relation candidates are anchored, every connected
component of a normalized name group that no relation anchored is considered.
If one of its leaves sits within 500 m of a qualifying published confluence
(the component name plus another watercourse), the leaf nearest that
confluence starts the same upstream walk, unnamed continuation, spring snap,
and confidence rules. The source id uses the lowest OSM way id in the component
so the id stays stable while the component gains or loses upstream members.
Relation alias copies of a way that already has its own named component are
skipped and counted in `skipped_way_alias`. Components with no such confluence
are not guessed from OSM way direction; they are counted in
`skipped_way_no_anchor`. A way component whose endpoint snaps to a matching
published spring is counted in `skipped_way_spring_endpoint` and emits no
candidate.

Confidence rules, first match wins:

1. `low`: the endpoint is within 100 m of a same-name published confluence and
   no spring marks it.
2. `low`: same-name nodes stay unvisited within 2 km of the endpoint and the
   chosen path crossed no bridge. This is the lake-split and disconnected
   component rule.
3. `low`: the endpoint is a junction itself, so it is not a source.
4. `medium`: the anchor is the relation-mouth fallback, not a published
   confluence.
5. `medium`: the walk crossed a gap bridge (30 m), a lake bridge, or a branch
   point.
6. `medium`: a same-name confluence sits within 1 km of the endpoint.
7. `high`: otherwise, a connected path with no bridge or branch and no
   same-name confluence nearby.

The walk starts at a traversal mouth, not an interior anchor. Every leaf of the
same-name component is considered, because OSM way direction is arbitrary. The
leaf nearest a published confluence with a different watercourse wins when it is
within 500 m, so the walk cannot run downstream. Without such a leaf the
relation mouth node is used; a relation mouth that is not a leaf is forced to
`low` and staged.

Spring handling: when the farthest endpoint snaps to a published spring with a
matching name (within 200 m), the builder skips the relation or way component.
The real spring stays the visible pin and no duplicate stream row is emitted.

Loader behavior:

- Any candidate within 100 m of a published spring is dropped, whatever its
  name. The spring wins, and an existing stream row for that source id is
  hidden. This guard also runs before low rows are staged, so a blocked low row
  never becomes a future duplicate.
- Publishable candidates within 100 m of each other collapse to one keeper.
  Higher source confidence wins, then a relation candidate before a
  way-component candidate, then the lower numeric id. The keeper records
  losing relation ids in `metadata.candidate_relation_ids`, and the losing
  rows are hidden.
- `source_confidence=high` publishes with `pois.confidence=medium`.
- `source_confidence=medium` publishes with `pois.confidence=low`.
- `source_confidence=low` never enters `pois`. It is written to
  `staging_pois` with `status='pending'`, `confidence='low'`, and
  `reason='low_confidence_stream_source'`. Pending staging rows are replaced by
  `source_id` on each run. Approved and rejected rows keep their moderation
  decision and are never overwritten.
- An existing published stream row matched by `source_id` is refreshed (name,
  geometry, version, confidence, metadata) and set to `published`.
- An existing stream row with `metadata.hidden_by_admin=true` is never refreshed
  and stays hidden. The current admin hide path does not set this marker yet;
  any future admin action must set it so a refresh cannot revive the row.
- An existing published stream row whose new candidate is `low` is set to
  `hidden`.
- The 5/15/30 km spring-name guard still runs before any of this.
- OSM spring nodes and wiki/curated seed coordinates are authoritative. A
  calculated stream source is subordinate when a spring matches its name or
  sits within 100 m. No external-registry requirement is added.
- Candidates outside Czechia and Slovakia are skipped and counted as
  `skipped_outside_boundary`. Existing published rows for those source ids are
  hidden, and outside candidates are never published, staged, or refreshed.
- Stale cleanup is on by default: every published `point_type=stream_source`
  row whose `source_id` is absent from the publishable batch is hidden. Use
  `--no-hide-stale` for a partial fixture or a country slice; without it a
  partial fixture would hide the rest of the layer.

The fixture has no country field. As with the other OSM layers,
`metadata.country` is assigned after publishing by `etl.assign_country`.

Lakes are off by default. `--lake-bridges` reads every water polygon ring in
CZ and SK, about 2 km maximum bridge, and downgrades a bridged result to
`medium`. The full polygon coordinate load is not memory-safe on the target
box, so the default path loads no polygons. A stream whose named network is
split by a lake stays lower confidence or absent until the opt-in path is made
memory-safe.

Status 2026-12-22: the relation-only layer below remains hidden in production.
The connected builder and loader are documented here. The combined CZ+SK build
printed 14,022 candidates (10,822 relation and 3,200 way); after skipping two
relation-alias copies the fixture has 14,020 candidates (10,822 relation and
3,198 way). It processed 4,564 uncovered way components, 1,280
`skipped_way_no_anchor`, and 84 `skipped_way_spring_endpoint`. The
test-database audit passed all five checks. Live load inserted 2,110 rows
(2,109 `osm:way` and one `osm:relation`), refreshed 8,712 existing stream rows,
staged 1,646 low candidates, skipped 822 outside-boundary, 342 spring-name, and
154 spring-nearby rows, and hid 121 existing low rows. `assign_country` then set
10,857 missing country metadata values: 29,886 total POIs, 17,248 CZ, 12,055
SK, 583 outside both. Existing POI IDs, non-stream rows, and all 10 visits are
unchanged.

### Audit

`etl/audit_connected_stream_sources.py` is the read-only gate for a loaded
fixture. Run it against the test database before any live rollout:

```
cd apps/api
uv run python -m etl.audit_connected_stream_sources \
  --database-url postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu_test_fix
```

It reports five checks: published low-confidence stream rows, stream rows
outside CZ/SK, published stream rows within 100 m of a same-name confluence,
duplicate stream rows within 100 m, and stream rows within 100 m of a real
spring. It also prints the named-case table for Nitra, Mostenica, Handlovka,
Kyjovka, Vltava, and Revuca. The command exits 1 when a check finds a
violation and writes nothing.

ODbL attribution: stream sources are derived from OpenStreetMap contributors.

## Slovakia import

Slovakia uses the same local Geofabrik pipeline as Czechia.

Download and verify the PBF:

```
mkdir -p /workspace/su-tu/tmp/pbf
curl -L -o /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  https://download.geofabrik.de/europe/slovakia/slovakia-latest.osm.pbf
curl -L -o /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf.md5 \
  https://download.geofabrik.de/europe/slovakia/slovakia-latest.osm.pbf.md5
cd /workspace/su-tu/tmp/pbf && md5sum -c slovakia-latest.osm.pbf.md5
```

Generate the three fixtures:

```
cd apps/api

uv run python -m etl.pbf_confluences \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --out etl/fixtures/osm_confluences_sk.json

uv run python -m etl.pbf_springs \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --out etl/fixtures/osm_springs_sk.json

uv run python -m etl.pbf_stream_sources \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --boundary etl/fixtures/slovakia_boundary.geojson \
  --out etl/fixtures/osm_stream_sources_sk.json
```

Load the confluences and run the mandatory bank pin pass:

```
uv run python -m etl.load_pbf_confluences \
  --json etl/fixtures/osm_confluences_sk.json \
  --source-version osm-pbf-sk-2026-12-11

uv run python -m etl.bank_pins \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --candidates etl/fixtures/osm_confluences_sk.json \
  --out /tmp/opencode/su-tu-pbf/bank-pins-sk.json

DATABASE_URL=postgresql://... uv run python -m etl.apply_bank_pins \
  --json /tmp/opencode/su-tu-pbf/bank-pins-sk.json --dry-run
DATABASE_URL=postgresql://... uv run python -m etl.apply_bank_pins \
  --json /tmp/opencode/su-tu-pbf/bank-pins-sk.json
```

The confluence loader inserts the fixture crossing. The bank pass is mandatory
for every confluence import. It moves both `wedge_tip` and `synthetic_bank`
rows to the upstream bank, caps movement at 300 m, and preserves primary keys,
visits, and metadata. Without it, the rows keep the mid-water crossing and have
no `pin_rule`.

Load the springs, stream sources, and assign country:

```
uv run python -m etl.load_pbf_springs \
  --json etl/fixtures/osm_springs_sk.json \
  --source-version osm-pbf-sk-2026-12-11

uv run python -m etl.load_pbf_stream_sources \
  --json etl/fixtures/osm_stream_sources_sk.json \
  --source-version osm-pbf-sk-2026-12-11

uv run python -m etl.assign_country --dry-run
uv run python -m etl.assign_country
```

Snapshot 2026-12-11: 5,053 Slovak confluence candidates, 2,414 importable
springs, 4,616 stream sources. Loaded 4,851 confluences, 2,284 springs, and
4,435 stream sources, for 11,570 new POIs. After country assignment:
15,660 CZ, 11,460 SK, 581 null, 27,701 total.

The 2026-12-11 load missed the bank pin pass. The 2026-12-13 repair selected
4,866 candidates with a bank point, matched 4,750 live rows, and wrote 1,069
`wedge_tip` plus 3,797 `synthetic_bank` pins. Maximum move was 296.8 m.

Country backfill 2026-12-13: 27,775 total, 15,717 CZ, 11,478 SK, 580 null.

River-mouth repair 2026-12-21: 105 confluences pinned at lake/reservoir
mouths (78 CZ, 27 SK), maximum move 2,923.2 m. 13 CZ and 10 SK candidates
still have no wedge or river-mouth bank point.

Boundary repair 2026-12-28: regenerated CZ and SK pins after wedge edge
clipping and keeping shared centerline bank nodes; apply matched 7,315 CZ
and 4,780 SK rows (12,031 unique live POIs) and changed 2,849 live pin
coordinates. Prievidza-area Dubnička, Dubnica, Kanianka and Lelovský/Lazný
potok pins now sit 1.7-11.9 m from their OSM crossings; Drahožica/Trstený
potok stays 185.1 m out on the Veľké Uherce reservoir shore.

`metadata.country` is physical location from the CZ and SK boundary
polygons, not the source extract. Run `etl.assign_country` after an admin
publish batch to correct new rows.

Rollback hides Slovakia rows and keeps visits:

```sql
UPDATE pois SET status='hidden', updated_at=now()
WHERE metadata->>'country'='SK';
```

Country boundaries are generated from OSM relations 51684 (CZ) and 14296
(SK):

```
uv run python -m etl.country_boundaries \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --relation-id 51684 --out etl/fixtures/czechia_boundary.geojson

uv run python -m etl.country_boundaries \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --relation-id 14296 --out etl/fixtures/slovakia_boundary.geojson
```

Back up POIs before the load, for example
`tmp/backups/su-tu-pre-slovakia-20261212.json`.
