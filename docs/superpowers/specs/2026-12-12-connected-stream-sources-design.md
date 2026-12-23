# Connected Stream Sources Design

Date: 2026-12-12
Status: Draft for approval

## Intent

Replace the suspended inferred stream-source layer with a source point that is
the farthest upstream point of the connected named watercourse network, not the
first way of an OSM relation. The current layer produced 1,473 pins within 1 km
of a same-name confluence and 350 pins exactly on a confluence. Real springs and
confluences stay published while this is built.

## Goals

- Find the upstream end of the named watercourse, including ways outside the OSM
  relation that first defined it.
- Anchor the walk at a known mouth: a named confluence with another watercourse,
  or the relation's downstream leaf when no confluence is available.
- Prefer a mapped spring or source node at the head of the network.
- Assign confidence and publish only high and medium confidence rows.
- Keep the existing `pramen` category, `source_id=osm:relation:<id>` contract, and
  hide instead of delete on rollback.
- Handle Czechia and Slovakia in one pass.
- v1 stops at the farthest named point. Unnamed upstream continuation and
  cross-border name aliases are deferred.

## Non-goals

- No DEM or flow-accumulation model in v1. Elevation is a later tie-breaker, not
  a requirement.
- No new POI category and no client contract change.
- No automatic editing of OSM.
- No global scale. This is CZ and SK only.
- No unnamed-branch tracing in v1. If the named network ends at a confluence
  with an unnamed continuation, the candidate is low confidence and hidden.
- No alias-based graph joins in v1. Graph building uses the primary `name`
  only. `name:cs`, `name:sk`, `name:de`, and `name:pl` remain metadata, not
  join keys.

## Approaches Considered

### A. Connected named network with a mouth anchor

Build an undirected graph from all `waterway=river|stream` ways. Group ways by
normalized primary name. Anchor at a known mouth, walk upstream, snap small
gaps, and pick the farthest reachable point. Prefer a mapped spring at the
head.

Trade-off: uses existing OSM data and catches relation gaps. Can still fail at
large lakes, long culverts, and genuine name changes. No elevation tie-break.

### B. DEM flow accumulation

Use a digital elevation model to trace the channel uphill from the mouth.

Trade-off: best physical answer for lakes and unnamed headwaters. Requires a
DEM, channel matching, and much more compute. Too heavy for the current hobby
scale and not needed to remove the observed failure class.

### C. Source-feature only

Publish only streams with a mapped spring or source node.

Trade-off: highest trust, lowest coverage. Most streams do not have a named
spring, so the layer would shrink to a small fraction.

### Decision

Use A, with a source-feature preference and confidence gating. This addresses
the observed mouth and relation-gap failures without adding a DEM dependency.
B remains a possible future refinement for lakes and ambiguous branches. C is
already represented by the real spring layer.

## Data Model

Keep `pois` unchanged. Stream rows remain `pramen` POIs with:

- `source_id=osm:relation:<relation_id>`
- `metadata.point_type=stream_source`
- `metadata.spring_type=stream_source`
- `metadata.requires_review=true`
- `metadata.waterway` copied from the source way
- `metadata.source_method=connected_named_network`
- `metadata.source_confidence=high|medium|low`
- `metadata.anchor_confluence_id` when a confluence anchored the walk
- `metadata.gap_snapped_m` when a gap was bridged
- `metadata.candidate_relation_ids` when more than one relation shares the name

Existing rows can be updated by `source_id`. Rows that fail confidence stay
hidden.

## Algorithm

### 1. Build the waterway graph

Parse all CZ and SK PBF files. Keep ways tagged `waterway=river` or
`waterway=stream`. Exclude `canal`, `drain`, `ditch`, `tunnel`, and
`culvert` from the primary graph. Store node refs, way id, normalized names,
and waterway type.

Create an undirected graph whose nodes are OSM node ids and whose edges are
consecutive nodes on a way. Each edge keeps the way id and name group.

### 2. Group names

Build a name group per watercourse:

- normalized `name`
- exact normalized primary `name` only
- no head-root matching here. Head-root matching caused the earlier
  `Suchý potok` / `Suchý jarok` class of false positives.

A relation contributes its primary name. A way joins the group when its
normalized primary name matches the group. Cross-border aliases are deferred.

### 3. Choose the anchor

Preferred anchor is a published confluence whose `metadata.names` contains the
stream name and at least one other watercourse name. The confluence node must be
within 100 m of a node in the name group. If several match, choose the one
closest to the relation's downstream leaf.

