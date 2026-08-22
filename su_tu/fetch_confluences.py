"""Fetch river/stream confluence points from OSM and upsert them into the DB.

Strategy
--------
1.  Query Overpass for all OSM *nodes* that are shared by two or more
    waterway ways (type:river or type:stream).  Overpass cannot directly
    return "confluence nodes", so we pull the bounding-box waterway network
    and find shared nodes in Python.
2.  For each discovered confluence node we collect:
    - lat / lon
    - OSM name tag (if any)
    - IDs and names of the parent waterways
    - Approximate widths from ``width`` / ``est_width`` tags (metres)
3.  Results are upserted into the ``confluences`` table.

Usage
-----
Run as a script::

    python -m su_tu.fetch_confluences

Environment variables
---------------------
DATABASE_URL   – SQLAlchemy connection string (default: sqlite:///su_tu.db)
OSM_TOKEN      – OAuth 2 bearer token for authenticated Overpass requests
BBOX           – comma-separated min_lat,min_lon,max_lat,max_lon bounding box
                 (default covers Czech Republic)
"""

from __future__ import annotations

import logging
import os
from collections import defaultdict
from typing import Any

from sqlalchemy.dialects.sqlite import insert as sqlite_insert

try:
    from sqlalchemy.dialects.postgresql import insert as pg_insert

    _HAS_PG = True
except ImportError:  # pragma: no cover
    _HAS_PG = False

from su_tu.models import Confluence, get_engine, init_db
from su_tu.osm_client import OsmClient

logger = logging.getLogger(__name__)

# Defaults
_DEFAULT_BBOX = os.getenv("BBOX", "48.5,12.0,51.1,18.9")  # Czech Republic
_DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///su_tu.db")

# Overpass QL template – fetch all waterway nodes + their parent way context
_QUERY_TEMPLATE = """\
(
  way["waterway"~"^(river|stream)$"]({bbox});
);
out body;
>;
out skel qt;
"""


def _parse_width(tags: dict[str, str]) -> float | None:
    """Return width in metres from OSM tags, or *None* if not available."""
    for key in ("width", "est_width"):
        raw = tags.get(key, "").strip().rstrip("m").strip()
        if raw:
            try:
                return float(raw)
            except ValueError:
                pass
    return None


def fetch_confluences(
    bbox: str = _DEFAULT_BBOX,
    osm_token: str | None = None,
    database_url: str = _DATABASE_URL,
) -> int:
    """Fetch confluence points from OSM and persist them.

    Parameters
    ----------
    bbox:
        ``min_lat,min_lon,max_lat,max_lon``
    osm_token:
        Optional OSM OAuth 2 bearer token.
    database_url:
        SQLAlchemy connection string.

    Returns
    -------
    int
        Number of confluence records upserted.
    """
    client = OsmClient(osm_token=osm_token)
    query = _QUERY_TEMPLATE.format(bbox=bbox)

    logger.info("Querying Overpass for waterways in bbox=%s …", bbox)
    data = client.query(query)

    confluences = _extract_confluences(data["elements"])
    logger.info("Discovered %d confluence nodes.", len(confluences))

    engine = get_engine(database_url)
    init_db(engine)

    with engine.begin() as conn:
        _upsert_confluences(conn, confluences, engine.dialect.name)

    return len(confluences)


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _extract_confluences(
    elements: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Analyse OSM elements and return a list of confluence node dicts."""
    # Index nodes by id
    nodes: dict[int, dict[str, Any]] = {}
    for el in elements:
        if el["type"] == "node":
            nodes[el["id"]] = el

    # Index ways by id and collect per-node way membership
    ways: dict[int, dict[str, Any]] = {}
    node_to_ways: dict[int, list[int]] = defaultdict(list)

    for el in elements:
        if el["type"] != "way":
            continue
        wid = el["id"]
        ways[wid] = el
        for nid in el.get("nodes", []):
            node_to_ways[nid].append(wid)

    results: list[dict[str, Any]] = []

    for nid, way_ids in node_to_ways.items():
        # A confluence is a node shared by ≥2 waterway ways
        if len(way_ids) < 2:
            continue
        node = nodes.get(nid)
        if node is None:
            continue

        tags: dict[str, str] = node.get("tags", {})

        # Collect per-way metadata
        way_id_strs: list[str] = []
        way_names: list[str] = []
        widths: list[str] = []

        for wid in way_ids:
            way = ways.get(wid)
            if way is None:
                continue
            wtags: dict[str, str] = way.get("tags", {})
            way_id_strs.append(str(wid))
            way_names.append(wtags.get("name", ""))
            w = _parse_width(wtags)
            widths.append("" if w is None else str(w))

        results.append(
            {
                "id": nid,
                "name": tags.get("name"),
                "lat": node["lat"],
                "lon": node["lon"],
                "osm_way_ids": ",".join(way_id_strs),
                "river_names": ",".join(way_names),
                "stream_widths_m": ",".join(widths),
                "score": 0.0,
            }
        )

    return results


def _upsert_confluences(
    conn,
    confluences: list[dict[str, Any]],
    dialect: str,
) -> None:
    """Insert or update confluence rows."""
    if not confluences:
        return

    if dialect == "sqlite":
        # SQLite upsert – preserve manually set scores
        stmt = sqlite_insert(Confluence).values(confluences)
        stmt = stmt.on_conflict_do_update(
            index_elements=["id"],
            set_={
                "name": stmt.excluded.name,
                "lat": stmt.excluded.lat,
                "lon": stmt.excluded.lon,
                "osm_way_ids": stmt.excluded.osm_way_ids,
                "river_names": stmt.excluded.river_names,
                "stream_widths_m": stmt.excluded.stream_widths_m,
                # score is intentionally NOT overwritten so manual
                # adjustments survive re-runs.
            },
        )
        conn.execute(stmt)
    elif dialect == "postgresql" and _HAS_PG:
        # PostgreSQL upsert – same preserve-score logic
        stmt = pg_insert(Confluence).values(confluences)
        stmt = stmt.on_conflict_do_update(
            index_elements=["id"],
            set_={
                "name": stmt.excluded.name,
                "lat": stmt.excluded.lat,
                "lon": stmt.excluded.lon,
                "osm_way_ids": stmt.excluded.osm_way_ids,
                "river_names": stmt.excluded.river_names,
                "stream_widths_m": stmt.excluded.stream_widths_m,
            },
        )
        conn.execute(stmt)
    else:
        # Generic fallback (MySQL, …) – wrapped in the outer transaction
        ids = [c["id"] for c in confluences]
        conn.execute(
            Confluence.__table__.delete().where(Confluence.id.in_(ids))
        )
        conn.execute(Confluence.__table__.insert(), confluences)


if __name__ == "__main__":
    import sys

    logging.basicConfig(level=logging.INFO)
    bbox = sys.argv[1] if len(sys.argv) > 1 else _DEFAULT_BBOX
    token = os.getenv("OSM_TOKEN")
    count = fetch_confluences(bbox=bbox, osm_token=token)
    print(f"Upserted {count} confluence(s).")
