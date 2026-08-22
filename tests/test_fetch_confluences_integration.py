"""Integration tests for fetch_confluences (in-memory SQLite DB)."""

from __future__ import annotations

import pytest
import responses as rsps_lib

from su_tu.fetch_confluences import fetch_confluences
from su_tu.models import Confluence, get_engine, init_db
from su_tu.osm_client import OVERPASS_URL
from sqlalchemy.orm import Session


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

BBOX = "50.0,13.0,51.0,14.0"
DB_URL = "sqlite://"  # in-memory


def _overpass_response():
    """Minimal Overpass JSON with one confluence at node 5."""
    return {
        "version": 0.6,
        "elements": [
            {
                "type": "way",
                "id": 1001,
                "nodes": [10, 5],
                "tags": {"waterway": "river", "name": "Ohre", "width": "30"},
            },
            {
                "type": "way",
                "id": 1002,
                "nodes": [5, 20],
                "tags": {"waterway": "stream", "name": "Bila", "width": "8"},
            },
            {"type": "node", "id": 10, "lat": 50.0, "lon": 13.0, "tags": {}},
            {
                "type": "node",
                "id": 5,
                "lat": 50.5,
                "lon": 13.5,
                "tags": {"name": "Soutok Ohre a Bila"},
            },
            {"type": "node", "id": 20, "lat": 51.0, "lon": 14.0, "tags": {}},
        ],
    }


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------


@rsps_lib.activate
def test_fetch_confluences_inserts_row(monkeypatch):
    """One confluence is inserted into the in-memory database."""
    monkeypatch.setattr("su_tu.osm_client._RETRY_WAIT", 0)
    rsps_lib.add(rsps_lib.POST, OVERPASS_URL, json=_overpass_response(), status=200)

    count = fetch_confluences(bbox=BBOX, database_url=DB_URL)
    assert count == 1


@rsps_lib.activate
def test_fetch_confluences_data_correct(monkeypatch):
    """Verify all fields are correctly persisted."""
    monkeypatch.setattr("su_tu.osm_client._RETRY_WAIT", 0)
    rsps_lib.add(rsps_lib.POST, OVERPASS_URL, json=_overpass_response(), status=200)

    # We need the engine to inspect the DB *after* fetch
    engine = get_engine(DB_URL)
    init_db(engine)

    # Patch get_engine inside fetch_confluences to reuse the same in-memory DB
    import su_tu.fetch_confluences as mod

    original_get_engine = mod.get_engine
    mod.get_engine = lambda url: engine
    try:
        fetch_confluences(bbox=BBOX, database_url=DB_URL)
    finally:
        mod.get_engine = original_get_engine

    with Session(engine) as session:
        rows = session.query(Confluence).all()

    assert len(rows) == 1
    c = rows[0]
    assert c.id == 5
    assert c.lat == 50.5
    assert c.lon == 13.5
    assert c.name == "Soutok Ohre a Bila"
    assert "1001" in c.osm_way_ids
    assert "1002" in c.osm_way_ids
    assert "Ohre" in c.river_names
    assert "Bila" in c.river_names
    assert "30.0" in c.stream_widths_m
    assert "8.0" in c.stream_widths_m
    assert c.score == 0.0


@rsps_lib.activate
def test_fetch_confluences_idempotent(monkeypatch):
    """Running fetch twice does not duplicate rows (upsert behaviour)."""
    monkeypatch.setattr("su_tu.osm_client._RETRY_WAIT", 0)
    rsps_lib.add(rsps_lib.POST, OVERPASS_URL, json=_overpass_response(), status=200)
    rsps_lib.add(rsps_lib.POST, OVERPASS_URL, json=_overpass_response(), status=200)

    engine = get_engine(DB_URL)
    init_db(engine)

    import su_tu.fetch_confluences as mod

    original_get_engine = mod.get_engine
    mod.get_engine = lambda url: engine
    try:
        fetch_confluences(bbox=BBOX, database_url=DB_URL)
        fetch_confluences(bbox=BBOX, database_url=DB_URL)
    finally:
        mod.get_engine = original_get_engine

    with Session(engine) as session:
        rows = session.query(Confluence).all()

    assert len(rows) == 1


@rsps_lib.activate
def test_fetch_confluences_empty_response(monkeypatch):
    """No rows are inserted when OSM returns no waterway elements."""
    monkeypatch.setattr("su_tu.osm_client._RETRY_WAIT", 0)
    rsps_lib.add(
        rsps_lib.POST, OVERPASS_URL, json={"version": 0.6, "elements": []}, status=200
    )
    count = fetch_confluences(bbox=BBOX, database_url=DB_URL)
    assert count == 0
