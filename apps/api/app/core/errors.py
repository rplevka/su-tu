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
):
    return JSONResponse(
        status_code=status,
        content={
            "type": type_url or f"https://su-tu.cz/errors/{code.lower()}",
            "title": title,
            "detail": detail,
            "code": code,
        },
        media_type="application/problem+json",
    )


async def validation_exception_handler(request: Request, exc: RequestValidationError):
    # pydantic validation -> 422 with problem+json (§8.4)
    # exc.errors() gives structured details; join for human-readable
    try:
        detail = str(exc.errors())
    except Exception:
        detail = str(exc)
    return problem_response(422, "Validation Error", detail, "VALIDATION_ERROR")


async def http_exception_handler(request: Request, exc: StarletteHTTPException):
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


async def unhandled_exception_handler(request: Request, exc: Exception):
    # Catch-all for §8.4 unhandled path, fail-open Telegram alert (§16)
    logger.exception("unhandled error on %s %s", request.method, request.url.path)
    try:
        from app.core.alerts import send_telegram

        await send_telegram(
            f"su-tu API unhandled error {request.method} "
            f"{request.url.path}: {type(exc).__name__}: {exc}"[:4000]
        )
    except Exception:
        pass
    return problem_response(500, "Internal Server Error", "Unexpected error", "SERVER_ERROR")
