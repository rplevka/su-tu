"""Tests for applying reviewed bank pins to published POIs."""

from __future__ import annotations

from etl.apply_bank_pins import pin_metadata, select_wedge_rows


def test_select_wedge_rows_keeps_only_wedge_tip() -> None:
    payload = {
        "candidates": [
            {
                "source_key": "osm:node:1",
                "pin_rule": "wedge_tip",
                "original_lon": 14.0,
                "original_lat": 50.0,
                "pin_lon": 14.001,
                "pin_lat": 50.001,
                "moved_m": 12.5,
            },
            {
                "source_key": "osm:node:2",
                "pin_rule": "crossing",
                "original_lon": 15.0,
                "original_lat": 49.0,
                "pin_lon": 15.0,
                "pin_lat": 49.0,
                "moved_m": 0.0,
            },
            {
                "source_key": "osm:node:3",
                "pin_rule": "synthetic_bank",
                "original_lon": 16.0,
                "original_lat": 48.0,
                "pin_lon": 16.001,
                "pin_lat": 48.001,
                "moved_m": 8.0,
            },
            {
                "source_key": "osm:node:4",
                "pin_rule": "river_mouth",
                "original_lon": 17.0,
                "original_lat": 48.0,
                "pin_lon": 17.01,
                "pin_lat": 48.005,
                "moved_m": 956.0,
            },
        ]
    }

    rows = select_wedge_rows(payload)

    assert [row["source_key"] for row in rows] == ["osm:node:1", "osm:node:3", "osm:node:4"]


def test_pin_metadata_records_rule_and_original_coordinates() -> None:
    row = {
        "source_key": "osm:node:1",
        "pin_rule": "synthetic_bank",
        "original_lon": 14.0,
        "original_lat": 50.0,
        "pin_lon": 14.001,
        "pin_lat": 50.001,
        "moved_m": 12.5,
    }

    assert pin_metadata(row) == {
        "pin_rule": "synthetic_bank",
        "original_lon": 14.0,
        "original_lat": 50.0,
        "pin_moved_m": 12.5,
    }
