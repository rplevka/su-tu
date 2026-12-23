"""Admin router - staging review and publish (§6.4, §13.1, §14, §5.2, §5.4, §16)."""

import logging
from typing import Any

from fastapi import APIRouter, Body, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import problem_response
from app.core.logging import get_request_id_from_request
from app.core.redis import redis_client
from app.modules.auth.dependencies import require_admin
from app.modules.auth.models import User
from app.modules.ingestion import service as admin_service
from app.modules.ingestion.schemas import (
    CategoryAdminPatchRequest,
    IngestRunRequest,
    PoiAdminPatchRequest,
    StagingPatchRequest,
)

router = APIRouter()
logger = logging.getLogger(__name__)


async def _invalidate_poi_cache() -> None:
    """Clear pois:list and pois:near memory plus Redis cache after publish/move/hide."""
    try:
        from app.modules.pois.router import _memory_cache_clear

        _memory_cache_clear()
    except Exception:
        pass
    try:
        for pattern in ("pois:list:*", "pois:near:*", "categories:list"):
            try:
                cursor = 0
                while True:
                    cursor, keys = await redis_client.scan(cursor=cursor, match=pattern, count=100)
                    if keys:
                        await redis_client.delete(*keys)
                    if cursor == 0:
                        break
            except Exception:
                continue
    except Exception:
        pass


def _validate_lon_lat(lon: float | None, lat: float | None) -> str | None:
    """Return error detail if lon/lat out of range, else None."""
    if lon is not None and not (-180 <= lon <= 180):
        return "lon must be in [-180, 180]"
    if lat is not None and not (-90 <= lat <= 90):
        return "lat must be in [-90, 90]"
    return None


# ---------------------------------------------------------------------------
# GET /admin/staging - list staging_pois by status (§6.4, §13.1)
# ---------------------------------------------------------------------------
@router.get("/staging")
async def list_staging(
    status: str = Query("pending", description="pending, approved or rejected"),
    name: str | None = Query(
        None,
        max_length=200,
        description="optional case- and diacritic-insensitive name contains filter",
    ),
    limit: int = Query(20, ge=1, le=100, description="limit <=100"),
    offset: int = Query(0, ge=0, description="offset"),
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008, ARG001
) -> Any:
    if status not in ("pending", "approved", "rejected"):
        return problem_response(
            422,
            "Validation Error",
            "status must be one of pending, approved, rejected",
            "VALIDATION_ERROR",
        )
    try:
        rows, total = await admin_service.list_staging(
            session, status=status, limit=limit, offset=offset, name=name
        )
    except ValueError as e:
        return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")
    items = [admin_service.staging_to_dict(r) for r in rows]
    return JSONResponse(content={"items": items, "total": total, "limit": limit, "offset": offset})


# ---------------------------------------------------------------------------
# GET /admin/staging/candidates - compact pending candidates for admin map layer
# ---------------------------------------------------------------------------
@router.get("/staging/candidates")
async def list_staging_candidates(
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008, ARG001
) -> Any:
    rows = await admin_service.list_staging_candidates(session, status="pending")
    items = [admin_service.staging_candidate_to_dict(r) for r in rows]
    return JSONResponse(content={"items": items, "total": len(items)})


# ---------------------------------------------------------------------------
# GET /admin/ingest/status - staging counts plus last run (§6.4, §13.1, §14, §16)
# ---------------------------------------------------------------------------
@router.get("/ingest/status")
async def ingest_status(
    status: str | None = Query(None, description="pending, approved or rejected to filter counts"),
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008, ARG001
) -> Any:
    """Companion to POST /admin/ingest/run with no DB writes.

    Returns {pending, approved, rejected, total, by_confidence, by_source,
    last_run}. Counts come from single GROUP BY queries on staging_pois.
    Optional ?status filters all counts to that status. last_run stays
    global: {at, mode, inserted} or null when staging is empty.
    """
    if status is not None and status not in ("pending", "approved", "rejected"):
        return problem_response(
            422,
            "Validation Error",
            "status must be one of pending, approved, rejected",
            "VALIDATION_ERROR",
        )
    try:
        result = await admin_service.get_ingest_status(session, status_filter=status)
    except ValueError as e:
        return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")
    return JSONResponse(content=result)


