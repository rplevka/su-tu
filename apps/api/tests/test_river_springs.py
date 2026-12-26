"""River spring lookup for the confluence dialog."""

import json
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text

from app.modules.pois.service import _river_genitive_forms


def test_river_genitive_forms_cover_common_cases():
    assert "vltavy" in _river_genitive_forms("Vltava")
    assert "labe" in _river_genitive_forms("Labe")
    assert "rokytne" in _river_genitive_forms("Rokytná")
    assert "laborca" in _river_genitive_forms("Laborec")
    assert "kysuce" in _river_genitive_forms("Kysuca")
    assert "hrona" in _river_genitive_forms("Hron")


async def _category_id(db_session, slug: str) -> int:
    row = await db_session.execute(
        text("SELECT id FROM categories WHERE slug = :slug"), {"slug": slug}
    )
    return int(row.scalar_one())


async def _insert_poi(
    db_session,
    *,
    category_id: int,
    name: str,
    metadata: dict,
    confidence: str = "high",
    lon: float = 14.4,
    lat: float = 50.0,
) -> int:
    suffix = uuid.uuid4().hex[:10]
    row = await db_session.execute(
        text(
            """
            INSERT INTO pois
              (category_id, slug, name, geom, source, source_id, confidence, status, metadata)
            VALUES (
              :category_id, :slug, :name, ST_GeogFromText(:wkt), 'test', :source_id,
              :confidence, 'published', CAST(:metadata AS jsonb)
            )
            RETURNING id
            """
        ),
        {
            "category_id": category_id,
            "slug": f"test-river-springs-{suffix}",
            "name": name,
            "wkt": f"SRID=4326;POINT({lon} {lat})",
            "source_id": f"test:river-springs:{suffix}",
            "confidence": confidence,
            "metadata": json.dumps(metadata),
        },
    )
    await db_session.commit()
    return int(row.scalar_one())


async def _delete_pois(db_session, poi_ids: list[int]) -> None:
    if not poi_ids:
        return
    await db_session.execute(
        text("DELETE FROM pois WHERE id = ANY(:ids)"), {"ids": poi_ids}
    )
    await db_session.commit()


@pytest.mark.asyncio
async def test_river_springs_returns_best_db_spring_per_river(
    client: AsyncClient, db_session
):
    token = uuid.uuid4().hex[:6]
    river_a = f"Test{token}xa"
    river_b = f"Test{token}xe"
    genitive_a = river_a[:-1] + "y"
    confluence_id = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "soutok"),
        name=f"Soutok {river_a} a {river_b}",
        metadata={"country": "CZ", "river_a": river_a, "river_b": river_b},
    )
    spring_ids = [
        await _insert_poi(
            db_session,
            category_id=await _category_id(db_session, "pramen"),
            name=f"Pramen {genitive_a}",
            metadata={"country": "SK"},
            confidence="high",
            lon=18.0,
        ),
        await _insert_poi(
            db_session,
            category_id=await _category_id(db_session, "pramen"),
            name=f"Pramen {genitive_a}",
            metadata={"country": "CZ"},
            confidence="medium",
            lon=14.5,
        ),
        await _insert_poi(
            db_session,
            category_id=await _category_id(db_session, "pramen"),
            name=f"Pramen {river_b}",
            metadata={"country": "CZ"},
            confidence="high",
            lon=15.0,
        ),
    ]
    try:
        r = await client.get(f"/api/v1/pois/{confluence_id}/river-springs")
        assert r.status_code == 200, r.text
        items = r.json()["items"]
        assert [item["river"] for item in items] == [river_a, river_b]
        assert items[0]["spring"]["properties"]["id"] == spring_ids[1]
        assert items[0]["spring"]["properties"]["category_slug"] == "pramen"
        assert items[1]["spring"]["properties"]["id"] == spring_ids[2]
    finally:
        await _delete_pois(db_session, [confluence_id, *spring_ids])


@pytest.mark.asyncio
async def test_river_springs_empty_non_confluence_and_missing(
    client: AsyncClient, db_session
):
    token = uuid.uuid4().hex[:6]
    confluence_id = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "soutok"),
        name=f"Soutok Test{token} a None{token}",
        metadata={"river_a": f"Test{token}a", "river_b": f"None{token}e"},
    )
    spring_id = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "pramen"),
        name=f"Pramen Solo{token}",
        metadata={},
    )
    try:
        r = await client.get(f"/api/v1/pois/{confluence_id}/river-springs")
        assert r.status_code == 200, r.text
        assert r.json()["items"] == []

        r = await client.get(f"/api/v1/pois/{spring_id}/river-springs")
        assert r.status_code == 200, r.text
        assert r.json()["items"] == []

        r = await client.get("/api/v1/pois/99999999/river-springs")
        assert r.status_code == 404
        assert r.json()["code"] == "NOT_FOUND"
    finally:
        await _delete_pois(db_session, [confluence_id, spring_id])

@pytest.mark.asyncio
async def test_river_springs_matches_plain_named_stream_source(client: AsyncClient, db_session):
    token = uuid.uuid4().hex[:6]
    river = f"Source{token}"
    confluence_id = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "soutok"),
        name=f"Soutok {river} a None{token}",
        metadata={"country": "CZ", "river_a": river, "river_b": f"None{token}"},
    )
    spring_id = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "pramen"),
        name=river,
        metadata={"country": "CZ", "point_type": "stream_source"},
        confidence="medium",
    )
    try:
        r = await client.get(f"/api/v1/pois/{confluence_id}/river-springs")
        assert r.status_code == 200, r.text
        items = r.json()["items"]
        assert len(items) == 1
        assert items[0]["river"] == river
        assert items[0]["spring"]["properties"]["id"] == spring_id
    finally:
        await _delete_pois(db_session, [confluence_id, spring_id])
