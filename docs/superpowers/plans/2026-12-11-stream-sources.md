# Stream Source Prameny Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish one inferred source point per named OSM river or stream relation as a low-confidence `pramen` POI.

**Architecture:** A streaming relation reader finds named river/stream relations and their first main-stream way. A second pass reads member way refs and source node coordinates, writes a fixture, and the existing prameny loader applies 100 m and seed protection.

**Tech Stack:** Python 3.12, stdlib only, SQLAlchemy async session, existing `etl.pbf_confluences` primitives and `etl.load_pbf_springs.load_rows`.

**Spec:** `docs/superpowers/specs/2026-12-11-stream-sources-design.md`

## Global Constraints

- Base branch: `main` at `bcc0056`. Work in a fresh worktree from `main`.
- Python 3.12, no new dependencies.
- Keep relations with `waterway=river` or `waterway=stream` and a non-empty `name:cs` or `name`.
- Use `name:cs` first, then `name`.
- Choose the first way member with role `main_stream` or empty. Skip `side_stream`, `tributary`, `tunnel`, `spring`, and other roles. Skip the relation if none exists.
- Source is the first node of the chosen way. Skip if the way is missing from the PBF or the source is outside `12.0..19.0, 48.5..51.2`.
- Every POI: `category_slug=pramen`, `source=osm`, `source_id=osm:relation:<id>`, `confidence=low`, `status=published`, `requires_review=true`.
- 100 m dedup against existing published prameny. 1 km guard around the three seed prameny.
- Never delete existing rows.
- Live target: `nas.lan:15432/su_tu`, after a JSON prameny backup.
- ODbL attribution stays in the ETL README.

## Review Focus

- Relation member order: the first `main_stream` member must be the upstream segment; a `side_stream` first member must be skipped, not used.
- Missing first member: foreign or truncated relations must be skipped, not pinned at the border.
- `name:cs` preference: foreign names such as Elbe must publish as Labe.
- Nížkovický potok must resolve to `16.9086683,49.1006935`, not a mid-stream endpoint.
- Rerun must insert zero rows and keep every `osm:relation:<id>` stable.

---

### Task 1: Waterway relation parser and source selection

**Files:**
- Create: `apps/api/etl/pbf_stream_sources.py`
- Test: `apps/api/tests/test_pbf_stream_sources.py`

**Interfaces:**
- Consumes: `iter_pbf_blobs`, `_iter_fields`, `_iter_packed`, `_iter_primitive_groups`, `_zz_decode`, `read_way_refs`, `read_node_coords` from `etl.pbf_confluences`.
- Produces: `WaterwayRelation(relation_id: int, name: str, waterway: str, tags: dict[str, str], member_way_ids: tuple[int, ...], member_roles: tuple[str, ...])`; `read_waterway_relations(path: Path) -> list[WaterwayRelation]`; `first_main_stream_member(relation: WaterwayRelation) -> tuple[int, str] | None`; `StreamSource(relation_id: int, name: str, waterway: str, tags: dict[str, str], way_id: int, member_role: str, node_id: int, lon: float, lat: float)`; `build_stream_sources(path: Path, relations: Sequence[WaterwayRelation]) -> list[StreamSource]`; `source_to_dict(source: StreamSource) -> dict[str, Any]`; `main(argv: Sequence[str] | None = None) -> int`.

- [ ] **Step 1: Write the failing relation parser test**

Build a tiny PBF with two relations:
- relation 100, `type=waterway`, `waterway=stream`, `name=Test Creek`, members [way 10 role `side_stream`, way 11 role `main_stream`].
- relation 101, `type=waterway`, `waterway=river`, `name:cs=Test River`, member [way 12 role empty].

Assert `read_waterway_relations` returns both with member ids and roles in order, and skips an unnamed relation.

- [ ] **Step 2: Run the test and watch it fail**

Run: `apps/api/.venv/bin/python -m pytest --noconftest apps/api/tests/test_pbf_stream_sources.py -v`

Expected: FAIL with `ModuleNotFoundError: No module named 'etl.pbf_stream_sources'`.