# ---------------------------------------------------------------------------
# POST /admin/ingest/run - run ETL pipeline into staging (§6.4, §13.1, §14, §16)
# ---------------------------------------------------------------------------
@router.post("/ingest/run")
async def run_ingest(
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008
    payload: IngestRunRequest | None = Body(default=None),  # noqa: B008
) -> Any:
    """Run the same pipeline as the etl.ingest CLI without duplicating scoring.

    Optional body {limit, source, fixture, dry_run} defaults to the sample
    fixture with apply mode. Dry-run builds the diff with no DB write.
    Apply writes to staging_pois with status pending plus source_id and
    source_version, idempotent via source_id plus ST_DWithin 100.
    """
    effective = payload if payload is not None else IngestRunRequest()
    request_id = get_request_id_from_request(request)
    try:
        result = await admin_service.run_ingest_pipeline(
            session,
            limit=effective.limit,
            source=effective.source,
            fixture=effective.fixture,
            dry_run=effective.dry_run,
        )
    except ValueError as e:
        return problem_response(422, "Validation Error", str(e), "VALIDATION_ERROR")
    except Exception as e:
        try:
            logger.exception(
                "ingest run failed",
                extra={
                    "request_id": request_id,
                    "method": request.method,
                    "path": request.url.path,
                    "status": 500,
                },
            )
        except Exception:
            logger.exception("ingest run failed")
        try:
            from app.core.alerts import send_telegram

            suffix = f" request_id={request_id}" if request_id else ""
            await send_telegram(f"su-tu ingest run failed: {type(e).__name__}: {e}{suffix}"[:4000])
        except Exception:
            pass
        return problem_response(500, "Internal Server Error", "Ingest run failed", "SERVER_ERROR")
    admin_service.log_admin_action(
        admin.id,
        "ingest.run",
        f"ingest:{result['source']}:{result['fixture']}",
        {
            "mode": result["mode"],
            "stats": result["stats"],
            "confidence": result["confidence"],
            "inserted": result["inserted"],
            "skipped_exists": result["skipped_exists"],
            "skipped_nearby": result["skipped_nearby"],
            "updated": result["updated"],
            "limit": effective.limit,
        },
        request_id,
    )
    return JSONResponse(
        content={
            "mode": result["mode"],
            "stats": result["stats"],
            "confidence": result["confidence"],
            "inserted": result["inserted"],
            "skipped_exists": result["skipped_exists"],
            "skipped_nearby": result["skipped_nearby"],
            "updated": result["updated"],
        }
    )


