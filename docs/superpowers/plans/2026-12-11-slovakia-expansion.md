# Slovakia Dataset Expansion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Slovak confluences, springs, and stream source prameny, and label every POI with its physical country.

**Architecture:** Reuse the three PBF pipelines with per-country fixtures. Add a deterministic country boundary builder, a physical-country assignment pass, a Slovakia stream boundary option, and a confluence 100 m prefilter so Slovak loads cannot overwrite Czech rows.

**Tech Stack:** Python 3.12, Shapely, existing PBF parsers, SQLAlchemy async, PostGIS.

**Spec:** `docs/superpowers/specs/2026-12-11-slovakia-expansion-design.md`

## Global Constraints

- Base branch: `feat/stream-sources` at `a8283f5`. The stream source slice is a prerequisite and is merged together with this work.
- Slovakia PBF: `https://download.geofabrik.de/europe/slovakia/slovakia-latest.osm.pbf`, verify MD5.
- Slovakia boundary relation: 14296. Czech boundary relation: 51684.
- Boundary simplification: `0.0001` degrees, Shapely `preserve_topology=True`.
- `metadata.country` means physical location: `CZ`, `SK`, or null.
- 100 m dedup within category. Never overwrite an existing row with a different country.
- Czech seed prameny keep the 1 km guard. No Slovak seeds.
- Rollback hides `country=SK` rows, preserving visits.
- No API, web, or mobile contract changes.
- ODbL attribution stays in the ETL README.

## Review Focus

- Existing Czech border spill must become null or SK by geometry, not blanket CZ.
- Slovak confluence load must not overwrite a Czech low-confidence row within 100 m.
- Slovakia boundary must reject Austrian, Hungarian, Polish, and Czech points, and accept Bratislava and Košice.
- Country assignment must be idempotent and must not create duplicate metadata keys.
- Slovak rows must remain hidden-rollback friendly with visits preserved.

---

### Task 1: Download Slovakia PBF and build country boundaries

**Files:**

- Create: `apps/api/etl/country_boundaries.py`
- Test: `apps/api/tests/test_country_boundaries.py`
- Create: `apps/api/etl/fixtures/slovakia_boundary.geojson`
- Regenerate: `apps/api/etl/fixtures/czechia_boundary.geojson`

**Interfaces:**

- Consumes: `_iter_fields`, `_iter_packed`, `_iter_primitive_groups`, `assemble_rings`, `iter_pbf_blobs`, `read_node_coords`, `read_way_refs` from `etl.pbf_confluences`.
- Produces: `read_boundary_ways(path: Path, relation_id: int) -> tuple[int, ...]`; `build_boundary(path: Path, relation_id: int, *, simplify_deg: float = 0.0001) -> BaseGeometry`; `load_boundary(path: Path) -> BaseGeometry`; `main(argv: Sequence[str] | None = None) -> int`.

- [ ] **Step 1: Download and verify the PBF**

```bash
mkdir -p tmp/pbf
curl -L -o tmp/pbf/slovakia-latest.osm.pbf \
  https://download.geofabrik.de/europe/slovakia/slovakia-latest.osm.pbf
curl -L -o tmp/pbf/slovakia-latest.osm.pbf.md5 \
  https://download.geofabrik.de/europe/slovakia/slovakia-latest.osm.pbf.md5
cd tmp/pbf && md5sum -c slovakia-latest.osm.pbf.md5
```

- [ ] **Step 2: Write the failing boundary builder test**

Tiny PBF with one boundary relation 200 (`admin_level=2`, `ISO3166-1=CZ`) and four way members forming a square around `14.4,50.0`. Assert `build_boundary` returns a polygon that covers a point inside and rejects a point outside.

- [ ] **Step 3: Run the test and watch it fail**

Expected: `ModuleNotFoundError: No module named 'etl.country_boundaries'`.

- [ ] **Step 4: Implement the builder**

Parse relation tags and outer/empty-role way members. Assemble rings, build polygons, union, simplify, and write a one-feature GeoJSON. CLI accepts `--pbf`, `--relation-id`, `--out`, `--simplify-deg`.

- [ ] **Step 5: Generate both boundaries and verify**

```bash
cd apps/api
uv run python -m etl.country_boundaries \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --relation-id 14296 --out etl/fixtures/slovakia_boundary.geojson

uv run python -m etl.country_boundaries \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --relation-id 51684 --out etl/fixtures/czechia_boundary.geojson
```

Verify Bratislava `17.1077,48.1486` and Košice `21.2611,48.7164` inside SK. Verify `16.9086683,49.1006935` inside CZ. Verify a German point `13.5637857,48.9625867` outside both.

- [ ] **Step 6: Commit**

```bash
git add apps/api/etl/country_boundaries.py apps/api/tests/test_country_boundaries.py \
  apps/api/etl/fixtures/slovakia_boundary.geojson apps/api/etl/fixtures/czechia_boundary.geojson
git commit -m "feat(etl): build country boundary polygons"
```

---

### Task 2: Assign physical country to every POI

**Files:**

- Create: `apps/api/etl/assign_country.py`
- Test: `apps/api/tests/test_assign_country.py`

**Interfaces:**

- Consumes: `load_boundary` from Task 1.
- Produces: `country_for_point(czech: BaseGeometry, slovak: BaseGeometry, lon: float, lat: float) -> str | None`; `assign_country(session: AsyncSession, *, dry_run: bool) -> dict[str, int]`; CLI.

- [ ] **Step 1: Write the failing pure and DB tests**