Fallback anchor is the relation's downstream leaf.

If neither anchor exists, mark the candidate low confidence and do not publish.

### 4. Build the connected component

Start from the anchor node. Walk edges that belong to the name group. Add a gap
bridge when two same-name endpoints are within 30 m and no other same-name
endpoint is closer. Record `gap_snapped_m`.

For lakes and reservoirs, allow one bridge up to 2 km only when:

- both sides carry the same name group
- no other same-name branch competes
- the gap is covered by a waterbody polygon, or the lake is named in OSM

Record the bridge and mark the result medium confidence.

Lake bridges are opt-in in v1 (`--lake-bridges`). Loading every water-polygon
ring coordinate for CZ and SK is not memory-safe on the target box. The default
path loads no water polygons. A lake-gap stream stays hidden rather than risking
an out-of-memory run.

### 5. Walk upstream

Traverse from the anchor away from the mouth. Because OSM way direction is
arbitrary, use network distance from the anchor, not way order.

- Maintain a visited set and reject cycles.
- At a confluence, prefer the branch that keeps the same name group.
- If several same-name branches remain, choose the one with the longest network
  extent. Mark the result medium confidence and record the competing branches.
- If the named network ends at a confluence with an unnamed continuation, stop
  at the last named node and mark low confidence. Unnamed continuation is
  deferred to a later version.

### 6. Prefer a mapped source

If a published spring or `waterway=source` node is within 200 m of the chosen
endpoint and its name matches the name group, snap to that node and mark high
confidence.

If the chosen endpoint is itself a spring or source node, high confidence.

If the endpoint is within 100 m of a same-name confluence and no upstream
continuation exists, mark low confidence and hide.

### 7. Confidence

High:

- connected path with no gap
- endpoint is a mapped spring/source or a named headwater
- endpoint is more than 100 m from a same-name confluence

Medium:

- one small gap bridge or lake bridge
- competing same-name branch resolved by longest extent
- endpoint is 100 m to 1 km from a same-name confluence but upstream of it

Low:

- no anchor
- multiple unnamed branches
- endpoint at or below a same-name confluence
- gap larger than the allowed bridge
- the name group has more than one disconnected component and the anchor
  cannot select one

Only high and medium are published. Low candidates with a point do not enter
`pois` at all. They are written to `staging_pois` with `status='pending'` and
`reason='low_confidence_stream_source'`. A relation with no anchor has no
defensible point, so it is skipped and counted, not staged. Rows in `pois` that are absent from the
new fixture, or that drop to low, are hidden explicitly so stale pins do not
survive.

## Resolved Design Questions

These came out of the builder review and are fixed for v1.

- **Name groups are global indexes, but traversal is anchored.** A normalized
  name can map to many components. The anchor selects one component. The output
  is one row per relation, with `source_id` unchanged. If several relations
  resolve to the same point, the 100 m dedup keeps one and records the others in
  `metadata.candidate_relation_ids`.
- **"Basin" means one disconnected component of the same-name graph.** There is
  no DEM or basin polygon in v1. If the anchor cannot select a single component,
  the candidate is low confidence.
- **Confluences are the published `soutok` POIs.** Matching uses the relation's
  normalized primary name. The anchor confluence is allowed. The 100 m/1 km
  gates consider same-name confluences on the path between anchor and endpoint.
  A confluence elsewhere in the name group does not affect the result.
- **Upstream-of is path order, not elevation.** If a same-name confluence lies
  on the path from the anchor to the endpoint, the endpoint is upstream of it.
  If the confluence is not on the path, the relation is medium confidence and
  the reason is recorded. No elevation is used in v1.
- **A real spring wins.** If the chosen endpoint snaps to an already published
  spring or source POI, the stream row is not published. The spring remains the
  visible pin. Nitra is expected to show `Prameň rieky Nitra`, not a second
  `osm:relation` row.
- **Both confidence fields are set.** `pois.confidence` is `medium` when
  `source_confidence=high`, and `low` when `source_confidence=medium`. Low
  source confidence is hidden. An inferred stream source never claims `high`
  POI confidence.
- **The fallback anchor is capped at medium.** A relation's downstream leaf is
  accepted only when no published confluence anchor exists, and a
  fallback-anchored result cannot be high confidence. High confidence requires
  a published confluence anchor or a mapped spring/source endpoint.