# ---------------------------------------------------------------------------
# PATCH /admin/staging/{id} - approve, reject, move (§6.4, §13.1, §14)
# ---------------------------------------------------------------------------
@router.patch("/staging/{staging_id}")
async def patch_staging(
    staging_id: int,
    payload: StagingPatchRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008
) -> Any:
    request_id = get_request_id_from_request(request)
    row = await admin_service.get_staging_by_id(session, staging_id)
    if row is None:
        return problem_response(404, "Not Found", f"Staging {staging_id} not found", "NOT_FOUND")

    # Extra range check for defense in depth (§8.5)
    range_err = _validate_lon_lat(payload.lon, payload.lat)
    if range_err:
        return problem_response(422, "Validation Error", range_err, "VALIDATION_ERROR")

    if payload.action == "reject":
        if row.status != "pending":
            return problem_response(
                409, "Conflict", f"Staging {staging_id} already {row.status}", "CONFLICT"
            )
        before = {"status": row.status}
        row.status = "rejected"
        if payload.reason is not None:
            row.reason = payload.reason
        await session.commit()
        await session.refresh(row)
        after = {"status": row.status, "reason": row.reason}
        admin_service.log_admin_action(
            admin.id,
            "staging.reject",
            f"staging:{staging_id}",
            {"before": before, "after": after},
            request_id,
        )
        return JSONResponse(content={"staging": admin_service.staging_to_dict(row)})

    if payload.action == "move":
        if payload.lon is None or payload.lat is None:
            return problem_response(
                422, "Validation Error", "move requires both lon and lat", "VALIDATION_ERROR"
            )
        if row.status != "pending":
            return problem_response(
                409, "Conflict", f"Staging {staging_id} already {row.status}", "CONFLICT"
            )
        from geoalchemy2.shape import to_shape

        old_shape = to_shape(row.geom)
        move_before: dict[str, Any] = {
            "lon": old_shape.x,
            "lat": old_shape.y,
            "metadata": row.metadata_,
        }
        admin_id = admin.id
        wkt = f"SRID=4326;POINT({payload.lon} {payload.lat})"
        await session.execute(
            text("UPDATE staging_pois SET geom = ST_GeogFromText(:wkt) WHERE id = :sid"),
            {"wkt": wkt, "sid": staging_id},
        )
        # Raw SQL bypasses ORM identity map, detach stale then re-fetch fresh
        await session.commit()
        session.expunge(row)
        updated = await admin_service.get_staging_by_id(session, staging_id)
        assert updated is not None
        if payload.metadata is not None:
            updated.metadata_ = payload.metadata
            await session.commit()
            await session.refresh(updated)
        if payload.reason is not None:
            updated.reason = payload.reason
            await session.commit()
            await session.refresh(updated)
        from geoalchemy2.shape import to_shape as _to_shape

        new_shape = _to_shape(updated.geom)
        move_after: dict[str, Any] = {
            "lon": new_shape.x,
            "lat": new_shape.y,
            "metadata": updated.metadata_,
        }
        admin_service.log_admin_action(
            admin_id,
            "staging.move",
            f"staging:{staging_id}",
            {"before": move_before, "after": move_after},
            request_id,
        )
        return JSONResponse(content={"staging": admin_service.staging_to_dict(updated)})

    # approve - insert into pois with ST_GeogFromText, status published (§14)
    if row.status != "pending":
        return problem_response(
            409, "Conflict", f"Staging {staging_id} already {row.status}", "CONFLICT"
        )
    cat = await admin_service.get_category_by_slug(session, row.category_slug)
    if cat is None:
        return problem_response(
            422,
            "Validation Error",
            f"Unknown category_slug '{row.category_slug}'",
            "VALIDATION_ERROR",
        )
    # Determine target lon/lat: payload override or staging geom
    if (payload.lon is None) != (payload.lat is None):
        return problem_response(
            422,
            "Validation Error",
            "approve with location requires both lon and lat",
            "VALIDATION_ERROR",
        )
    if payload.lon is not None and payload.lat is not None:
        target_lon = payload.lon
        target_lat = payload.lat
    else:
        from geoalchemy2.shape import to_shape

        shape = to_shape(row.geom)
        target_lon = shape.x
        target_lat = shape.y
    range_err = _validate_lon_lat(target_lon, target_lat)
    if range_err:
        return problem_response(422, "Validation Error", range_err, "VALIDATION_ERROR")
    target_metadata = payload.metadata if payload.metadata is not None else row.metadata_
    if not isinstance(target_metadata, dict):
        return problem_response(
            422, "Validation Error", "metadata must be an object", "VALIDATION_ERROR"
        )
    wkt = f"SRID=4326;POINT({target_lon} {target_lat})"
    result = await session.execute(
        text(
            """
            INSERT INTO pois
              (category_id, name, geom, source, source_id, source_version,
               confidence, status, metadata)
            VALUES
              (:cid, :name, ST_GeogFromText(:wkt), :source,
               :source_id, :source_version, :confidence, 'published', CAST(:meta AS jsonb))
            RETURNING id
            """
        ),
        {
            "cid": cat.id,
            "name": row.name,
            "wkt": wkt,
            "source": row.source,
            "source_id": row.source_id,
            "source_version": row.source_version,
            "confidence": row.confidence,
            "meta": __import__("json").dumps(target_metadata),
        },
    )
    new_id_row = result.fetchone()
    if new_id_row is None:
        await session.rollback()
        return problem_response(
            500, "Internal Server Error", "Approve insert failed", "SERVER_ERROR"
        )
    new_poi_id = int(new_id_row[0])
    row.status = "approved"
    if payload.reason is not None:
        row.reason = payload.reason
    await session.commit()
    await session.refresh(row)
    await _invalidate_poi_cache()
    admin_service.log_admin_action(
        admin.id,
        "staging.approve",
        f"staging:{staging_id}",
        {
            "staging_id": staging_id,
            "poi_id": new_poi_id,
            "category_slug": row.category_slug,
            "lon": target_lon,
            "lat": target_lat,
        },
        request_id,
    )
    poi = await admin_service.get_poi_by_id(session, new_poi_id)
    assert poi is not None
    cat_slug = await admin_service.get_category_slug_by_id(session, poi.category_id)
    return JSONResponse(
        content={
            "staging": admin_service.staging_to_dict(row),
            "poi": admin_service.poi_to_dict(poi, cat_slug),
        },
        status_code=201,
    )


