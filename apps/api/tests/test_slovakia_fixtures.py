"""Invariant tests for committed Slovak fixtures."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from shapely.geometry import Point

from etl.country_boundaries import load_boundary

FIXTURES = Path(__file__).resolve().parents[1] / "etl/fixtures"


def _load(name: str) -> dict:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def test_slovak_fixture_counts_and_samples() -> None:
    confluences = _load("osm_confluences_sk.json")
    springs = _load("osm_springs_sk.json")
    streams = _load("osm_stream_sources_sk.json")

    assert confluences["count"] == 5053
    assert springs["count"] == 12470
    assert springs["named"] == 2493
    assert streams["relations"] == 4718
    assert streams["sources"] == 4616

    confluence = {c["node_id"]: c for c in confluences["candidates"]}[25498790]
    assert confluence["names"] == ["Bahanský potok", "Kysuca"]
    assert confluence["lon"] == pytest.approx(18.7154228)
    assert confluence["lat"] == pytest.approx(49.4309679)

    spring = {c["node_id"]: c for c in springs["candidates"]}[66549984]
    assert spring["name"] == "prameň Ipľa"

    stream = {c["relation_id"]: c for c in streams["candidates"]}[3509398]
    assert stream["name"] == "Váh"
    assert stream["node_id"] == 1538718802
    assert stream["lon"] == pytest.approx(18.0048921)
    assert stream["lat"] == pytest.approx(47.9270194)


def test_slovak_fixtures_use_slovak_source_label() -> None:
    for name in (
        "osm_confluences_sk.json",
        "osm_springs_sk.json",
        "osm_stream_sources_sk.json",
    ):
        assert _load(name)["source"] == "geofabrik-slovakia-osm-pbf"


def test_all_slovak_stream_sources_are_inside_slovakia() -> None:
    boundary = load_boundary(FIXTURES / "slovakia_boundary.geojson")
    streams = _load("osm_stream_sources_sk.json")

    outside = [
        candidate["relation_id"]
        for candidate in streams["candidates"]
        if not boundary.covers(Point(candidate["lon"], candidate["lat"]))
    ]
    assert outside == []
