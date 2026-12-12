# Named stream source points as prameny

Date: 2026-12-11
Status: draft for approval

## Intent

Add a collectible point for named rivers and creeks that currently have no
spring node. The point is the inferred source of the named waterway relation.
It is published in the existing `pramen` category, so the map and list show
the creek without adding a new taxonomy category.

Example: Nížkovický potok near Nížkovice has four stream ways and a waterway
relation. Its inferred source is `16.9086683,49.1006935`. It is currently
missing from the map.

## Goals

- One pramen point per named OSM waterway relation with `waterway=river` or
  `waterway=stream`.
- Use the upstream leaf farthest from the relation mouth leaves as the source.
- Skip relations with no usable source leaf or missing member ways.
- Require the source to be inside Czechia.
- Dedup within 100 m against all existing published prameny and against other
  new stream sources.
- Keep the three seed prameny protected with the existing 1 km guard.
- Mark every row low confidence with `requires_review=true`.
- Idempotent load keyed on `osm:relation:<id>`.
- No API, web, or mobile changes. Existing pramen filter and droplet marker
  are used.

## Non-goals

- No new `potok` category.
- No stream or river polyline layer.
- No spring verification at the source.
- No DEM, satellite, or field validation.
- No import of unnamed waterway relations.
- No refresh of existing stream sources in this slice.
- No visits or report processing for stream sources yet.

## Counts

Snapshot:

- 6,520 waterway relations
- 6,472 named
- 6,417 named with `waterway=river` or `waterway=stream`
- 6,321 with a usable source leaf and source inside Czechia
- 6,156 final CZ candidates after the boundary and role filters

The role filter will drop a small number of relations whose first member is
a side stream. The final fixture count is the authority.

The live load will also skip sources within 100 m of existing prameny and
within 1 km of the seed prameny, so the final inserted count will be lower.

## Approaches

1. One source per named waterway relation, upstream leaf farthest from the
   relation mouth leaves. Chosen. Matches the user request, keeps one point per physical
   named watercourse, and avoids duplicate points from segmented ways.
2. One point per named way. Rejected. A single creek has several ways and
   would produce several points.
3. One point per distinct name. Rejected. `Mlýnský potok` alone appears 305
   times and names repeat across disconnected streams.

## Source selection

Status 2026-12-12: suspended. All inferred stream-source POIs are hidden
because 1,473 published pins sat within 1 km of a same-name confluence and the
rest were not verified. Rebuild the upstream trace before publishing again.

- Parse relations with `type=waterway` or `waterway` present.
- Keep only `waterway in ('river', 'stream')`.
- Use `name:cs` first, then `name`. Skip empty names.
- Collect way members whose role is `main_stream` or empty. Skip
  `side_stream`, `tributary`, `tunnel`, and `spring` roles.
- Count endpoint degrees across those ways. A leaf that is the first node of
  its way is a source candidate. A leaf that is the last node is a mouth
  candidate.
- Pick the source candidate farthest from every mouth candidate. This
  handles side branches and reversed relation order.
- Fall back to the first main-stream member's first node when there are no
  reliable source or mouth leaves.
- Skip a stream source when a published spring with a matching significant
  name root and compatible stream type is within 5 km. This catches lakes and
  relation gaps where the real spring is not a relation member.
- For `waterway=river` sources use a 15 km radius and require every
  significant name stem to match. A spring name with an explicit river marker,
  or a river stem shared by at most two stream sources, gets 30 km. This
  catches Nitra at 7.7 km, Revúca at 24.9 km, and Vltava at 27.5 km; generic
  stream names stay on the 5 km rule.
- Skip if that node has no coordinate or falls outside the committed Czech
  boundary polygon.
- Store relation id, source node id, way id, member role, and source method
  in metadata.

The first-member order is the OSM relation author's order. It usually runs
source to mouth, but not always. This is why every row is `confidence=low`
and `requires_review=true`.

## POI mapping

- `category_slug`: `pramen`
- `slug`: `pramen-stream-<relation_id>`
- `name`: relation `name:cs`, else `name`
- `lon`, `lat`: upstream leaf farthest from the mouth leaves
- `source`: `osm`
- `source_id`: `osm:relation:<relation_id>`
- `source_version`: `osm-pbf-2026-12-10`
- `confidence`: `low`
- `status`: `published`

Metadata:

- `point_type`: `stream_source`
- `spring_type`: `stream_source`
- `requires_review`: `true`
- `waterway`: `river` or `stream`
- `osm_relation_id`
- `osm_node_id`
- `osm_way_id`
- `member_role`: `main_stream` or empty
- `name`: original relation name
- optional `name:cs`, `wikidata`, `dibavod:id`, `wikipedia`
- `source_method`: `relation_upstream_leaf`

## Loader

New `etl/pbf_stream_sources.py` writes a fixture with all eligible source
rows. New `etl/load_pbf_stream_sources.py` maps rows and calls the existing
`load_rows` from `etl.load_pbf_springs` for 100 m and seed protection.

CLI:

```
cd apps/api
uv run python -m etl.pbf_stream_sources \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --out etl/fixtures/osm_stream_sources_cz.json

uv run python -m etl.load_pbf_stream_sources \
  --json etl/fixtures/osm_stream_sources_cz.json \
  --source-version osm-pbf-2026-12-10 --dry-run
```

Run without `--dry-run` to publish.

## Data volume and rollback

This adds about 6,300 prameny, taking prameny from 2,463 to about 8,700 and
all POIs from 10,122 to about 16,400.

Back up prameny before load. Rollback removes dependent visits first, then
rows with `source='osm'`, `category=pramen`, and
`source_id LIKE 'osm:relation:%'`. No existing seed, spring, or confluence
row is touched.

## Execution

- Base branch: `main` at `bcc0056`.
- Work in a fresh worktree from `main`, not the stale
  `feat/pbf-confluences` checkout.
- Target: the live dev database used by the app at `nas.lan:15432/su_tu`,
  through `DATABASE_URL`.
- Run fixture generation and dry run first.
- Write a JSON backup of all prameny to
  `tmp/backups/su-tu-pre-stream-sources-20261211.json`.
- Run the loader, then verify counts, duplicates, Nížkovický potok, and the
  API.
- Rerun the loader to prove `inserted=0` and `updated=0`.

## Testing

- Relation parser: named river and stream, `name:cs` preference, way member
  order, missing first member skip, Czech boundary skip.
- Source selection: Nížkovický potok resolves to
  `16.9086683,49.1006935`, not a mid-stream way endpoint.
- Mapping: slug, source id, metadata, low confidence, requires review.
- Loader: 100 m dedup against existing prameny, seed guard, named-spring
  guard, idempotent rerun.
- Fixture counts and a known sample.
- Full API suite, ruff, mypy.

## Decision log

Add a row to `docs/design.md §21` recording that stream sources publish as
low-confidence prameny, with `requires_review=true` and no new category.
