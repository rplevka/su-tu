"""RFC 7807 problem+json errors (§8.4)."""

from fastapi import Request
from fastapi.responses import JSONResponse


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


async def validation_exception_handler(request: Request, exc):
    # pydantic validation -> 422 with problem+json
    return problem_response(422, "Validation Error", str(exc), "VALIDATION_ERROR")
