"""ETL ingestion tests per 6.2 6.3 6.4 14 17 (pytest)."""

import json
import os

import pytest
from sqlalchemy import text

from etl.ingest import (
    apply_candidates,
    build_diff,
    candidate_to_dict,
    dedup_candidates,
    default_fixture_path,
    haversine_m,
    load_raw_fixture,
    main,
    raw_to_candidate,
)

pytestmark = pytest.mark.asyncio

TEST_DATABASE_URL = os.getenv(
    "TEST_DATABASE_URL",
    "postgresql+asyncpg://su_tu:su_tu_dev_password@localhost:5432/su_tu",
)


def _fixture_raw(limit=None, source="all"):
    path = default_fixture_path()
    assert path.exists(), f"missing fixture {path}"
    return load_raw_fixture(path, limit, source)


# ---------------------------------------------------------------------------
# Snapshot diff on fixture
# ---------------------------------------------------------------------------
async def test_etl_snapshot_diff():
    raw = _fixture_raw()
    assert len(raw) == 8
    candidates, stats = build_diff(raw)
    assert stats == {"raw": 8, "filtered": 1, "deduped": 1, "kept": 6}
    assert len(candidates) == 6

    snap = [
        (c.source_id, c.category_slug, c.confidence, c.requires_review) for c in candidates
    ]
    # Sorted by source_id for deterministic snapshot.
    assert snap == sorted(snap)
    expected = sorted(
        [
            ("dibavod:soutok:jihlava-oslava", "soutok", "medium", False),
            ("dibavod:soutok:svratka-svitava", "soutok", "high", False),
            ("merged:pramen:u-buku", "pramen", "high", True),
            ("osm:node:999002", "soutok", "low", True),
            ("osm:node:999003", "pramen", "low", True),
            ("osm:node:pramen-u-lipy", "pramen", "medium", True),
        ]
    )
    assert snap == expected

    # Duplicate within 100m is suppressed, winner keeps highest confidence.
    ids = {c.source_id for c in candidates}
    assert "osm:node:999001" not in ids
    assert "dibavod:soutok:svratka-svitava" in ids

    # Confidence distribution per 6.2 6.3.
    conf = sorted(c.confidence for c in candidates)
    assert conf == ["high", "high", "low", "low", "medium", "medium"]

    # Traceability per 6.4: every candidate carries source_id and source_version.
    for c in candidates:
        d = candidate_to_dict(c)
        assert d["source_id"]
        assert d["source_version"]
        assert d["status"] == "pending"

    # Snapshot payload is JSON stable.
    payload = json.dumps([candidate_to_dict(c) for c in candidates], sort_keys=True)
    assert "svratka-svitava" in payload
    assert "mandatory review" in payload


async def test_etl_limit_and_source_filter():
    raw_limited = _fixture_raw(limit=2)
    assert len(raw_limited) == 2
    kept, stats = build_diff(raw_limited)
    assert stats["raw"] == 2
    assert len(kept) <= 2

    raw_osm = _fixture_raw(source="osm")
    # merged records pass any source filter, dibavod-only is excluded.
    srcs = {r.get("source") for r in raw_osm}
    assert "dibavod" not in srcs
    kept_osm, _ = build_diff(raw_osm)
    assert len(kept_osm) >= 1


# ---------------------------------------------------------------------------
# Idempotency: re-run produces same diff
# ---------------------------------------------------------------------------
async def test_etl_idempotent_rerun():
    raw = _fixture_raw()
    kept1, stats1 = build_diff(raw)
    kept2, stats2 = build_diff(raw)
    assert stats1 == stats2
    j1 = json.dumps([candidate_to_dict(c) for c in kept1], sort_keys=True)
    j2 = json.dumps([candidate_to_dict(c) for c in kept2], sort_keys=True)
    assert j1 == j2


