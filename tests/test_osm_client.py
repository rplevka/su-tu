"""Unit tests for the OSM client (no network calls)."""

from __future__ import annotations

import pytest
import responses as rsps_lib

from su_tu.osm_client import OsmClient, OVERPASS_URL


@rsps_lib.activate
def test_query_success():
    """Client parses a valid JSON response from Overpass."""
    payload = {"version": 0.6, "elements": []}
    rsps_lib.add(
        rsps_lib.POST,
        OVERPASS_URL,
        json=payload,
        status=200,
    )
    client = OsmClient()
    result = client.query("node(1);out;")
    assert result == payload


@rsps_lib.activate
def test_query_sends_auth_header():
    """****** is forwarded in the Authorization header."""
    rsps_lib.add(rsps_lib.POST, OVERPASS_URL, json={"elements": []}, status=200)
    client = OsmClient(osm_token="MY_SECRET_TOKEN")
    client.query("node(1);out;")
    assert rsps_lib.calls[0].request.headers["Authorization"] == "******"


@rsps_lib.activate
def test_query_retries_on_429(monkeypatch):
    """Client retries on HTTP 429 and eventually succeeds."""
    monkeypatch.setattr("su_tu.osm_client._RETRY_WAIT", 0)
    rsps_lib.add(rsps_lib.POST, OVERPASS_URL, json={}, status=429)
    rsps_lib.add(rsps_lib.POST, OVERPASS_URL, json={"elements": []}, status=200)
    client = OsmClient()
    result = client.query("node(1);out;")
    assert result == {"elements": []}
    assert len(rsps_lib.calls) == 2


@rsps_lib.activate
def test_query_raises_after_max_retries(monkeypatch):
    """RuntimeError is raised when all retry attempts are exhausted."""
    monkeypatch.setattr("su_tu.osm_client._RETRY_WAIT", 0)
    monkeypatch.setattr("su_tu.osm_client._MAX_RETRIES", 2)
    rsps_lib.add(rsps_lib.POST, OVERPASS_URL, json={}, status=429)
    rsps_lib.add(rsps_lib.POST, OVERPASS_URL, json={}, status=429)
    client = OsmClient()
    with pytest.raises(RuntimeError, match="Overpass query failed"):
        client.query("node(1);out;")


@rsps_lib.activate
def test_query_raises_on_network_error(monkeypatch):
    """A network-level error results in a RuntimeError after retries."""
    monkeypatch.setattr("su_tu.osm_client._RETRY_WAIT", 0)
    monkeypatch.setattr("su_tu.osm_client._MAX_RETRIES", 1)
    import requests as req

    rsps_lib.add(
        rsps_lib.POST,
        OVERPASS_URL,
        body=req.ConnectionError("network"),
    )
    client = OsmClient()
    with pytest.raises(RuntimeError, match="Overpass query failed"):
        client.query("node(1);out;")
