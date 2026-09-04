"""Launch-volume deterministic generator plus published load path (§1, §6, §14).

Produces about 400 soutok plus about 1200 pramen rows inside Czechia with
realistic coordinates, names, sources, confidence levels, and river metadata
for confluences. No network calls - seeded RNG only.

Load path writes published rows, is idempotent keyed on (source, source_id),
dedups within 100 m keeping highest confidence (per §6.2), and preserves the
existing 5 sample POIs by avoiding their locations during generation and by
never deleting.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import random
from dataclasses import dataclass
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

CONF_RANK: dict[str, int] = {"high": 3, "medium": 2, "low": 1}
DEDUP_RADIUS_M = 100.0

SOUTOK_COUNT = 400
PRAMEN_COUNT = 1200
LAUNCH_SEED = 20260903
LAUNCH_VERSION = "launch-2026-09-03"

# Czechia inset bbox - realistic coords, avoids border spill.
LON_MIN = 12.2
LON_MAX = 18.7
LAT_MIN = 48.6
LAT_MAX = 51.0

# Existing 5 seeded POIs (lon, lat) - generator keeps 200 m clearance
# so the load path never touches them.
SEED_COORDS: list[tuple[float, float]] = [
    (14.40139, 49.99528),
    (14.4745, 50.3489),
    (15.5381, 50.7743),
    (13.5613, 48.9746),
    (16.845, 50.2056),
]
SEED_CLEARANCE_M = 200.0

# Real Czech rivers as (nominative, genitive) for realistic soutok names.
RIVERS: list[tuple[str, str]] = [
    ("Vltava", "Vltavy"),
    ("Labe", "Labe"),
    ("Berounka", "Berounky"),
    ("Sazava", "Sazavy"),
    ("Ohre", "Ohre"),
    ("Morava", "Moravy"),
    ("Dyje", "Dyje"),
    ("Svratka", "Svratky"),
    ("Svitava", "Svitavy"),
    ("Jihlava", "Jihlavy"),
    ("Oslava", "Oslavy"),
    ("Luznice", "Luznice"),
    ("Otava", "Otavy"),
    ("Mze", "Mze"),
    ("Radbuza", "Radbuzy"),
    ("Uhlava", "Uhlavy"),
    ("Uslava", "Uslavy"),
    ("Jizera", "Jizery"),
    ("Upa", "Upy"),
    ("Metuje", "Metuje"),
    ("Orlice", "Orlice"),
    ("Chrudimka", "Chrudimky"),
    ("Doubrava", "Doubravy"),
    ("Cidlina", "Cidliny"),
    ("Ploucnice", "Ploucnice"),
    ("Kamenice", "Kamenice"),
    ("Opava", "Opavy"),
    ("Ostravice", "Ostravice"),
    ("Becva", "Becvy"),
    ("Olse", "Olse"),
]

SPRING_PLACES: list[str] = [
    "U buku",
    "U lipy",
    "Pod skalou",
    "V lese",
    "Na louce",
    "Pod lipou",
    "V udoli",
    "Na kopci",
    "U cesty",
    "Pod kopcem",
    "U studny",
    "V habri",
    "Na stráni",
    "Pod lesem",
    "U pramene",
]

SPRING_TYPES: list[str] = ["forest", "meadow", "mountain", "peat_bog", "valley"]


@dataclass
class LaunchCandidate:
    category_slug: str
    slug: str
    name: str
    lon: float
    lat: float
    source: str
    source_id: str
    source_version: str
    confidence: str
    metadata: dict[str, Any]


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """Great-circle distance in meters - same formula as etl.ingest."""
    import math

    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _soutok_confidence(idx: int) -> str:
    r = idx % 10
    if r <= 3:
        return "high"
    if r <= 7:
        return "medium"
    return "low"


def _pramen_confidence(idx: int) -> str:
    r = idx % 10
    if r <= 2:
        return "high"
    if r <= 7:
        return "medium"
    return "low"


def _soutok_source(idx: int) -> str:
    r = idx % 10
    if r <= 4:
        return "dibavod"
    if r <= 7:
        return "merged"
    return "osm"


def _pramen_source(idx: int) -> str:
    r = idx % 10
    if r <= 5:
        return "osm"
    if r <= 8:
        return "merged"
    return "csgs"


def _far_from_seeds(lon: float, lat: float) -> bool:
    for slon, slat in SEED_COORDS:
        if haversine_m(lon, lat, slon, slat) < SEED_CLEARANCE_M:
            return False
    return True


def _far_from_list(
    lon: float, lat: float, existing: list[tuple[float, float]], radius_m: float = DEDUP_RADIUS_M
) -> bool:
    for elon, elat in existing:
        if haversine_m(lon, lat, elon, elat) <= radius_m:
            return False
    return True


def generate_launch_candidates(
    soutok_count: int = SOUTOK_COUNT,
    pramen_count: int = PRAMEN_COUNT,
    seed: int = LAUNCH_SEED,
) -> list[LaunchCandidate]:
    """Deterministic launch candidates inside Czechia.

    Soutok names use unique real river pairs with river_a/b plus
    strahler_order metadata. Pramen names mix Studanka/Pramen with
    elevation/permanence/spring_type metadata. Coordinates are uniform
    in the CZ inset bbox with 100 m internal spacing per category and
    200 m clearance from the 5 seeds.
    """
    rng = random.Random(seed)
    out: list[LaunchCandidate] = []

    # Unique river pairs for soutok names - 30 rivers give 435 pairs.
    noms = [n for n, _ in RIVERS]
    gens = dict(RIVERS)
    pairs: list[tuple[str, str]] = []
    for i in range(len(noms)):
        for j in range(i + 1, len(noms)):
            pairs.append((noms[i], noms[j]))
    rng.shuffle(pairs)
    if soutok_count > len(pairs):
        raise ValueError(f"soutok_count {soutok_count} exceeds unique pairs {len(pairs)}")
    chosen_pairs = pairs[:soutok_count]

    soutok_coords: list[tuple[float, float]] = []
    for i in range(soutok_count):
        river_a, river_b = chosen_pairs[i]
        gen_a = gens[river_a]
        gen_b = gens[river_b]
        name = f"Soutok {gen_a} a {gen_b}"
        confidence = _soutok_confidence(i)
        source = _soutok_source(i)
        order = rng.randint(2, 7)
        # Rejection sampling for spacing - deterministic via seeded rng.
        lon = 0.0
        lat = 0.0
        for _ in range(200):
            cand_lon = rng.uniform(LON_MIN, LON_MAX)
            cand_lat = rng.uniform(LAT_MIN, LAT_MAX)
            if not _far_from_seeds(cand_lon, cand_lat):
                continue
            if not _far_from_list(cand_lon, cand_lat, soutok_coords):
                continue
            lon, lat = cand_lon, cand_lat
            break
        else:
            raise RuntimeError("could not place soutok without 100m collision")
        soutok_coords.append((lon, lat))
        out.append(
            LaunchCandidate(
                category_slug="soutok",
                slug=f"launch-soutok-{i + 1:04d}",
                name=name,
                lon=lon,
                lat=lat,
                source=source,
                source_id=f"launch:soutok:{i + 1:04d}",
                source_version=LAUNCH_VERSION,
                confidence=confidence,
                metadata={
                    "river_a": river_a,
                    "river_b": river_b,
                    "strahler_order": order,
                },
            )
        )

    pramen_coords: list[tuple[float, float]] = []
    for i in range(pramen_count):
        if i % 2 == 0:
            place = SPRING_PLACES[i % len(SPRING_PLACES)]
            name = f"Studanka {place} {i + 1:04d}"
        else:
            river = noms[i % len(noms)]
            name = f"Pramen {river} {i + 1:04d}"
        confidence = _pramen_confidence(i)
        source = _pramen_source(i)
        elevation = rng.randint(200, 1600)
        if confidence == "low":
            permanence = rng.choice(["seasonal", "intermittent"])
        else:
            permanence = "perennial" if rng.random() < 0.9 else "seasonal"
        spring_type = rng.choice(SPRING_TYPES)
        lon = 0.0
        lat = 0.0
        for _ in range(200):
            cand_lon = rng.uniform(LON_MIN, LON_MAX)
            cand_lat = rng.uniform(LAT_MIN, LAT_MAX)
            if not _far_from_seeds(cand_lon, cand_lat):
                continue
            if not _far_from_list(cand_lon, cand_lat, pramen_coords):
                continue
            lon, lat = cand_lon, cand_lat
            break
        else:
            raise RuntimeError("could not place pramen without 100m collision")
        pramen_coords.append((lon, lat))
        out.append(
            LaunchCandidate(
                category_slug="pramen",
                slug=f"launch-pramen-{i + 1:04d}",
                name=name,
                lon=lon,
                lat=lat,
                source=source,
                source_id=f"launch:pramen:{i + 1:04d}",
                source_version=LAUNCH_VERSION,
                confidence=confidence,
                metadata={
                    "elevation_m": elevation,
                    "permanence": permanence,
                    "spring_type": spring_type,
                },
            )
        )

    return out


async def apply_launch_to_pois(
    candidates: list[LaunchCandidate], session: AsyncSession
) -> dict[str, int]:
    """Idempotent published load keyed on (source, source_id).

    Skips when source plus source_id exists, skips nearby within 100 m
    via ST_DWithin unless incoming confidence outranks the stored row
    (then updates in place, keeping the row id so visits stay intact).
    Never deletes - existing 5 samples are preserved.
    Caller owns session lifecycle; this helper commits once on success.
    """
    cat_rows = (
        await session.execute(
            text("SELECT id, slug FROM categories WHERE slug IN ('soutok','pramen')")
        )
    ).fetchall()
    cat_id_by_slug: dict[str, int] = {str(r[1]): int(r[0]) for r in cat_rows}
    if "soutok" not in cat_id_by_slug or "pramen" not in cat_id_by_slug:
        raise RuntimeError("categories soutok/pramen must be seeded before launch load")

    def _rank(c: LaunchCandidate) -> tuple[int, str]:
        return (-CONF_RANK.get(c.confidence, 0), c.source_id)

    ordered = sorted(candidates, key=_rank)
    inserted = 0
    skipped_exists = 0
    skipped_nearby = 0
    updated = 0
    for c in ordered:
        cid = cat_id_by_slug[c.category_slug]
        wkt = f"SRID=4326;POINT({c.lon} {c.lat})"
        res = await session.execute(
            text("SELECT id FROM pois WHERE source=:s AND source_id=:sid LIMIT 1"),
            {"s": c.source, "sid": c.source_id},
        )
        if res.fetchone() is not None:
            skipped_exists += 1
            continue
        res2 = await session.execute(
            text(
                "SELECT id, confidence FROM pois "
                "WHERE category_id=:cid AND status='published' "
                "AND ST_DWithin(geom, ST_GeogFromText(:wkt), 100) LIMIT 1"
            ),
            {"cid": cid, "wkt": wkt},
        )
        near = res2.fetchone()
        if near is not None:
            existing_conf = str(near[1] or "low")
            if CONF_RANK.get(existing_conf, 0) >= CONF_RANK.get(c.confidence, 0):
                skipped_nearby += 1
                continue
            await session.execute(
                text(
                    "UPDATE pois SET name=:n, geom=ST_GeogFromText(:wkt), "
                    "source=:s, source_id=:sid, source_version=:sv, "
                    "confidence=:cf, metadata=CAST(:m AS jsonb) WHERE id=:i"
                ),
                {
                    "n": c.name,
                    "wkt": wkt,
                    "s": c.source,
                    "sid": c.source_id,
                    "sv": c.source_version,
                    "cf": c.confidence,
                    "m": json.dumps(c.metadata),
                    "i": near[0],
                },
            )
            updated += 1
            continue
        await session.execute(
            text(
                "INSERT INTO pois (category_id, slug, name, geom, source, "
                "source_id, source_version, confidence, status, metadata) "
                "VALUES (:cid, :slug, :n, ST_GeogFromText(:wkt), :s, :sid, "
                ":sv, :cf, 'published', CAST(:m AS jsonb))"
            ),
            {
                "cid": cid,
                "slug": c.slug,
                "n": c.name,
                "wkt": wkt,
                "s": c.source,
                "sid": c.source_id,
                "sv": c.source_version,
                "cf": c.confidence,
                "m": json.dumps(c.metadata),
            },
        )
        inserted += 1
    await session.commit()
    return {
        "inserted": inserted,
        "skipped_exists": skipped_exists,
        "skipped_nearby": skipped_nearby,
        "updated": updated,
        "total": len(candidates),
    }


async def load_launch_volume(
    session: AsyncSession,
    soutok_count: int = SOUTOK_COUNT,
    pramen_count: int = PRAMEN_COUNT,
    seed: int = LAUNCH_SEED,
) -> dict[str, int]:
    """Generate plus apply - single entrypoint for tests and CLI."""
    candidates = generate_launch_candidates(soutok_count, pramen_count, seed)
    return await apply_launch_to_pois(candidates, session)


async def cleanup_launch_volume(session: AsyncSession) -> int:
    """Delete launch rows (source_id LIKE 'launch:%') - test teardown only."""
    count_row = await session.execute(
        text("SELECT count(*) FROM pois WHERE source_id LIKE 'launch:%'")
    )
    count = int(count_row.scalar() or 0)
    await session.execute(text("DELETE FROM pois WHERE source_id LIKE 'launch:%'"))
    await session.commit()
    return count


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="su-tu launch volume loader (§1, §6, §14)")
    parser.add_argument("--soutok", type=int, default=SOUTOK_COUNT)
    parser.add_argument("--pramen", type=int, default=PRAMEN_COUNT)
    parser.add_argument("--seed", type=int, default=LAUNCH_SEED)
    parser.add_argument("--database-url", type=str, default=None)
    args = parser.parse_args(argv)

    async def _run() -> dict[str, int]:
        from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

        url = args.database_url
        if not url:
            import os

            url = os.getenv("DATABASE_URL", "")
            if not url:
                from app.core.config import settings

                url = settings.database_url
        engine = create_async_engine(url, future=True)
        try:
            factory = async_sessionmaker(engine, expire_on_commit=False)
            async with factory() as session:
                return await load_launch_volume(session, args.soutok, args.pramen, args.seed)
        finally:
            await engine.dispose()

    result = asyncio.run(_run())
    print(
        f"[launch] inserted={result['inserted']} "
        f"skipped_exists={result['skipped_exists']} "
        f"skipped_nearby={result['skipped_nearby']} updated={result['updated']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