async def test_etl_dry_run_cli_no_db_write(capsys):
    rc = main(["--dry-run"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "[etl] dry-run" in out
    assert "no DB write" in out
    assert "review_required" in out


# ---------------------------------------------------------------------------
# Dedup within 100m via haversine (mirrors ST_DWithin 100 in apply)
# ---------------------------------------------------------------------------
async def test_etl_dedup_100m_keeps_highest():
    base = {
        "category": "soutok",
        "name": "A",
        "source": "merged",
        "source_id": "test:a",
        "source_version": "v1",
        "dibavod": True,
        "osm": True,
        "river_a": "X",
        "river_b": "Y",
        "strahler_order": 5,
    }
    # About 44m away: lon +0.0004 and lat +0.0003 near 49N.
    near_low = dict(
        base,
        name="B",
        lon=16.6274,
        lat=49.1953,
        source="osm",
        source_id="test:b",
        dibavod=False,
        osm=True,
        strahler_order=3,
    )
    high = raw_to_candidate(dict(base, lon=16.627, lat=49.195))
    low = raw_to_candidate(near_low)
    assert high is not None and low is not None
    assert high.confidence == "high"
    dist = haversine_m(high.lon, high.lat, low.lon, low.lat)
    assert dist < 100, f"fixture pair must be within 100m, got {dist}"
    kept, dropped = dedup_candidates([low, high])
    assert dropped == 1
    assert len(kept) == 1
    assert kept[0].source_id == "test:a"


async def test_etl_dedup_far_points_both_kept():
    def _mk(sid: str, lon: float, lat: float):
        return raw_to_candidate(
            {
                "category": "soutok",
                "name": sid,
                "lon": lon,
                "lat": lat,
                "source": "dibavod",
                "source_id": sid,
                "source_version": "v1",
                "dibavod": True,
                "osm": False,
                "river_a": "X",
                "river_b": "Y",
                "strahler_order": 4,
            }
        )

    a = _mk("test:far-a", 16.6, 49.2)
    b = _mk("test:far-b", 16.6, 49.2015)
    assert a is not None and b is not None
    dist = haversine_m(a.lon, a.lat, b.lon, b.lat)
    assert dist > 100, f"far pair must exceed 100m, got {dist}"
    kept, dropped = dedup_candidates([a, b])
    assert dropped == 0
    assert len(kept) == 2


async def test_etl_dedup_is_per_category():
    soutok = raw_to_candidate(
        {
            "category": "soutok",
            "name": "S",
            "lon": 16.6,
            "lat": 49.2,
            "source": "merged",
            "source_id": "test:cat-s",
            "source_version": "v1",
            "dibavod": True,
            "osm": True,
            "river_a": "X",
            "river_b": "Y",
            "strahler_order": 5,
        }
    )
    pramen = raw_to_candidate(
        {
            "category": "pramen",
            "name": "P",
            "lon": 16.6,
            "lat": 49.2,
            "source": "osm",
            "source_id": "test:cat-p",
            "source_version": "v1",
            "tags": {"natural": "spring"},
            "cgs_match": False,
            "permanence": "perennial",
        }
    )
    assert soutok is not None and pramen is not None
    kept, dropped = dedup_candidates([soutok, pramen])
    assert dropped == 0
    assert len(kept) == 2


# ---------------------------------------------------------------------------
# Confidence gate per 6.2 6.3
# ---------------------------------------------------------------------------
async def test_etl_confidence_gate():
    # Soutok high: DIBAVOD plus OSM agree.
    high = raw_to_candidate(
        {
            "category": "soutok",
            "name": "H",
            "lon": 14.0,
            "lat": 50.0,
            "source": "merged",
            "source_id": "t:h",
            "dibavod": True,
            "osm": True,
            "river_a": "A",
            "river_b": "B",
            "strahler_order": 5,
        }
    )
    assert high is not None
    assert high.confidence == "high"
    assert high.requires_review is False

    # Soutok medium: single source with names and order >= 2.
    med = raw_to_candidate(
        {
            "category": "soutok",
            "name": "M",
            "lon": 14.1,
            "lat": 50.0,
            "source": "dibavod",
            "source_id": "t:m",
            "dibavod": True,
            "osm": False,
            "river_a": "A",
            "river_b": "B",
            "strahler_order": 3,
        }
    )
    assert med is not None
    assert med.confidence == "medium"
    assert med.requires_review is False

    # Soutok low: missing names or low order needs review.
    low = raw_to_candidate(
        {
            "category": "soutok",
            "name": "L",
            "lon": 14.2,
            "lat": 50.0,
            "source": "osm",
            "source_id": "t:l",
            "dibavod": False,
            "osm": True,
            "river_a": "",
            "river_b": "",
            "strahler_order": 1,
        }
    )
    assert low is not None
    assert low.confidence == "low"
    assert low.requires_review is True

    # Spring high: OSM plus CGS agree with name.
    sh = raw_to_candidate(
        {
            "category": "pramen",
            "name": "Studanka",
            "lon": 15.0,
            "lat": 50.0,
            "source": "merged",
            "source_id": "t:sh",
            "tags": {"natural": "spring"},
            "cgs_match": True,
            "permanence": "perennial",
        }
    )
    assert sh is not None
    assert sh.confidence == "high"
    assert sh.requires_review is True

    # Spring low: seasonal needs review.
    sl = raw_to_candidate(
        {
            "category": "pramen",
            "name": "Sezonni",
            "lon": 15.1,
            "lat": 50.0,
            "source": "osm",
            "source_id": "t:sl",
            "tags": {"natural": "spring"},
            "cgs_match": False,
            "permanence": "seasonal",
            "seasonal": True,
        }
    )
    assert sl is not None
    assert sl.confidence == "low"
    assert sl.requires_review is True

    # Bare drinking_water tap is not a spring per 6.3 and is filtered.
    tap = raw_to_candidate(
        {
            "category": "pramen",
            "name": "Kohoutek",
            "lon": 15.2,
            "lat": 50.0,
            "source": "osm",
            "source_id": "t:tap",
            "tags": {"amenity": "drinking_water"},
            "cgs_match": False,
        }
    )
    assert tap is None


# ---------------------------------------------------------------------------
# Apply writes staging pending with traceability, re-run is idempotent
# ---------------------------------------------------------------------------
async def _cleanup_fixture_rows(db_session, source_ids: list[str]):
    if not source_ids:
        return
    await db_session.execute(
        text("DELETE FROM staging_pois WHERE source_id = ANY(:ids)"),
        {"ids": source_ids},
    )
    await db_session.commit()


async def test_etl_apply_writes_pending_and_idempotent(db_session):
    raw = _fixture_raw()
    candidates, _ = build_diff(raw)
    source_ids = [c.source_id for c in candidates]
    await _cleanup_fixture_rows(db_session, source_ids)

    try:
        first = await apply_candidates(candidates, TEST_DATABASE_URL)
        assert first["inserted"] == len(candidates)
        assert first["total"] == len(candidates)

        rows = (
            await db_session.execute(
                text(
                    "SELECT source_id, source_version, status, confidence "
                    "FROM staging_pois WHERE source_id = ANY(:ids)"
                ),
                {"ids": source_ids},
            )
        ).fetchall()
        assert len(rows) == len(candidates)
        for _sid, version, status, _conf in rows:
            assert status == "pending"
            assert version

        second = await apply_candidates(candidates, TEST_DATABASE_URL)
        assert second["inserted"] == 0
        assert second["skipped_exists"] == len(candidates)
    finally:
        await _cleanup_fixture_rows(db_session, source_ids)


async def test_etl_apply_dedup_100m_db(db_session):
    lon, lat = 16.70, 49.30
    high = raw_to_candidate(
        {
            "category": "soutok",
            "name": "DB High",
            "lon": lon,
            "lat": lat,
            "source": "merged",
            "source_id": "test-db:high",
            "source_version": "v1",
            "dibavod": True,
            "osm": True,
            "river_a": "A",
            "river_b": "B",
            "strahler_order": 5,
        }
    )
    # About 30m east of high.
    low = raw_to_candidate(
        {
            "category": "soutok",
            "name": "DB Low",
            "lon": lon + 0.0004,
            "lat": lat,
            "source": "osm",
            "source_id": "test-db:low",
            "source_version": "v1",
            "dibavod": False,
            "osm": True,
            "river_a": "A",
            "river_b": "B",
            "strahler_order": 2,
        }
    )
    assert high is not None and low is not None
    assert haversine_m(high.lon, high.lat, low.lon, low.lat) < 100
    await _cleanup_fixture_rows(db_session, ["test-db:high", "test-db:low"])
    try:
        r1 = await apply_candidates([high], TEST_DATABASE_URL)
        assert r1["inserted"] == 1
        # Lower confidence neighbor within 100m is skipped via ST_DWithin.
        r2 = await apply_candidates([low], TEST_DATABASE_URL)
        assert r2["inserted"] == 0
        assert r2["skipped_nearby"] == 1
    finally:
        await _cleanup_fixture_rows(db_session, ["test-db:high", "test-db:low"])
