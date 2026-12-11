"""Map stream source fixtures to pramen POI rows."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from etl.launch_volume import LaunchCandidate


def stream_source_name(tags: Mapping[str, str], fallback: str) -> str:
    """Prefer the Czech name, then the fixture name."""
    return (
        str(tags.get("name:cs") or "").strip()
        or str(fallback or "").strip()
        or str(tags.get("name") or "").strip()
    )


def stream_source_metadata(source: Mapping[str, Any]) -> dict[str, Any]:
    """Build the pramen metadata for an inferred stream source."""
    tags = source.get("tags") or {}
    if not isinstance(tags, Mapping):
        tags = {}
    metadata: dict[str, Any] = {
        "point_type": "stream_source",
        "spring_type": "stream_source",
        "requires_review": True,
        "waterway": str(source.get("waterway") or ""),
        "osm_relation_id": int(source["relation_id"]),
        "osm_node_id": int(source["node_id"]),
        "osm_way_id": int(source["way_id"]),
        "member_role": str(source.get("member_role") or ""),
        "name": stream_source_name(tags, str(source.get("name") or "")),
        "source_method": "relation_first_main_stream_way",
    }
    for key in ("name:cs", "wikidata", "dibavod:id", "wikipedia"):
        value = str(tags.get(key) or "").strip()
        if value:
            metadata[key] = value
    return metadata


def stream_source_to_row(
    item: Mapping[str, Any],
    *,
    source_version: str,
) -> LaunchCandidate | None:
    """Map one fixture candidate to a low-confidence pramen row."""
    try:
        relation_id = int(item["relation_id"])
        node_id = int(item["node_id"])
        way_id = int(item["way_id"])
        lon = float(item["lon"])
        lat = float(item["lat"])
    except (KeyError, TypeError, ValueError):
        return None
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return None
    tags = item.get("tags")
    if not isinstance(tags, Mapping):
        return None
    name = stream_source_name(tags, str(item.get("name") or ""))
    if not name:
        return None
    source = {**item, "relation_id": relation_id, "node_id": node_id, "way_id": way_id}
    return LaunchCandidate(
        category_slug="pramen",
        slug=f"pramen-stream-{relation_id}",
        name=name,
        lon=lon,
        lat=lat,
        source="osm",
        source_id=f"osm:relation:{relation_id}",
        source_version=source_version,
        confidence="low",
        metadata=stream_source_metadata(source),
    )


def rows_from_payload(
    payload: Mapping[str, Any],
    *,
    source_version: str,
) -> list[LaunchCandidate]:
    """Convert a stream source fixture payload into publishable rows."""
    rows: list[LaunchCandidate] = []
    for item in payload.get("candidates", []):
        row = stream_source_to_row(item, source_version=source_version)
        if row is not None:
            rows.append(row)
    return rows
