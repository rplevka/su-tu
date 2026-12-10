# OSM Spring Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extract Czech OSM spring nodes from the downloaded PBF and publish the named, public, non-seasonal ones as `pramen` POIs.

**Architecture:** A streaming PBF node reader writes a reproducible fixture with all spring nodes and tags. A second module applies the import gate, maps tags to POI metadata, protects the three seed prameny, and loads through the existing idempotent published-POI path.

**Tech Stack:** Python 3.12, stdlib only, SQLAlchemy async session, existing `etl.launch_volume.apply_launch_to_pois`.

**Spec:** `docs/superpowers/specs/2026-12-10-springs-pbf-import-design.md`

## Global Constraints

- Python 3.12, no new dependencies.
- Full Czechia uses the local PBF at `tmp/pbf/czech-republic-latest.osm.pbf`. Overpass is spot-check only.
- Import gate: `natural=spring` or `man_made=spring`, a non-empty `name` or `name:cs`, not seasonal or intermittent, not `access=private` or `access=no`, not `disused=yes` or `abandoned=yes`.
- Every imported row is `category_slug=pramen`, `source=osm`, `source_id=osm:node:<id>`, `confidence=medium`, `status=published`.
- 100 m dedup against existing published prameny.
- Skip incoming springs within 1 km of the three seed prameny (`pramen-labe`, `pramen-vltava`, `pramen-moravy`).
- Never delete existing rows.
- ODbL attribution stays in the ETL README.

## Review Focus

- Dense PBF nodes where many nodes have no tags: `keys_vals` alignment must not shift tags between nodes.
- `intermittent=no` must stay included while `intermittent=yes` is excluded.
- The OSM Morava source is 317 m from the seed pramen: the 1 km seed guard must stop the duplicate.
- The OSM Vltava source is 46 m from the seed pramen: the normal 100 m loader dedup must stop it even without the seed guard.
- Rerunning the loader must insert zero new rows and keep all source ids stable.

---

### Task 1: PBF spring node reader

**Files:**
- Create: `apps/api/etl/pbf_springs.py`
- Test: `apps/api/tests/test_pbf_springs.py`

**Interfaces:**
- Consumes: `etl.pbf_confluences.iter_pbf_blobs`, `_iter_fields`, `_iter_packed`, `_iter_primitive_groups`, `_append_signed_deltas`, `_zz_decode`.
- Produces: `SpringNode(node_id: int, lon: float, lat: float, tags: dict[str, str])`; `is_spring(tags: dict[str, str]) -> bool`; `read_spring_nodes(path: Path) -> list[SpringNode]`; `spring_to_dict(node: SpringNode) -> dict[str, Any]`; `main(argv: Sequence[str] | None = None) -> int`.

- [ ] **Step 1: Write the failing plain-node and dense-node tests**

```python
def test_read_spring_nodes_plain_and_dense(tmp_path: Path) -> None:
    pbf = tmp_path / "springs.osm.pbf"
    _spring_pbf(pbf)
    nodes = read_spring_nodes(pbf)
    assert [(n.node_id, n.tags["name"]) for n in nodes] == [
        (1, "Plain spring"),
        (3, "Dense spring"),
        (4, "Built spring"),
    ]
    assert nodes[0].lon == pytest.approx(14.41)
    assert nodes[0].lat == pytest.approx(50.01)
```

Include a dense block where node 2 has no tags and nodes 3 and 4 do, so the tag alignment is tested. Node 4 is `man_made=spring` with no `natural` tag.

Add a `_spring_pbf(path: Path) -> None` helper in the test file that writes one plain node, one dense block with three nodes, a string table, and the standard blob framing. Reuse the low-level helpers from `tests/test_pbf_confluences.py` if importing them keeps the test readable.

- [ ] **Step 2: Run the test and watch it fail**

Run: `apps/api/.venv/bin/python -m pytest --noconftest apps/api/tests/test_pbf_springs.py::test_read_spring_nodes_plain_and_dense -v`

Expected: FAIL with `ModuleNotFoundError: No module named 'etl.pbf_springs'`.

- [ ] **Step 3: Implement the reader**

Create `pbf_springs.py` with:

```python
@dataclass(frozen=True)
class SpringNode:
    node_id: int
    lon: float
    lat: float
    tags: dict[str, str]

def is_spring(tags: dict[str, str]) -> bool:
    return tags.get("natural") == "spring" or tags.get("man_made") == "spring"
```

Parse plain `Node` fields 1, 2, 3, 8, 9. Parse `DenseNodes` fields 1, 8, 9, 10. The dense `keys_vals` array is a flat sequence of key string index, value string index, terminated by `0` for each node, including nodes with no tags. Decode coords with the group granularity and offsets.

- [ ] **Step 4: Run the reader tests**

Run: `apps/api/.venv/bin/python -m pytest --noconftest apps/api/tests/test_pbf_springs.py -q`

Expected: PASS.

- [ ] **Step 5: Add the CLI and fixture-shape test**

`main` accepts `--pbf`, `--out`, `--stats-only`. The JSON shape is:

```json
{
  "source": "geofabrik-czechia-osm-pbf",
  "pbf": "...",
  "generated_at": "...",
  "count": 4866,
  "candidates": [
    {"node_id": 778102, "lon": 12.4031222, "lat": 50.1483831, "name": "Císařský pramen", "tags": {"natural": "spring"}}
  ]
}
```

Test `main(["--pbf", str(pbf), "--out", str(out)])` writes `count=3` for the tiny fixture.

- [ ] **Step 6: Run all parser tests and commit**

Run: `apps/api/.venv/bin/python -m pytest --noconftest apps/api/tests/test_pbf_springs.py -q`

Expected: PASS.

```bash
git add apps/api/etl/pbf_springs.py apps/api/tests/test_pbf_springs.py
git commit -m "feat(etl): parse OSM spring nodes from PBF"
```

---

### Task 2: Spring import gate and POI row mapping

**Files:**
- Create: `apps/api/etl/load_pbf_springs.py`
- Test: `apps/api/tests/test_load_pbf_springs.py`

**Interfaces:**
- Consumes: `SpringNode`, `read_spring_nodes` from Task 1; `LaunchCandidate` from `etl.launch_volume`.
- Produces: `spring_name(tags: Mapping[str, str]) -> str`; `is_importable_spring(tags: Mapping[str, str]) -> bool`; `spring_metadata(tags: Mapping[str, str], node_id: int) -> dict[str, Any]`; `spring_to_row(item: Mapping[str, Any], *, source_version: str) -> LaunchCandidate | None`; `rows_from_payload(payload: Mapping[str, Any], *, source_version: str) -> list[LaunchCandidate]`.

- [ ] **Step 1: Write the failing gate and metadata tests**

```python
def test_gate_keeps_named_public_nonseasonal() -> None:
    assert is_importable_spring({"natural": "spring", "name": "Dobrá voda"}) is True
    assert is_importable_spring({"natural": "spring", "name:cs": "Dobrá voda"}) is True

def test_gate_rejects_unnamed_and_bad_states() -> None:
    assert is_importable_spring({"natural": "spring"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "intermittent": "yes"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "intermittent": "no"}) is True
    assert is_importable_spring({"natural": "spring", "name": "X", "seasonal": "yes"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "access": "private"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "access": "no"}) is False
    assert is_importable_spring({"natural": "spring", "name": "X", "disused": "yes"}) is False
    assert is_importable_spring({"amenity": "drinking_water", "name": "Tap"}) is False
```

Metadata assertions:

```python
def test_spring_metadata_maps_osm_tags() -> None:
    meta = spring_metadata(
        {
            "natural": "spring",
            "name": "Pramen",
            "man_made": "spring_box",
            "drinking_water": "yes",
            "ele": "512",
            "access": "yes",
            "water_characteristic": "mineral",
            "wikidata": "Q1",
        },
        123,
    )
    assert meta["spring_type"] == "spring_box"
    assert meta["drinking_water"] == "yes"
    assert meta["elevation_m"] == 512
    assert meta["permanence"] == "perennial"
    assert meta["osm_node_id"] == 123
```

- [ ] **Step 2: Run the tests and watch them fail**