Pure:

```python
assert country_for_point(cz, sk, 14.4, 50.0) == "CZ"
assert country_for_point(cz, sk, 17.1, 48.1) == "SK"
assert country_for_point(cz, sk, 13.5, 48.9) is None
```

DB: insert one test POI in each of CZ, SK, and outside both. Run `assign_country`, assert metadata countries and counts. Run again, assert zero changes.

- [ ] **Step 2: Run the tests and watch them fail**

Expected: `ModuleNotFoundError: No module named 'etl.assign_country'`.

- [ ] **Step 3: Implement the assignment pass**

Query all POIs with id, lon, lat, metadata. Set `metadata["country"]` to CZ, SK, or null. Batch update only changed rows. CLI accepts `--database-url` and `--dry-run`.

- [ ] **Step 4: Run the live backfill**

Write a pre-backfill backup to `tmp/backups/su-tu-pre-country-20261211.json`. Run dry-run, review counts, then apply.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/assign_country.py apps/api/tests/test_assign_country.py
git commit -m "feat(etl): assign physical country metadata"
```

---

### Task 3: Slovakia stream boundary and confluence prefilter

**Files:**

- Modify: `apps/api/etl/pbf_stream_sources.py`
- Modify: `apps/api/etl/load_pbf_confluences.py`
- Test: `apps/api/tests/test_pbf_stream_sources.py`
- Test: `apps/api/tests/test_load_pbf_confluences.py` (create if absent)

**Interfaces:**

- `pbf_stream_sources.main` gains `--boundary PATH`.
- `load_pbf_confluences` produces `load_confluence_rows(session: AsyncSession, rows: list[LaunchCandidate]) -> dict[str, int]` that pre-filters existing published `soutok` rows within 100 m before `apply_launch_to_pois`.

- [ ] **Step 1: Write the failing stream boundary CLI test**

A tiny PBF with a source inside one square and one outside. Run `main` with `--boundary` pointing at a one-feature GeoJSON square. Assert only the inside source is written.

- [ ] **Step 2: Write the failing confluence prefilter test**

Insert a low-confidence anchor soutok at `12.5,49.5`. Load a medium candidate at `12.5005,49.5`. Assert `inserted=0`, `skipped_nearby=1`, `updated=0`, and the anchor source id and confidence are unchanged.

- [ ] **Step 3: Run both tests and watch them fail**

Expected: unknown `--boundary` and missing `load_confluence_rows`.

- [ ] **Step 4: Implement both changes**

`--boundary` loads the provided GeoJSON via `load_boundary`. The confluence prefilter mirrors the prameny loader: existing source ids are kept for `skipped_exists`; any other row within 100 m is counted `skipped_nearby`; only the rest go to `apply_launch_to_pois`.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/pbf_stream_sources.py apps/api/etl/load_pbf_confluences.py \
  apps/api/tests/test_pbf_stream_sources.py apps/api/tests/test_load_pbf_confluences.py
git commit -m "feat(etl): add country boundary and confluence dedup"
```

---

### Task 4: Generate Slovak fixtures, load, verify, document

**Files:**

- Create: `apps/api/etl/fixtures/osm_confluences_sk.json`
- Create: `apps/api/etl/fixtures/osm_springs_sk.json`
- Create: `apps/api/etl/fixtures/osm_stream_sources_sk.json`
- Modify: `apps/api/etl/README.md`
- Modify: `docs/design.md`

- [ ] **Step 1: Generate the three fixtures**

```bash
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

- [ ] **Step 2: Load all three**

Use the commands in the spec. Record inserted, skipped exists, skipped nearby, and total for each.

- [ ] **Step 3: Run the mandatory bank pin pass**

After the confluence load and before country assignment, run the bank pin
dry-run and apply. The loader inserts the crossing and does not move pins.

```bash
cd apps/api
uv run python -m etl.bank_pins \
  --pbf /workspace/su-tu/tmp/pbf/slovakia-latest.osm.pbf \
  --candidates etl/fixtures/osm_confluences_sk.json \
  --out /tmp/opencode/su-tu-pbf/bank-pins-sk.json

DATABASE_URL=postgresql://... uv run python -m etl.apply_bank_pins \
  --json /tmp/opencode/su-tu-pbf/bank-pins-sk.json --dry-run
DATABASE_URL=postgresql://... uv run python -m etl.apply_bank_pins \
  --json /tmp/opencode/su-tu-pbf/bank-pins-sk.json
```

Verify `pin_rule` counts and spot-check that moved pins sit on the bank. A
lake or reservoir confluence with no wedge tip within 300 m moves to the
tributary mouth with `pin_rule=river_mouth`, capped at 3,000 m.

- [ ] **Step 4: Assign country and verify**

Run `etl.assign_country` dry-run and apply. Verify:

- Every POI has a country value or null.
- SK count equals Slovak rows inside Slovakia.
- Bratislava and Košice bboxes return SK POIs.
- No cross-border 100 m duplicate pairs.
- Czech seed ids 3,4,5 remain.
- Rerun all three loaders: inserted zero.
- Confluence rows moved by the bank pass have `pin_rule=wedge_tip`,
  `synthetic_bank`, or `river_mouth`; rows without a bank point are listed as
  `no_bank` in the bank JSON.

- [ ] **Step 5: Update docs and commit**

Add Slovakia commands, counts, country assignment, and hide rollback to the ETL README. Update `docs/design.md` scope and decision log.

Run ruff, mypy, and the full API suite. Commit fixtures, README, and design.
