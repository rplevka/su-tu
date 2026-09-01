"""RFC 7807 problem+json errors (§8.4)."""

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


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
    # Use exc.detail as detail when string, else str
    return problem_response(exc.status_code, title, str(exc.detail), code)