Run: `apps/api/.venv/bin/python -m pytest --noconftest apps/api/tests/test_load_pbf_springs.py::test_gate_keeps_named_public_nonseasonal -v`

Expected: FAIL with `ModuleNotFoundError: No module named 'etl.load_pbf_springs'`.

- [ ] **Step 3: Implement the gate and row mapping**

`spring_name` returns stripped `name`, else stripped `name:cs`, else `""`.

`is_importable_spring` returns False when:

- neither `natural=spring` nor `man_made=spring`
- `spring_name` is empty
- `seasonal` in `yes`, `spring`, `summer`, `autumn`, `winter`
- `intermittent == "yes"`
- `permanence` in `seasonal`, `intermittent`
- `access` in `private`, `no`
- `disused == "yes"` or `abandoned == "yes"`

`spring_metadata` stores: `permanence="perennial"`, `spring_type` from `man_made` (`spring_box` -> `spring_box`, `water_well` -> `well`, else `spring`), optional `drinking_water`, optional `elevation_m` from `ele`, optional `access`, optional `water_characteristic`, optional `wikidata`, `wikipedia`, `website`, and `osm_node_id`.

`spring_to_row` returns `LaunchCandidate` with slug `pramen-osm-<node_id>`, source `osm`, source id `osm:node:<node_id>`, confidence `medium`, and the metadata above. Return None when the gate rejects the tags or coordinates are invalid.

- [ ] **Step 4: Run the gate and mapping tests**

Run: `apps/api/.venv/bin/python -m pytest --noconftest apps/api/tests/test_load_pbf_springs.py -q`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/load_pbf_springs.py apps/api/tests/test_load_pbf_springs.py
git commit -m "feat(etl): gate and map OSM spring POIs"
```

---

### Task 3: Idempotent load with seed protection

**Files:**
- Modify: `apps/api/etl/load_pbf_springs.py`
- Test: `apps/api/tests/test_load_pbf_springs.py`

**Interfaces:**
- Consumes: `apply_launch_to_pois(candidates: list[LaunchCandidate], session: AsyncSession) -> dict[str, int]` from `etl.launch_volume`.
- Produces: `load_rows(session: AsyncSession, rows: list[LaunchCandidate], *, seed_radius_m: float = 1000.0) -> dict[str, int]`; `load_file(session: AsyncSession, path: Path, *, source_version: str) -> dict[str, int]`; CLI.

- [ ] **Step 1: Write the failing seed-guard and idempotency tests**

Use the existing test DB session. Insert or use the seeded prameny. Pick a candidate 317 m from the `Pramen Moravy` seed and assert it is skipped:

```python
async def test_load_rows_skips_spring_near_seed(db_session) -> None:
    rows = [row_for("osm:node:test-morava-near-seed", 16.8493899, 50.2051284)]
    stats = await load_rows(db_session, rows)
    assert stats["skipped_seed_nearby"] == 1
    assert stats["inserted"] == 0
```

Add a second candidate far from every seed and assert the first run inserts it and the second run reports `skipped_exists=1`.

Clean up test rows by `source_id` prefix in a `finally` block.

Add a second test for the normal 100 m loader dedup without relying on seeds: insert a temporary published pramen at `14.0,50.0`, load a candidate at `14.0005,50.0`, and assert `skipped_nearby == 1` and `inserted == 0`.

Define a small test helper `row_for(source_id: str, lon: float, lat: float) -> LaunchCandidate` that builds a valid pramen row with the same fields as Task 2.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `TEST_DATABASE_URL=postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu_test apps/api/.venv/bin/python -m pytest apps/api/tests/test_load_pbf_springs.py -q`

Expected: FAIL with `AttributeError: module ... has no attribute 'load_rows'`.

- [ ] **Step 3: Implement seed protection and the loader CLI**

`load_rows` queries the three seed points:

```sql
SELECT ST_X(geom::geometry), ST_Y(geom::geometry)
FROM pois
WHERE category_id = (SELECT id FROM categories WHERE slug='pramen')
  AND slug IN ('pramen-labe','pramen-vltava','pramen-moravy')
