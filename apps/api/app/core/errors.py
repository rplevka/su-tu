"""RFC 7807 problem+json errors (§8.4, §16 observability)."""

import logging

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)


def problem_response(
    status: int,
    title: str,
    detail: str,
    code: str,
    type_url: str | None = None,
    request_id: str | None = None,
    headers: dict[str, str] | None = None,
    extra: dict[str, object] | None = None,
) -> JSONResponse:
    content: dict[str, object] = {
        "type": type_url or f"https://su-tu.cz/errors/{code.lower()}",
        "title": title,
        "detail": detail,
        "code": code,
    }
    if isinstance(request_id, str) and request_id.strip():
        content["request_id"] = request_id.strip()
    if extra:
        content.update(extra)
    return JSONResponse(
        status_code=status,
        content=content,
        media_type="application/problem+json",
        headers=headers,
    )


async def validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    # pydantic validation -> 422 with problem+json (§8.4)
    # exc.errors() gives structured details; join for human-readable
    try:
        errors = exc.errors()
    except Exception:
        errors = []
    if request.url.path.endswith("/photos") and any(
        error.get("type") == "string_too_long"
        and "image_base64" in error.get("loc", ())
        for error in errors
    ):
        return problem_response(
            413, "Payload Too Large", "Photo exceeds 5 MB", "PHOTO_TOO_LARGE"
        )
    detail = str(errors) if errors else str(exc)
    return problem_response(422, "Validation Error", detail, "VALIDATION_ERROR")


async def http_exception_handler(
    request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    # Convert FastAPI/Starlette HTTPException to problem+json (§8.4)
    code_map = {
        401: "UNAUTHORIZED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        409: "CONFLICT",
        422: "VALIDATION_ERROR",
    }
    code = code_map.get(exc.status_code, "HTTP_ERROR")
    title = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
    # Alert fail-open on server errors only (§16, no alert on user errors)
    if exc.status_code >= 500:
        try:
            from app.core.alerts import send_telegram

            await send_telegram(
                f"su-tu API error {exc.status_code} {request.method} {request.url.path}: {title}"[
                    :4000
                ]
            )
        except Exception:
            pass
        logger.warning("http %s on %s %s", exc.status_code, request.method, request.url.path)
    # Use exc.detail as detail when string, else str
    return problem_response(exc.status_code, title, str(exc.detail), code)


async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    # Catch-all for §8.4 unhandled path, fail-open Telegram alert (§16)
    # Includes request_id for correlation, no PII or secrets in logs.
    try:
        from app.core.logging import get_request_id_from_request

        request_id = get_request_id_from_request(request)
    except Exception:
        request_id = None
    try:
        method = request.method
    except Exception:
        method = None
    try:
        path = request.url.path
    except Exception:
        path = None
    try:
        logger.exception(
            "unhandled error",
            extra={"request_id": request_id, "method": method, "path": path, "status": 500},
        )
    except Exception:
        try:
            logger.exception("unhandled error on %s %s", method, path)
        except Exception:
            pass
    try:
        from app.core.alerts import send_telegram

        suffix = f" request_id={request_id}" if request_id else ""
        await send_telegram(
            f"su-tu API unhandled error {method} {path}: {type(exc).__name__}: {exc}{suffix}"[:4000]
        )
    except Exception:
        pass
    return problem_response(
        500, "Internal Server Error", "Unexpected error", "SERVER_ERROR", request_id=request_id
    )
