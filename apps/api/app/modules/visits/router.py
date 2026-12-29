"""Visit router - write, history, undo and points (§11.1, §13.1, §13.2, §8.3)."""

import base64
import binascii
import logging
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import problem_response
from app.core.logging import get_request_id_from_request
from app.core.redis import redis_client
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.gamification import service as gamification_service
from app.modules.pois.models import Category, Poi
from app.modules.visits import service
from app.modules.visits.models import Visit, VisitPhoto
from app.modules.visits.photo_processing import (
    MAX_PHOTO_BYTES,
    MAX_PHOTOS_PER_VISIT,
    InvalidPhotoError,
    PhotoTooLargeError,
    process_visit_photo,
)
from app.modules.visits.schemas import (
    VisitCreateRequest,
    VisitPhotoUploadRequest,
    VisitReviewRequest,
)
from app.modules.visits.validation import GpsFix, get_strategy

router = APIRouter()
photo_router = APIRouter()
logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Rate limit helper - §8.5 per user + IP via Redis sliding window, fail-open
# ---------------------------------------------------------------------------
RATE_LIMIT_WINDOW_S = 60
RATE_LIMIT_USER_PER_MIN = 30
RATE_LIMIT_IP_PER_MIN = 60


async def _check_rate_limit(user_id: int, ip: str) -> tuple[bool, int]:
    """Sliding window check per §8.5, fail-open on Redis errors.

    Returns (limited, retry_after_seconds). Retry-after is TTL based
    with fallback to window size, 0 when not limited.
    """
    try:
        # short timeout already in redis_client; pipeline for atomic
        pipe = redis_client.pipeline()
        k_user = f"rl:visits:user:{user_id}"
        k_ip = f"rl:visits:ip:{ip}"
        # INCR + EXPIRE trick - count per 60s window
        pipe.incr(k_user)
        pipe.expire(k_user, RATE_LIMIT_WINDOW_S)
        pipe.incr(k_ip)
        pipe.expire(k_ip, RATE_LIMIT_WINDOW_S)
        res = await pipe.execute()
        # expect [user_cnt, expire1, ip_cnt, expire2]
        user_cnt = int(res[0]) if res and res[0] is not None else 0
        ip_cnt = int(res[2]) if len(res) > 2 and res[2] is not None else 0
        # generous limits for hobby scale + tests:
        # 30 per minute per user, 60 per minute per IP
        if user_cnt > RATE_LIMIT_USER_PER_MIN or ip_cnt > RATE_LIMIT_IP_PER_MIN:
            retry_after = RATE_LIMIT_WINDOW_S
            try:
                ttl = await redis_client.ttl(k_user)
                if isinstance(ttl, int) and ttl > 0:
                    retry_after = ttl
            except Exception:
                pass
            return True, retry_after
        return False, 0
    except Exception:
        # fail-open when redis unavailable (tests with host `redis` not resolvable)
        return False, 0


async def _is_rate_limited(user_id: int, ip: str) -> bool:
    limited, _ = await _check_rate_limit(user_id, ip)
    return limited


def _get_ip(request: Request) -> str:
    try:
        if request.client and request.client.host:
            return request.client.host
    except Exception:
        pass
    # X-Forwarded-For fallback
    try:
        xff = request.headers.get("x-forwarded-for")
        if xff:
            return xff.split(",")[0].strip()
    except Exception:
        pass
    return "unknown"


async def _replay_response(
    session: AsyncSession, visit: Visit, user_id: int
) -> JSONResponse:
    """Idempotent reply for an existing client_uuid, with its original points."""
    if visit.deleted_at is not None:
        return problem_response(
            410,
            "Visit undone",
            "This visit was undone and cannot be replayed",
            "VISIT_UNDONE",
            type_url="https://su-tu.cz/errors/visit_undone",
        )
    breakdown = await gamification_service.points_for_visit(session, visit.id)
    poi_cat = await service.get_poi_with_category(session, visit.poi_id)
    cooldown_end = service.revisit_allowed_at(visit, poi_cat[1]) if poi_cat else None
    total = await gamification_service.total_points(session, user_id)
    body = service.format_visit_response(
        visit,
        breakdown,
        was_already_collected=True,
        total_points=total,
        next_revisit_at=cooldown_end,
    )
    return JSONResponse(content=body, status_code=200)