```

Drop rows within `seed_radius_m` using the existing haversine helper. Call `apply_launch_to_pois` on the rest and add `skipped_seed_nearby` to its stats.

The CLI accepts `--json`, `--source-version`, `--database-url`, `--dry-run`. Dry-run reads the JSON, applies the gate, prints the row count, and returns without a database connection. Apply creates an async engine, calls `load_file`, and prints inserted, skipped exists, skipped nearby, skipped seed nearby, updated, and total.

- [ ] **Step 4: Run the loader tests**

Run: `TEST_DATABASE_URL=... apps/api/.venv/bin/python -m pytest apps/api/tests/test_load_pbf_springs.py -q`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/etl/load_pbf_springs.py apps/api/tests/test_load_pbf_springs.py
git commit -m "feat(etl): load spring POIs with seed protection"
```

---

### Task 4: Generate fixture, dry-run, load live DB, verify

**Files:**
- Create: `apps/api/etl/fixtures/osm_springs_cz.json`
- Modify: `apps/api/etl/README.md`

**Interfaces:**
- Consumes: Task 1 CLI and Task 3 CLI.
- Produces: committed fixture, live published prameny.

- [ ] **Step 1: Generate the full fixture**

Run:

```bash
cd apps/api
uv run python -m etl.pbf_springs \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --out etl/fixtures/osm_springs_cz.json
```

Expected: `count=4866`.

- [ ] **Step 2: Dry-run the loader and review the count**

Run:

```bash
cd apps/api
uv run python -m etl.load_pbf_springs \
  --json etl/fixtures/osm_springs_cz.json \
  --source-version osm-pbf-2026-12-10 --dry-run
```

Expected: about `2584` rows, before spatial dedup.

- [ ] **Step 3: Back up prameny and load**

Write a JSON backup of all `pramen` POIs to `tmp/backups/su-tu-pre-springs-20261210.json`, including id, source_id, lon, lat, metadata, and updated_at. Then run the loader against the live DB:

```bash
cd apps/api
DATABASE_URL='postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu' \
  uv run python -m etl.load_pbf_springs \
  --json etl/fixtures/osm_springs_cz.json \
  --source-version osm-pbf-2026-12-10
```

Expected stats: inserted about `2500`, skipped nearby small, skipped seed nearby at least 1 (Morava), updated 0.

- [ ] **Step 4: Verify the live database**

```sql
SELECT count(*) FROM pois WHERE category_id=(SELECT id FROM categories WHERE slug='pramen');
SELECT count(*) FROM pois p WHERE category_id=(SELECT id FROM categories WHERE slug='pramen')
  AND EXISTS (
    SELECT 1 FROM pois q WHERE q.id<>p.id
      AND q.category_id=p.category_id
      AND ST_DWithin(p.geom,q.geom,100)
  );
```

Expected: total about `2500`, duplicate pairs `0`. Confirm seed rows `3,4,5` still exist.

- [ ] **Step 5: Verify the API and rerun idempotency**

Run the loader again. Expected: `inserted=0`, `skipped_exists` equal to the previous inserted count.

Check:

```bash
curl -sS 'http://nas.lan:18000/api/v1/pois?bbox=12.39,50.14,12.41,50.16&category=pramen&limit=100'
```

Expected: at least one `category_slug=pramen` feature with `source=osm`. The known sample is `Císařský pramen` at `12.4031222,50.1483831`.

- [ ] **Step 6: Update README, lint, commit**

Add a short "OSM spring import" section with the two commands, the gate, and the seed guard.

Run:

```bash
apps/api/.venv/bin/ruff check apps/api/etl apps/api/tests/test_pbf_springs.py apps/api/tests/test_load_pbf_springs.py
apps/api/.venv/bin/ruff format --check apps/api/etl/pbf_springs.py apps/api/etl/load_pbf_springs.py apps/api/tests/test_pbf_springs.py apps/api/tests/test_load_pbf_springs.py
apps/api/.venv/bin/python -m pytest --noconftest apps/api/tests/test_pbf_springs.py apps/api/tests/test_load_pbf_springs.py -q
```

```bash
git add apps/api/etl/fixtures/osm_springs_cz.json apps/api/etl/README.md
git commit -m "feat(etl): import Czech OSM springs"
```
