"""Visit router - Phase 1 write + history per §11.1, §13.1, §13.2, §8.3, §8.4, §5.2."""

import logging
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import get_session
from app.core.errors import problem_response
from app.core.logging import get_request_id_from_request
from app.core.redis import redis_client
from app.modules.auth.dependencies import get_current_user
from app.modules.auth.models import User
from app.modules.visits import service
from app.modules.visits.schemas import VisitCreateRequest
from app.modules.visits.validation import GpsFix, get_strategy

router = APIRouter()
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


# ---------------------------------------------------------------------------
# POST /visits - server-validated collect + idempotent §11.1 §13.2
# ---------------------------------------------------------------------------
@router.post("")
@router.post("/")
async def create_visit(
    payload: VisitCreateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),  # noqa: B008
    session: AsyncSession = Depends(get_session),  # noqa: B008
) -> Any:
    # 1) Idempotency on client_uuid (§13.2 offline replay) - before validation per spec
    #    return existing visit with was_already_collected true (200)
    if payload.client_uuid:
        existing_uuid = await service.get_visit_by_client_uuid(session, payload.client_uuid)
        if existing_uuid is not None:
            # If same user, idempotent return; if different user, conflict
            if existing_uuid.user_id == current_user.id:
                # Return same visit irrespective of poi_id mismatch - idempotent on client_uuid
                resp = service.format_visit_response(existing_uuid, was_already_collected=True)
                return JSONResponse(content=resp, status_code=200)
            # Collision across users - unlikely but handle as conflict
            return problem_response(
                409,
                "Conflict",
                "client_uuid already used by another user",
                "CLIENT_UUID_CONFLICT",
            )

    # 2) Idempotency on (user_id, poi_id) - §13.2 second call returns existing
    existing_up = await service.get_visit_by_user_poi(session, current_user.id, payload.poi_id)
    if existing_up is not None:
        resp = service.format_visit_response(existing_up, was_already_collected=True)
        return JSONResponse(content=resp, status_code=200)

    # 3) Load POI + category (taxonomy data-driven §5.2)
    poi_cat = await service.get_poi_with_category(session, payload.poi_id)
    if poi_cat is None:
        return problem_response(404, "Not Found", f"POI {payload.poi_id} not found", "NOT_FOUND")
    poi, category = poi_cat

    # Optional: reject hidden POIs? Keep permissive - only block if pending
    # but we enforce published for consistency with map filter §5.4
    # If status != published, treat as not found for non-admins
    # For now allow any status; uncomment to enforce:
    # if poi.status != "published":
    #     return problem_response(
    #         404, "Not Found", f"POI {payload.poi_id} not available", "NOT_FOUND"
    #     )

    # 4) Rate limiting - per user + IP (§8.5)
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

    # 5) Compute distance server-side (§11.1, §8.5 no trust client)
    try:
        distance_m = await service.compute_distance_m(session, poi.id, payload.lat, payload.lon)
    except Exception as e:
        return problem_response(
            500, "Internal Server Error", f"Distance computation failed: {e}", "SERVER_ERROR"
        )

    # 6) Validation dispatch via Category.validation_config.strategy §5.2 §8.3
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

    # 7) Insert verified visit - visited_at = now, fix fields stored (§14 DDL)
    try:
        visit = await service.create_visit(
            session,
            user_id=current_user.id,
            poi_id=payload.poi_id,
            lat=payload.lat,
            lon=payload.lon,
            accuracy=payload.accuracy,
            timestamp=fix_ts,
            client_uuid=payload.client_uuid,
            distance_m=distance_m,
            now=now,
        )
    except IntegrityError:
        # Race on unique constraints - fetch existing and return idempotent
        await session.rollback()
        # Try client_uuid first, then user+poi
        if payload.client_uuid:
            v = await service.get_visit_by_client_uuid(session, payload.client_uuid)
            if v is not None and v.user_id == current_user.id:
                resp = service.format_visit_response(v, was_already_collected=True)
                return JSONResponse(content=resp, status_code=200)
        v2 = await service.get_visit_by_user_poi(session, current_user.id, payload.poi_id)
        if v2 is not None:
            resp = service.format_visit_response(v2, was_already_collected=True)
            return JSONResponse(content=resp, status_code=200)
        return problem_response(
            500, "Internal Server Error", "Failed to create visit", "SERVER_ERROR"
        )

    resp = service.format_visit_response(visit, was_already_collected=False)
    # Appendix A shows 200 OK; allow 200 for first collect (idempotent retry also 200)
    return JSONResponse(content=resp, status_code=200)


# ---------------------------------------------------------------------------
# DELETE /visits/{id} - undo own visit within 24h §13.1
# Own recent delete succeeds and returns deleted id, foreign id is
# forbidden, older than 24h is expired, missing is not-found.
# Creation plus listing plus idempotency above stays unchanged.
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
    deleted_id = visit.id
    await service.delete_visit(session, visit_id)
    return JSONResponse(content={"id": deleted_id, "deleted_id": deleted_id}, status_code=200)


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
                    },
                    "id": v.id,
                    "poi_id": v.poi_id,
                    "distance_m": v.distance_m,
                    "visited_at": ts,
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

    # History - no poi_id filter: return list of visits
    visits = await service.list_visits_for_user(session, current_user.id)
    # Shape: list of visits; keep compatibility with object wrapper
    # Tests for history may expect raw list or object with visits.
    # We return list for simplicity.
    # Could also return {"visits": list} when Accept header? For now list.
    payload = [
        {
            "id": v.id,
            "poi_id": v.poi_id,
            "distance_m": v.distance_m,
            "visited_at": v.visited_at.isoformat() if v.visited_at else None,
            "client_uuid": v.client_uuid,
            "visited_at_raw": v.visited_at.isoformat() if v.visited_at else None,
        }
        for v in visits
    ]
    # Return JSON array; FastAPI will JSON encode
    return JSONResponse(content=payload)