- [ ] **Step 3: Implement relation parsing and member selection**

Parse relation fields 1, 2, 3, 8, 9, 10. Accumulate `memids` deltas and keep type `1` (WAY) members. Keep relation tags with `waterway in ('river','stream')` and a name. `first_main_stream_member` returns the first member whose role is `main_stream` or empty.

- [ ] **Step 4: Write the failing source selection test**

Use a tiny PBF where way 11 is present and starts at node 20 at `14.41,50.01`. Assert:

```python
sources = build_stream_sources(pbf, read_waterway_relations(pbf))
assert [(s.relation_id, s.node_id, s.lon, s.lat) for s in sources] == [
    (100, 20, 14.41, 50.01)
]
```

Add a relation whose first main-stream way is missing from the PBF and assert it is skipped.

- [ ] **Step 5: Implement `build_stream_sources` and the CLI**

Read way refs for all selected member ways. Read only the first node of each selected way. Apply the CZ bbox. `source_to_dict` emits node/relation/way/role/name/waterway/tags. CLI accepts `--pbf`, `--out`, `--stats-only`.

- [ ] **Step 6: Run the tests and commit**

Run: `apps/api/.venv/bin/python -m pytest --noconftest apps/api/tests/test_pbf_stream_sources.py -q`

```bash
git add apps/api/etl/pbf_stream_sources.py apps/api/tests/test_pbf_stream_sources.py
git commit -m "feat(etl): parse named stream relations and sources"
```

---

### Task 2: Stream source to pramen row mapping

**Files:**
- Create: `apps/api/etl/load_pbf_stream_sources.py`
- Test: `apps/api/tests/test_load_pbf_stream_sources.py`

**Interfaces:**
- Consumes: `StreamSource` from Task 1, `LaunchCandidate` from `etl.launch_volume`.
- Produces: `stream_source_name(tags: Mapping[str, str], fallback: str) -> str`; `stream_source_metadata(source: Mapping[str, Any]) -> dict[str, Any]`; `stream_source_to_row(item: Mapping[str, Any], *, source_version: str) -> LaunchCandidate | None`; `rows_from_payload(payload: Mapping[str, Any], *, source_version: str) -> list[LaunchCandidate]`.

- [ ] **Step 1: Write the failing mapping test**

```python
def test_stream_source_maps_to_low_confidence_pramen() -> None:
    row = stream_source_to_row(
        {
            "relation_id": 18933463,
            "node_id": 954540198,
            "way_id": 1049894880,
            "member_role": "main_stream",
            "name": "Nížkovický potok",
            "waterway": "stream",
            "lon": 16.9086683,
            "lat": 49.1006935,
            "tags": {"name": "Nížkovický potok", "waterway": "stream", "wikidata": "Q123041897"},
        },
        source_version="osm-pbf-2026-12-10",
    )
    assert row is not None
    assert row.category_slug == "pramen"
    assert row.slug == "pramen-stream-18933463"
    assert row.name == "Nížkovický potok"
    assert row.source_id == "osm:relation:18933463"
    assert row.confidence == "low"
    assert row.metadata["point_type"] == "stream_source"
    assert row.metadata["requires_review"] is True
```

Add `name:cs` preference and invalid coordinate cases.

- [ ] **Step 2: Run the test and watch it fail**

Expected: `ModuleNotFoundError: No module named 'etl.load_pbf_stream_sources'`.

- [ ] **Step 3: Implement mapping and metadata**

Metadata: `point_type`, `spring_type`, `requires_review`, `waterway`, `osm_relation_id`, `osm_node_id`, `osm_way_id`, `member_role`, optional `name:cs`, `wikidata`, `dibavod:id`, `wikipedia`, `source_method=relation_first_main_stream_way`.

- [ ] **Step 4: Run the mapping tests and commit**

Run: `apps/api/.venv/bin/python -m pytest --noconftest apps/api/tests/test_load_pbf_stream_sources.py -q`