- **"Named headwater" is explicit.** High confidence requires either a mapped
  spring/source endpoint, or a named endpoint with no same-name confluence
  within 1 km and no gap bridge. A named way endpoint by itself is not enough.
- **Low candidates go to staging, not `pois`.** Only published data and legacy
  hidden rows live in `pois`. Low-confidence candidates are review material, so
  they are written to `staging_pois` with `status='pending'` and a reason. This
  keeps unverified candidates out of the POI table and out of every POI query.

## Loader Changes

`etl/load_pbf_stream_sources.py`:

- Add `source_confidence` filtering. Publish `high` and `medium`.
- Write `low` candidates to `staging_pois` with `status='pending'`,
  `confidence='low'`, and `reason='low_confidence_stream_source'`.
- Keep the existing spring-name guard and river radius rules as a second line of
  defense.
- Refresh existing stream rows by `source_id`: update geometry, name,
  confidence, metadata, and set `status='published'` when the new candidate is
  high or medium. This unhides rows that previously failed and updates rows
  from the old relation method.
- Hide any existing published stream row whose `source_id` is now low
  confidence.
- Hide published stream rows absent from the new fixture. Stale hiding covers
  all `point_type=stream_source` rows, not only the new method, and can be
  disabled with `--no-hide-stale` for partial fixtures.
- Keep `source_id` stable so existing hidden rows can be updated in place.
- Add stats: `staged_low_confidence`, `refreshed_existing`,
  `hidden_low_existing`, `hidden_stale`, `skipped_no_anchor`,
  `skipped_confluence_endpoint`.

`etl/pbf_stream_sources.py`:

- Keep relation parsing for the stable `source_id` and relation metadata.
- Add the connected-network builder as a separate module so the relation-only
  path remains testable.

## Legacy Hidden Rows

The 10,445 hidden stream rows from the suspended algorithm stay in `pois` until
the replacement is validated. They have 0 visits and 0 point_events. Tag them
with `metadata.legacy_stream_layer=true` and
`metadata.hidden_reason=legacy_stream_algorithm` so they are distinguishable
from new low-confidence candidates.

They are excluded from every default POI query by `status='hidden'` and the
partial published index, so they do not affect the map. They do occupy table
space and appear in ad-hoc queries.

After the new layer is validated, remove them in one transaction, or export
them to an archive file first. The JSON snapshots remain the rollback source.
Do not delete them before the replacement is proven.

## Rollout

1. Generate CZ and SK candidates into new fixtures with
   `source_method=connected_named_network`.
2. Run the loader against `su_tu_test_fix`.
3. Audit a fixed sample: Nitra, Moštenica, Handlovka, Kyjovka, Vltava, Revuca,
   and 50 random high/medium rows. Check that no endpoint is at a same-name
   confluence.
4. Publish high and medium rows live. Stage low rows in `staging_pois`.
   Keep legacy hidden stream rows hidden.
5. Clear the API viewport cache.
6. Compare counts and spot-check the map.
7. After the replacement is stable, delete or archive the tagged legacy
   hidden stream rows.

## Rollback

Keep the two suspension snapshots:

- `/workspace/su-tu/tmp/backups/su-tu-confluence-pins-20261212.json`
- `/workspace/su-tu/tmp/backups/su-tu-all-stream-sources-20261212.json`

The new layer uses the same `source_id` values. Rollback is:

```sql
UPDATE pois
SET status='hidden'
WHERE metadata->>'source_method'='connected_named_network';
```

Restore selected old rows only from the JSON snapshots.

## Tests

Unit tests with synthetic graphs:

- straight named stream, source at the head
- relation missing the upstream half, same name continues
- same name in two basins, anchor picks the right one
- 20 m gap snapped, 100 m gap rejected
- lake bridge accepted and rejected
- cycle in a drain network
- confluence endpoint rejected
- spring within 200 m preferred

Integration tests against the real PBF:

- Nitra reaches `Prameň rieky Nitra` or a point above it
- Moštenica reaches its upper named network or stays hidden
- Handlovka crosses the lake or stays hidden
- Kyjovka picks the northern branch
- A generic same-name stream does not jump basins

## Open Questions

- Cross-border name changes: use both language aliases, or stop at the border?
  v1 uses primary names only and allows the path to cross. Aliases are deferred.
- Waterbody polygons: include `natural=water` in the first pass, or start with
  a distance-only lake bridge? v1 starts with distance plus name, no polygon
  requirement, and marks medium confidence.
- Elevation tie-break: defer until the network layer is stable.
