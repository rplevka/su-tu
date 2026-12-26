"""River spring links from the confluence dialog."""

import json
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import text

from etl.backfill_poi_relations import _river_genitive_forms, _river_spring_names


def test_river_genitive_forms_cover_common_cases():
    assert "vltavy" in _river_genitive_forms("Vltava")
    assert "labe" in _river_genitive_forms("Labe")
    assert "rokytne" in _river_genitive_forms("Rokytná")
    assert "laborca" in _river_genitive_forms("Laborec")
    assert "kysuce" in _river_genitive_forms("Kysuca")
    assert "bystrice" in _river_genitive_forms("Bystrica")
    assert "hrona" in _river_genitive_forms("Hron")
    assert "teste1a0fce" not in _river_genitive_forms("Teste1a0fca")
    names = _river_spring_names("Drnůvka")
    assert "drnuvka" in names
    assert "pramen drnuvky" in names
    trkmanka_names = _river_spring_names("Trkmanka")
    assert "trkmanka" in trkmanka_names
    assert "studanka trkmanka" in trkmanka_names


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
    status: str = "published",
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
              :confidence, :status, CAST(:metadata AS jsonb)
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
            "status": status,
            "metadata": json.dumps(metadata),
        },
    )
    await db_session.commit()
    return int(row.scalar_one())


async def _insert_relation(
    db_session, *, from_poi_id: int, to_poi_id: int, river: str
) -> int:
    row = await db_session.execute(
        text(
            """
            INSERT INTO poi_relations (from_poi_id, to_poi_id, relation_type, metadata)
            VALUES (:from_id, :to_id, 'river_spring', CAST(:metadata AS jsonb))
            RETURNING id
            """
        ),
        {
            "from_id": from_poi_id,
            "to_id": to_poi_id,
            "metadata": json.dumps({"river": river}),
        },
    )
    await db_session.commit()
    return int(row.scalar_one())


async def _delete_pois(db_session, poi_ids: list[int]) -> None:
    if not poi_ids:
        return
    await db_session.execute(
        text(
            "DELETE FROM poi_relations "
            "WHERE from_poi_id = ANY(:ids) OR to_poi_id = ANY(:ids)"
        ),
        {"ids": poi_ids},
    )
    await db_session.execute(text("DELETE FROM pois WHERE id = ANY(:ids)"), {"ids": poi_ids})
    await db_session.commit()


@pytest.mark.asyncio
async def test_river_springs_reads_only_persisted_relations(
    client: AsyncClient, db_session
):
    token = uuid.uuid4().hex[:6]
    river_a = f"Test{token}xa"
    river_b = f"Test{token}xe"
    confluence_id = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "soutok"),
        name=f"Soutok {river_a} a {river_b}",
        metadata={"country": "CZ", "river_a": river_a, "river_b": river_b},
    )
    spring_a = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "pramen"),
        name=f"Pramen {river_a[:-1]}y",
        metadata={"country": "CZ"},
    )
    spring_b = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "pramen"),
        name=f"Pramen {river_b}",
        metadata={"country": "CZ"},
    )
    try:
        r = await client.get(f"/api/v1/pois/{confluence_id}/river-springs")
        assert r.status_code == 200, r.text
        assert r.json()["items"] == []

        await _insert_relation(
            db_session, from_poi_id=confluence_id, to_poi_id=spring_a, river=river_a
        )
        await _insert_relation(
            db_session, from_poi_id=confluence_id, to_poi_id=spring_b, river=river_b
        )

        r = await client.get(f"/api/v1/pois/{confluence_id}/river-springs")
        assert r.status_code == 200, r.text
        items = r.json()["items"]
        assert [item["river"] for item in items] == [river_a, river_b]
        assert [item["spring"]["properties"]["id"] for item in items] == [
            spring_a,
            spring_b,
        ]
        assert items[0]["spring"]["properties"]["category_slug"] == "pramen"
    finally:
        await _delete_pois(db_session, [confluence_id, spring_a, spring_b])


@pytest.mark.asyncio
async def test_river_springs_hides_hidden_target_and_handles_missing(
    client: AsyncClient, db_session
):
    token = uuid.uuid4().hex[:6]
    confluence_id = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "soutok"),
        name=f"Soutok Hidden{token}",
        metadata={"country": "CZ", "river_a": f"Hidden{token}"},
    )
    hidden_spring = await _insert_poi(
        db_session,
        category_id=await _category_id(db_session, "pramen"),
        name=f"Pramen Hidden{token}",
        metadata={"country": "CZ"},
        status="hidden",
    )
    await _insert_relation(
        db_session,
        from_poi_id=confluence_id,
        to_poi_id=hidden_spring,
        river=f"Hidden{token}",
    )
    try:
        r = await client.get(f"/api/v1/pois/{confluence_id}/river-springs")
        assert r.status_code == 200, r.text
        assert r.json()["items"] == []

        r = await client.get(f"/api/v1/pois/{hidden_spring}/river-springs")
        assert r.status_code == 200, r.text
        assert r.json()["items"] == []

        r = await client.get("/api/v1/pois/99999999/river-springs")
        assert r.status_code == 404
        assert r.json()["code"] == "NOT_FOUND"
    finally:
        await _delete_pois(db_session, [confluence_id, hidden_spring])