# ---------------------------------------------------------------------------
# PATCH /admin/pois/{id} - move pin, hide, edit metadata (§13.1, §5.4)
# ---------------------------------------------------------------------------
@router.patch("/pois/{poi_id}")
async def patch_poi(
    poi_id: int,
    payload: PoiAdminPatchRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008
) -> Any:
    request_id = get_request_id_from_request(request)
    poi = await admin_service.get_poi_by_id(session, poi_id)
    if poi is None:
        return problem_response(404, "Not Found", f"POI {poi_id} not found", "NOT_FOUND")

    range_err = _validate_lon_lat(payload.lon, payload.lat)
    if range_err:
        return problem_response(422, "Validation Error", range_err, "VALIDATION_ERROR")
    if (payload.lon is None) != (payload.lat is None):
        return problem_response(
            422, "Validation Error", "move requires both lon and lat", "VALIDATION_ERROR"
        )
    if payload.status is not None and payload.status not in ("published", "hidden"):
        return problem_response(
            422, "Validation Error", "status must be one of published, hidden", "VALIDATION_ERROR"
        )
    if payload.name is not None and not payload.name.strip():
        return problem_response(
            422, "Validation Error", "name must not be empty", "VALIDATION_ERROR"
        )

    from geoalchemy2.shape import to_shape

    old_shape = to_shape(poi.geom)
    before: dict[str, Any] = {
        "lon": old_shape.x,
        "lat": old_shape.y,
        "status": poi.status,
        "name": poi.name,
        "metadata": poi.metadata_,
    }
    admin_id = admin.id

    changed = False
    if payload.lon is not None and payload.lat is not None:
        wkt = f"SRID=4326;POINT({payload.lon} {payload.lat})"
        await session.execute(
            text("UPDATE pois SET geom = ST_GeogFromText(:wkt) WHERE id = :pid"),
            {"wkt": wkt, "pid": poi_id},
        )
        changed = True
    # Re-fetch after geom update to keep ORM state fresh, then apply other fields
    # Raw SQL bypasses identity map, detach stale then re-fetch fresh
    if changed:
        await session.commit()
        session.expunge(poi)
        poi = await admin_service.get_poi_by_id(session, poi_id)
        assert poi is not None
        changed = False
    if payload.status is not None:
        poi.status = payload.status
        changed = True
    if payload.metadata is not None:
        poi.metadata_ = payload.metadata
        changed = True
    if payload.name is not None:
        poi.name = payload.name.strip()
        changed = True
    if changed or (payload.lon is not None and payload.lat is not None):
        await session.commit()
        await session.refresh(poi)

    await _invalidate_poi_cache()
    new_shape = to_shape(poi.geom)
    after: dict[str, Any] = {
        "lon": new_shape.x,
        "lat": new_shape.y,
        "status": poi.status,
        "name": poi.name,
        "metadata": poi.metadata_,
    }
    admin_service.log_admin_action(
        admin_id, "pois.patch", f"poi:{poi_id}", {"before": before, "after": after}, request_id
    )
    cat_slug = await admin_service.get_category_slug_by_id(session, poi.category_id)
    return JSONResponse(content={"poi": admin_service.poi_to_dict(poi, cat_slug)})


# ---------------------------------------------------------------------------
# PATCH /admin/categories/{slug} - edit config without migration (§5.2)
# ---------------------------------------------------------------------------
@router.patch("/categories/{slug}")
async def patch_category(
    slug: str,
    payload: CategoryAdminPatchRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),  # noqa: B008
    admin: User = Depends(require_admin),  # noqa: B008
) -> Any:
    request_id = get_request_id_from_request(request)
    cat = await admin_service.get_category_by_slug(session, slug)
    if cat is None:
        return problem_response(404, "Not Found", f"Category '{slug}' not found", "NOT_FOUND")
    before = dict(cat.config) if isinstance(cat.config, dict) else {}
    merged = dict(before)
    merged.update(payload.config)
    cat.config = merged
    # Force SQLAlchemy to detect JSONB mutation
    from sqlalchemy.orm.attributes import flag_modified

    flag_modified(cat, "config")
    await session.commit()
    await session.refresh(cat)
    await _invalidate_poi_cache()
    admin_service.log_admin_action(
        admin.id,
        "categories.patch",
        f"category:{slug}",
        {"before": before, "after": merged},
        request_id,
    )
    return JSONResponse(
        content={
            "id": cat.id,
            "slug": cat.slug,
            "name": cat.name,
            "config": cat.config,
        }
    )
