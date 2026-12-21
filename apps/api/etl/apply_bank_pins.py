"""Apply reviewed bank pins to published POIs.

Mapped wedge-tip pins, estimated synthetic bank pins, and river-mouth pins
are updated. Rows are matched by ``source_id`` and limited to OSM POIs.
Primary keys, visits, names, and other metadata are preserved.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any


def select_wedge_rows(payload: Mapping[str, Any]) -> list[dict[str, Any]]:
    """Return reviewed bank pin rows: wedge tip, synthetic bank, or river mouth."""
    return [
        dict(row)
        for row in payload.get("candidates", [])
        if row.get("pin_rule") in ("wedge_tip", "synthetic_bank", "river_mouth")
    ]


def pin_metadata(row: Mapping[str, Any]) -> dict[str, Any]:
    """Metadata patch that records the pin rule and original coordinates."""
    return {
        "pin_rule": row["pin_rule"],
        "original_lon": row["original_lon"],
        "original_lat": row["original_lat"],
        "pin_moved_m": row["moved_m"],
    }


def _normalize_url(url: str) -> str:
    return url.replace("postgresql+asyncpg://", "postgresql://")


async def apply_rows(
    rows: Sequence[Mapping[str, Any]],
    *,
    database_url: str,
    dry_run: bool,
) -> dict[str, Any]:
    import asyncpg

    source_ids = [str(row["source_key"]) for row in rows]
    conn = await asyncpg.connect(_normalize_url(database_url))
    try:
        existing = await conn.fetch(
            "SELECT id, source_id FROM pois WHERE source = 'osm' AND source_id = ANY($1::text[])",
            source_ids,
        )
        matched_ids = {record["source_id"] for record in existing}
        missing = sorted(set(source_ids) - matched_ids)
        summary: dict[str, Any] = {
            "selected": len(source_ids),
            "matched": len(matched_ids),
            "missing": len(missing),
            "updated": 0,
            "missing_sample": missing[:20],
        }
        if dry_run or not matched_ids:
            return summary

        params = [
            (
                str(row["source_key"]),
                float(row["pin_lon"]),
                float(row["pin_lat"]),
                json.dumps(pin_metadata(row), ensure_ascii=False),
            )
            for row in rows
            if str(row["source_key"]) in matched_ids
        ]
        async with conn.transaction():
            updated = await conn.fetch(
                """
                UPDATE pois AS poi
                SET geom = ST_SetSRID(ST_MakePoint(pin.lon, pin.lat), 4326)::geography,
                    metadata = poi.metadata || pin.meta::jsonb,
                    updated_at = now()
                FROM (
                    SELECT unnest($1::text[]) AS source_id,
                           unnest($2::float8[]) AS lon,
                           unnest($3::float8[]) AS lat,
                           unnest($4::text[]) AS meta
                ) AS pin
                WHERE poi.source = 'osm' AND poi.source_id = pin.source_id
                RETURNING poi.id
                """,
                [param[0] for param in params],
                [param[1] for param in params],
                [param[2] for param in params],
                [param[3] for param in params],
            )
            if len(updated) != len(params):
                raise RuntimeError(
                    f"expected {len(params)} updates, got {len(updated)}; rolled back"
                )
            summary["updated"] = len(updated)
        return summary
    finally:
        await conn.close()


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Apply reviewed wedge bank pins to published POIs")
    parser.add_argument("--json", required=True, help="Bank pin dry-run JSON")
    parser.add_argument("--database-url", default=None, help="Override DATABASE_URL")
    parser.add_argument("--dry-run", action="store_true", help="Count matches only")
    args = parser.parse_args(argv)

    path = Path(args.json)
    if not path.is_file():
        print(f"JSON not found: {path}")
        return 2
    payload = json.loads(path.read_text(encoding="utf-8"))
    rows = select_wedge_rows(payload)

    url = args.database_url or os.getenv("DATABASE_URL", "")
    if not url:
        print("DATABASE_URL is not set")
        return 2

    summary = asyncio.run(apply_rows(rows, database_url=url, dry_run=args.dry_run))
    print(
        f"[bank-apply] selected={summary['selected']} "
        f"matched={summary['matched']} missing={summary['missing']} "
        f"updated={summary['updated']} dry_run={args.dry_run}"
    )
    for source_id in summary["missing_sample"]:
        print(f"[bank-apply] missing {source_id}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
