"""Unit tests for confluence extraction logic (no network, no DB)."""

from __future__ import annotations

import pytest

from su_tu.fetch_confluences import _extract_confluences, _parse_width


# ---------------------------------------------------------------------------
# _parse_width
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "tags,expected",
    [
        ({"width": "10"}, 10.0),
        ({"width": "10m"}, 10.0),
        ({"width": " 5.5 m"}, 5.5),
        ({"est_width": "20"}, 20.0),
        ({"width": "wide"}, None),  # non-numeric
        ({}, None),
    ],
)
def test_parse_width(tags, expected):
    assert _parse_width(tags) == expected


# ---------------------------------------------------------------------------
# _extract_confluences helpers
# ---------------------------------------------------------------------------


def _make_way(wid: int, node_ids: list[int], tags: dict | None = None) -> dict:
    return {"type": "way", "id": wid, "nodes": node_ids, "tags": tags or {}}


def _make_node(nid: int, lat: float, lon: float, tags: dict | None = None) -> dict:
    return {"type": "node", "id": nid, "lat": lat, "lon": lon, "tags": tags or {}}


def test_no_confluences_when_all_nodes_unique():
    """Nodes belonging to only one way are not confluences."""
    elements = [
        _make_way(1, [10, 11, 12]),
        _make_way(2, [13, 14, 15]),
        _make_node(10, 50.0, 14.0),
        _make_node(11, 50.1, 14.1),
        _make_node(12, 50.2, 14.2),
        _make_node(13, 51.0, 15.0),
        _make_node(14, 51.1, 15.1),
        _make_node(15, 51.2, 15.2),
    ]
    result = _extract_confluences(elements)
    assert result == []


def test_single_confluence_detected():
    """Node shared by two ways is identified as a confluence."""
    shared = 99
    elements = [
        _make_way(1, [10, shared], {"name": "Ohre", "width": "30"}),
        _make_way(2, [shared, 20], {"name": "Elbe", "width": "50"}),
        _make_node(10, 50.0, 13.0),
        _make_node(shared, 50.5, 13.5),
        _make_node(20, 51.0, 14.0),
    ]
    result = _extract_confluences(elements)
    assert len(result) == 1
    c = result[0]
    assert c["id"] == shared
    assert c["lat"] == 50.5
    assert c["lon"] == 13.5
    assert "1" in c["osm_way_ids"]
    assert "2" in c["osm_way_ids"]
    assert "Ohre" in c["river_names"]
    assert "Elbe" in c["river_names"]
    assert "30.0" in c["stream_widths_m"]
    assert "50.0" in c["stream_widths_m"]
    assert c["score"] == 0.0


def test_confluence_with_name_tag():
    """Name tag on the confluence node is preserved."""
    elements = [
        _make_way(1, [1, 5]),
        _make_way(2, [5, 2]),
        _make_node(1, 48.0, 12.0),
        _make_node(5, 48.5, 12.5, tags={"name": "Soutok"}),
        _make_node(2, 49.0, 13.0),
    ]
    result = _extract_confluences(elements)
    assert len(result) == 1
    assert result[0]["name"] == "Soutok"


def test_confluence_without_width_tags():
    """Missing width tags produce empty strings in stream_widths_m."""
    elements = [
        _make_way(1, [1, 5]),
        _make_way(2, [5, 2]),
        _make_node(1, 48.0, 12.0),
        _make_node(5, 48.5, 12.5),
        _make_node(2, 49.0, 13.0),
    ]
    result = _extract_confluences(elements)
    assert result[0]["stream_widths_m"] == ","


def test_three_way_confluence():
    """Node shared by three ways is still one confluence row."""
    elements = [
        _make_way(1, [1, 5]),
        _make_way(2, [5, 2]),
        _make_way(3, [5, 3]),
        _make_node(1, 48.0, 12.0),
        _make_node(5, 48.5, 12.5),
        _make_node(2, 49.0, 13.0),
        _make_node(3, 49.5, 13.5),
    ]
    result = _extract_confluences(elements)
    assert len(result) == 1
    assert len(result[0]["osm_way_ids"].split(",")) == 3


def test_missing_node_is_skipped():
    """A shared node ID with no corresponding node element is silently skipped."""
    elements = [
        _make_way(1, [1, 5]),
        _make_way(2, [5, 2]),
        # node 5 is NOT in elements
        _make_node(1, 48.0, 12.0),
        _make_node(2, 49.0, 13.0),
    ]
    result = _extract_confluences(elements)
    assert result == []