# ---------------------------------------------------------------------------
# POST /visits - server-validated collect, cooldown revisit §11.1 §13.1 §13.2
# ---------------------------------------------------------------------------
@router.post("")
@router.post("/")
async def create_visit(
    payload: VisitCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    # 1) Idempotency on client_uuid (§13.2 offline replay) - before validation
    #    and before the cooldown check.
    if payload.client_uuid:
        existing_uuid = await service.get_visit_by_client_uuid(session, payload.client_uuid)
        if existing_uuid is not None:
            # If same user, idempotent return; if different user, conflict
            if existing_uuid.user_id == current_user.id:
                # Return same visit irrespective of poi_id mismatch - idempotent on client_uuid
                return await _replay_response(session, existing_uuid, current_user.id)
            # Collision across users - unlikely but handle as conflict
            return problem_response(
                409,
                "Conflict",
                "client_uuid already used by another user",
                "CLIENT_UUID_CONFLICT",
            )

    # 2) Load POI + category (taxonomy data-driven §5.2)
    poi_cat = await service.get_poi_with_category(session, payload.poi_id)
    if poi_cat is None:
        return problem_response(404, "Not Found", f"POI {payload.poi_id} not found", "NOT_FOUND")
    poi, category = poi_cat

    # Hidden and pending POIs stay invisible to visitors (§5.4).
    if poi.status != "published":
        return problem_response(
            404, "Not Found", f"POI {payload.poi_id} not available", "NOT_FOUND"
        )

    # 3) Rate limiting - per user + IP (§8.5)
    # Order unchanged: idempotency checks above run before rate limit.
    ip = _get_ip(request)
    limited, retry_after = await _check_rate_limit(current_user.id, ip)
    if limited:
        try:
            rate_rid = get_request_id_from_request(request)
        except Exception:
            rate_rid = None
        rate_headers: dict[str, str] = {"Retry-After": str(retry_after)}
        if isinstance(rate_rid, str) and rate_rid.strip():
            rate_headers["X-Request-ID"] = rate_rid.strip()
        return problem_response(
            429,
            "Too Many Requests",
            "Rate limit exceeded for visits, try again later",
            "RATE_LIMITED",
            type_url="https://su-tu.cz/errors/rate_limited",
            request_id=rate_rid,
            headers=rate_headers,
        )

    # 4) Compute distance server-side (§11.1, §8.5 no trust client)
    try:
        distance_m = await service.compute_distance_m(session, poi.id, payload.lat, payload.lon)
    except Exception as e:
        return problem_response(
            500, "Internal Server Error", f"Distance computation failed: {e}", "SERVER_ERROR"
        )

    # 5) Validation dispatch via Category.validation_config.strategy §5.2 §8.3
    # Hardening v1 plumbing per §11.3: pass is_mock and speed_mps through,
    # validation returns MOCK_LOCATION or TOO_FAST only when enabled.
    now = datetime.now(UTC)
    fix_ts = payload.timestamp
    # Ensure timezone aware for validation
    if fix_ts.tzinfo is None:
        fix_ts = fix_ts.replace(tzinfo=UTC)
    fix = GpsFix(
        lat=payload.lat,
        lon=payload.lon,
        accuracy=payload.accuracy,
        timestamp=fix_ts,
        is_mock=bool(payload.is_mock),
        speed_mps=payload.speed_mps,
        offline=bool(payload.offline),
    )
    strategy = get_strategy(category)
    result = strategy.validate(fix, poi, category, distance_m, now)

    # Log validation outcome with request_id, no PII per §11.3 §16
    try:
        rid = get_request_id_from_request(request)
    except Exception:
        rid = None
    try:
        service.log_visit_validation(current_user.id, payload.poi_id, result.code, rid)
    except Exception:
        pass

    if not result.ok:
        # Map to problem+json with specific codes §11.1 §11.3 §8.4
        # 400 for each validation failure
        code_map = {
            "TOO_FAR": ("Too far from POI", 400),
            "BAD_ACCURACY": ("Bad GPS accuracy", 400),
            "STALE_FIX": ("Stale GPS fix", 400),
            "INVALID_GPS": ("Invalid GPS fix", 400),
            "MOCK_LOCATION": ("Mock location", 400),
            "TOO_FAST": ("Too fast", 400),
        }
        title, status = code_map.get(result.code, (result.title or "Validation failed", 400))
        return problem_response(
            status,
            title,
            result.detail,
            result.code,
            type_url=f"https://su-tu.cz/errors/{result.code.lower()}",
            request_id=rid,
        )

    # 6) Lock, check cooldown, insert verified visit, award points (§14 DDL)
    try:
        visit, breakdown = await service.create_visit(
            session,
            user=current_user,
            poi=poi,
            category=category,
            lat=payload.lat,
            lon=payload.lon,
            accuracy=payload.accuracy,
            timestamp=fix_ts,
            client_uuid=payload.client_uuid,
            distance_m=distance_m,
            now=now,
            offline=bool(payload.offline),
        )
    except service.VisitCooldownError as exc:
        await session.rollback()
        cooldown_end = exc.next_revisit_at.isoformat()
        return problem_response(
            409,
            "Revisit cooldown",
            f"This POI can be revisited on {cooldown_end}.",
            "REVISIT_COOLDOWN",
            type_url="https://su-tu.cz/errors/revisit_cooldown",
            extra={"next_revisit_at": cooldown_end},
        )
    except service.PoiNotPublishedError:
        await session.rollback()
        return problem_response(
            404, "Not Found", f"POI {payload.poi_id} not available", "NOT_FOUND"
        )
    except IntegrityError:
        # Only client_uuid races remain after revisits are allowed.
        await session.rollback()
        if payload.client_uuid:
            v = await service.get_visit_by_client_uuid(session, payload.client_uuid)
            if v is not None and v.user_id == current_user.id:
                return await _replay_response(session, v, current_user.id)
        return problem_response(
            500, "Internal Server Error", "Failed to create visit", "SERVER_ERROR"
        )

    total = await gamification_service.total_points(session, current_user.id)
    resp = service.format_visit_response(
        visit,
        breakdown,
        was_already_collected=False,
        total_points=total,
        next_revisit_at=service.revisit_allowed_at(visit, category),
    )
    # Appendix A shows 200 OK; allow 200 for first collect (idempotent retry also 200)
    return JSONResponse(content=resp, status_code=200)


# ---------------------------------------------------------------------------
# PUT /visits/{id}/review - rating and optional comment on own visit
# ---------------------------------------------------------------------------
@router.put("/{visit_id}/review")
async def set_visit_review(
    visit_id: int,
    payload: VisitReviewRequest,
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    visit = await service.get_visit_by_id(session, visit_id)
    if visit is None or visit.deleted_at is not None:
        return problem_response(404, "Not Found", f"Visit {visit_id} not found", "NOT_FOUND")
    if visit.user_id != current_user.id:
        return problem_response(
            403,
            "Forbidden",
            "Visit belongs to another user",
            "FORBIDDEN",
            type_url="https://su-tu.cz/errors/forbidden",
        )
    now = datetime.now(UTC)
    visit.rating = payload.rating
    visit.comment = payload.comment
    visit.transport = payload.transport
    visit.reviewed_at = now
    await session.commit()
    return JSONResponse(
        content={
            "visit_id": visit.id,
            "poi_id": visit.poi_id,
            "rating": visit.rating,
            "comment": visit.comment,
            "transport": visit.transport,
            "reviewed_at": now.isoformat(),
        }
    )


# ---------------------------------------------------------------------------
# Visit photo upload/delete/serve (§13.1, §14, §21)
# ---------------------------------------------------------------------------
@router.post("/{visit_id}/photos", status_code=201)
async def upload_visit_photo(
    visit_id: int,
    payload: VisitPhotoUploadRequest,
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    visit = await service.get_visit_by_id(session, visit_id)
    if visit is None or visit.deleted_at is not None:
        return problem_response(404, "Not Found", f"Visit {visit_id} not found", "NOT_FOUND")
    if visit.user_id != current_user.id:
        return problem_response(
            403,
            "Forbidden",
            "Visit belongs to another user",
            "FORBIDDEN",
            type_url="https://su-tu.cz/errors/forbidden",
        )
    try:
        raw = base64.b64decode(payload.image_base64, validate=True)
    except (binascii.Error, ValueError):
        return problem_response(
            422, "Validation Error", "Photo is not valid base64", "INVALID_PHOTO"
        )
    if len(raw) > MAX_PHOTO_BYTES:
        return problem_response(
            413, "Payload Too Large", "Photo exceeds 5 MB", "PHOTO_TOO_LARGE"
        )
    try:
        processed = process_visit_photo(raw)
    except PhotoTooLargeError:
        return problem_response(
            413, "Payload Too Large", "Photo exceeds 5 MB", "PHOTO_TOO_LARGE"
        )
    except InvalidPhotoError as exc:
        return problem_response(422, "Validation Error", str(exc), "INVALID_PHOTO")

    locked = await session.execute(
        select(Visit)
        .where(Visit.id == visit_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    current = locked.scalar_one_or_none()
    if current is None or current.deleted_at is not None:
        await session.rollback()
        return problem_response(404, "Not Found", f"Visit {visit_id} not found", "NOT_FOUND")
    if current.user_id != current_user.id:
        await session.rollback()
        return problem_response(
            403,
            "Forbidden",
            "Visit belongs to another user",
            "FORBIDDEN",
            type_url="https://su-tu.cz/errors/forbidden",
        )
    used_slots = set(
        (
            await session.execute(
                select(VisitPhoto.sort_order).where(VisitPhoto.visit_id == visit_id)
            )
        ).scalars().all()
    )
    if len(used_slots) >= MAX_PHOTOS_PER_VISIT:
        await session.rollback()
        return problem_response(
            409,
            "Conflict",
            "Visit already has the maximum of 5 photos",
            "PHOTO_LIMIT_REACHED",
        )
    slot = next(index for index in range(MAX_PHOTOS_PER_VISIT) if index not in used_slots)
    photo = VisitPhoto(
        id=uuid4(),
        visit_id=visit_id,
        sort_order=slot,
        image_data=processed.image_data,
        mime=processed.mime,
        width=processed.width,
        height=processed.height,
        byte_size=processed.byte_size,
    )
    session.add(photo)
    await session.commit()
    await session.refresh(photo)
    return JSONResponse(
        status_code=201,
        content={
            "id": str(photo.id),
            "width": photo.width,
            "height": photo.height,
            "created_at": photo.created_at.isoformat() if photo.created_at else None,
        },
    )


@router.delete("/{visit_id}/photos/{photo_id}")
async def delete_visit_photo(
    visit_id: int,
    photo_id: UUID,
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    visit = await service.get_visit_by_id(session, visit_id)
    if visit is None or visit.deleted_at is not None:
        return problem_response(404, "Not Found", f"Visit {visit_id} not found", "NOT_FOUND")
    if visit.user_id != current_user.id:
        return problem_response(
            403,
            "Forbidden",
            "Visit belongs to another user",
            "FORBIDDEN",
            type_url="https://su-tu.cz/errors/forbidden",
        )
    photo = await session.get(VisitPhoto, photo_id)
    if photo is None or photo.visit_id != visit_id:
        return problem_response(404, "Not Found", "Photo not found", "NOT_FOUND")
    await session.delete(photo)
    await session.commit()
    return {"detail": "Photo deleted", "photo_id": str(photo_id)}


@photo_router.get("/visit-photos/{photo_id}")
async def get_visit_photo(
    photo_id: UUID,
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    photo = (
        await session.execute(
            select(VisitPhoto)
            .join(Visit, Visit.id == VisitPhoto.visit_id)
            .where(VisitPhoto.id == photo_id, Visit.deleted_at.is_(None))
        )
    ).scalar_one_or_none()
    if photo is None:
        return problem_response(404, "Not Found", "Photo not found", "NOT_FOUND")
    return Response(
        content=photo.image_data,
        media_type="image/jpeg",
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": "inline",
        },
    )


# ---------------------------------------------------------------------------
# DELETE /visits/{id} - undo own visit within 24h §13.1
# Soft-deletes the row and reverses its points. Own recent delete succeeds,
# foreign id is forbidden, older than 24h is expired, missing is not-found.
# ---------------------------------------------------------------------------
UNDO_WINDOW_SECONDS = 24 * 60 * 60


@router.delete("/{visit_id}")
async def delete_visit(
    visit_id: int,
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    visit = await service.get_visit_by_id(session, visit_id)
    if visit is None:
        return problem_response(404, "Not Found", f"Visit {visit_id} not found", "NOT_FOUND")
    if visit.user_id != current_user.id:
        return problem_response(
            403,
            "Forbidden",
            "Visit belongs to another user",
            "FORBIDDEN",
            type_url="https://su-tu.cz/errors/forbidden",
        )
    if visit.deleted_at is not None:
        return problem_response(404, "Not Found", f"Visit {visit_id} not found", "NOT_FOUND")
    now = datetime.now(UTC)
    ref = getattr(visit, "visited_at", None) or getattr(visit, "created_at", None)
    if ref is not None:
        try:
            if ref.tzinfo is None:
                ref = ref.replace(tzinfo=UTC)
            age_s = (now - ref).total_seconds()
            if age_s > UNDO_WINDOW_SECONDS:
                return problem_response(
                    410,
                    "Undo window expired",
                    "Visit can only be undone within 24h",
                    "EXPIRED",
                    type_url="https://su-tu.cz/errors/expired",
                )
        except Exception:
            pass
    deleted = await service.soft_delete_visit(session, visit=visit, now=now)
    if not deleted:
        await session.rollback()
        return problem_response(404, "Not Found", f"Visit {visit_id} not found", "NOT_FOUND")
    breakdown = await gamification_service.points_for_visit(session, visit.id)
    poi_cat = await service.get_poi_with_category(session, visit.poi_id)
    cooldown_end = service.revisit_allowed_at(visit, poi_cat[1]) if poi_cat else None
    total = await gamification_service.total_points(session, current_user.id)
    resp = service.format_visit_response(
        visit,
        breakdown,
        was_already_collected=False,
        total_points=total,
        next_revisit_at=cooldown_end,
    )
    return JSONResponse(content=resp, status_code=200)


# ---------------------------------------------------------------------------
# GET /visits/me - history + check collected §13.1
# Supports: /visits/me and /visits/me?poi_id= for check
# Auth required via Bearer access 15m §12
# ---------------------------------------------------------------------------
@router.get("/me")
async def list_my_visits(
    poi_id: int | None = Query(None, ge=1, description="filter to single POI for check"),
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    # Check existence of poi if poi_id filter provided for clearer 404 on unknown POI
    if poi_id is not None:
        # Filtered check
        visits = await service.list_visits_for_user(session, current_user.id, poi_id=poi_id)
        if visits:
            v = visits[0]
            # Return collected=true with visit details - include both shapes for compat
            ts = v.visited_at.isoformat() if v.visited_at else None
            # For check endpoint, return object with collected flag
            return JSONResponse(
                content={
                    "collected": True,
                    "was_already_collected": True,
                    "visit": {
                        "id": v.id,
                        "poi_id": v.poi_id,
                        "distance_m": v.distance_m,
                        "visited_at": ts,
                        "client_uuid": v.client_uuid,
                        "rating": v.rating,
                        "comment": v.comment,
                        "transport": v.transport,
                    },
                    "id": v.id,
                    "poi_id": v.poi_id,
                    "distance_m": v.distance_m,
                    "visited_at": ts,
                    "rating": v.rating,
                    "comment": v.comment,
                    "transport": v.transport,
                }
            )
        # Not visited - check if POI exists to return 404 vs collected false
        poi_cat = await service.get_poi_with_category(session, poi_id)
        if poi_cat is None:
            return problem_response(404, "Not Found", f"POI {poi_id} not found", "NOT_FOUND")
        # Exists but not collected - return collected false (200) for check
        return JSONResponse(
            content={
                "collected": False,
                "was_already_collected": False,
                "visit": None,
                "id": None,
                "poi_id": poi_id,
                "distance_m": None,
                "visited_at": None,
            }
        )

    # History - no poi_id filter: return list of non-deleted visits
    visits = await service.list_visits_for_user(session, current_user.id)
    poi_info: dict[int, tuple[str, str]] = {}
    if visits:
        poi_rows = await session.execute(
            select(Poi.id, Poi.name, Category.slug)
            .join(Category, Poi.category_id == Category.id)
            .where(Poi.id.in_({v.poi_id for v in visits}))
        )
        poi_info = {pid: (name, slug) for pid, name, slug in poi_rows.all()}
    # Shape: list of visits; keep compatibility with object wrapper
    payload = []
    for v in visits:
        poi_name, poi_category_slug = poi_info.get(v.poi_id, (None, None))
        payload.append(
            {
                "id": v.id,
                "poi_id": v.poi_id,
                "poi_name": poi_name,
                "poi_category_slug": poi_category_slug,
                "distance_m": v.distance_m,
                "visited_at": v.visited_at.isoformat() if v.visited_at else None,
                "client_uuid": v.client_uuid,
                "visited_at_raw": v.visited_at.isoformat() if v.visited_at else None,
                "rating": v.rating,
                "comment": v.comment,
                "transport": v.transport,
            }
        )
    return JSONResponse(content=payload)