```bash
git add apps/api/etl/load_pbf_stream_sources.py apps/api/tests/test_load_pbf_stream_sources.py
git commit -m "feat(etl): map stream sources to pramen POIs"
```

---

### Task 3: Idempotent stream source load

**Files:**
- Modify: `apps/api/etl/load_pbf_stream_sources.py`
- Test: `apps/api/tests/test_load_pbf_stream_sources.py`

**Interfaces:**
- Consumes: `load_rows(session: AsyncSession, rows: list[LaunchCandidate], *, seed_radius_m: float = 1000.0) -> dict[str, int]` from `etl.load_pbf_springs`.
- Produces: `load_stream_rows(session: AsyncSession, rows: list[LaunchCandidate]) -> dict[str, int]`; `load_stream_file(session: AsyncSession, path: Path, *, source_version: str) -> dict[str, int]`; CLI.

- [ ] **Step 1: Write the failing DB tests**

Use the test DB session. Insert a low-confidence anchor pramen at `12.5,49.5`, load a stream source at `12.5005,49.5`, assert `inserted=0`, `skipped_nearby=1`, `updated=0`. Insert a source far from seeds and existing rows, assert first run inserts 1 and second run reports `skipped_exists=1`. Clean up by `source_id` prefix.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `TEST_DATABASE_URL=... apps/api/.venv/bin/python -m pytest apps/api/tests/test_load_pbf_stream_sources.py -q`

Expected: `AttributeError` for `load_stream_rows`.

- [ ] **Step 3: Implement the loader and CLI**

Delegate to `load_rows` from `etl.load_pbf_springs` for 100 m and seed protection. CLI accepts `--json`, `--source-version`, `--database-url`, `--dry-run`. Print inserted, skipped exists, skipped nearby, skipped seed nearby, updated, total.

- [ ] **Step 4: Run the loader tests and commit**

```bash
git add apps/api/etl/load_pbf_stream_sources.py apps/api/tests/test_load_pbf_stream_sources.py
git commit -m "feat(etl): load stream source prameny"
```

---

### Task 4: Generate fixture, dry-run, load live DB, verify

**Files:**
- Create: `apps/api/etl/fixtures/osm_stream_sources_cz.json`
- Modify: `apps/api/etl/README.md`
- Modify: `docs/design.md`

- [ ] **Step 1: Generate the full fixture**

Run:

```bash
cd apps/api
uv run python -m etl.pbf_stream_sources \
  --pbf /workspace/su-tu/tmp/pbf/czech-republic-latest.osm.pbf \
  --out etl/fixtures/osm_stream_sources_cz.json
```

Expected: about `6,300` sources; Nížkovický potok at `16.9086683,49.1006935`.

- [ ] **Step 2: Dry-run and back up prameny**

```bash
uv run python -m etl.load_pbf_stream_sources \
  --json etl/fixtures/osm_stream_sources_cz.json \
  --source-version osm-pbf-2026-12-10 --dry-run
```

Write `tmp/backups/su-tu-pre-stream-sources-20261211.json` with all prameny.

- [ ] **Step 3: Load live DB**

```bash
DATABASE_URL='postgresql+asyncpg://su_tu:su_tu_dev_password@nas.lan:15432/su_tu' \
  uv run python -m etl.load_pbf_stream_sources \
  --json etl/fixtures/osm_stream_sources_cz.json \
  --source-version osm-pbf-2026-12-10
```

- [ ] **Step 4: Verify**

- Prameny total is about 8,700.
- OSM relation rows count equals inserted.
- Zero duplicate pairs within 100 m.
- Nížkovický potok exists at `16.9086683,49.1006935`.
- Seed ids 3,4,5 still exist.
- API bbox around Nížkovice returns the stream source.
- Rerun reports `inserted=0`, `updated=0`.

- [ ] **Step 5: Document and commit**

Add an ETL README section with the gate, source rule, counts, and rollback SQL. Add a decision-log row to `docs/design.md` for low-confidence stream sources in the pramen category.

Run ruff and the full API suite. Commit the fixture, README, and decision log.
