"""Filter OSM springs and map them to published POI rows.

The PBF fixture keeps every spring node. This module applies the import gate,
builds metadata from OSM tags, and hands ``LaunchCandidate`` rows to the
existing idempotent published-POI loader.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from etl.launch_volume import LaunchCandidate

_SEASONAL_VALUES = {"yes", "spring", "summer", "autumn", "winter"}
_PRIVATE_ACCESS_VALUES = {"private", "no"}
_SPRING_TYPES = {"spring_box": "spring_box", "water_well": "well"}


def spring_name(tags: Mapping[str, str]) -> str:
    """Return the primary name, falling back to the Czech name."""
    return str(tags.get("name") or "").strip() or str(tags.get("name:cs") or "").strip()


def is_importable_spring(tags: Mapping[str, str]) -> bool:
    """Apply the named, public, non-seasonal import gate."""
    if tags.get("natural") != "spring" and tags.get("man_made") != "spring":
        return False
    if not spring_name(tags):
        return False
    if str(tags.get("seasonal") or "").strip().lower() in _SEASONAL_VALUES:
        return False
    if str(tags.get("intermittent") or "").strip().lower() == "yes":
        return False
    if str(tags.get("permanence") or "").strip().lower() in {"seasonal", "intermittent"}:
        return False
    if str(tags.get("access") or "").strip().lower() in _PRIVATE_ACCESS_VALUES:
        return False
    if str(tags.get("disused") or "").strip().lower() == "yes":
        return False
    if str(tags.get("abandoned") or "").strip().lower() == "yes":
        return False
    return True


def _parse_elevation(raw: Any) -> int | None:
    if raw is None:
        return None
    try:
        value = int(float(str(raw).strip()))
    except (TypeError, ValueError):
        return None
    if 0 <= value <= 9000:
        return value
    return None


def spring_metadata(tags: Mapping[str, str], node_id: int) -> dict[str, Any]:
    """Map selected OSM tags to POI metadata."""
    man_made = str(tags.get("man_made") or "").strip()
    metadata: dict[str, Any] = {
        "permanence": "perennial",
        "spring_type": _SPRING_TYPES.get(man_made, "spring"),
        "osm_node_id": node_id,
    }
    for key in (
        "drinking_water",
        "access",
        "water_characteristic",
        "wikidata",
        "wikipedia",
        "website",
    ):
        value = str(tags.get(key) or "").strip()
        if value:
            metadata[key] = value
    elevation = _parse_elevation(tags.get("ele"))
    if elevation is not None:
        metadata["elevation_m"] = elevation
    return metadata


def spring_to_row(
    item: Mapping[str, Any],
    *,
    source_version: str,
) -> LaunchCandidate | None:
    """Map one fixture candidate to a publishable POI row."""
    try:
        node_id = int(item["node_id"])
        lon = float(item["lon"])
        lat = float(item["lat"])
    except (KeyError, TypeError, ValueError):
        return None
    if not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return None
    tags = item.get("tags")
    if not isinstance(tags, Mapping):
        return None
    if not is_importable_spring(tags):
        return None
    name = spring_name(tags)
    return LaunchCandidate(
        category_slug="pramen",
        slug=f"pramen-osm-{node_id}",
        name=name,
        lon=lon,
        lat=lat,
        source="osm",
        source_id=f"osm:node:{node_id}",
        source_version=source_version,
        confidence="medium",
        metadata=spring_metadata(tags, node_id),
    )


def rows_from_payload(
    payload: Mapping[str, Any],
    *,
    source_version: str,
) -> list[LaunchCandidate]:
    """Convert a spring fixture payload into publishable rows."""
    rows: list[LaunchCandidate] = []
    for item in payload.get("candidates", []):
        row = spring_to_row(item, source_version=source_version)
        if row is not None:
            rows.append(row)
    return rows
