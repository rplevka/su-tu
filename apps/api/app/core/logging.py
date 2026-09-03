"""Structured JSON logging v1 - companion to Telegram plus metrics (§16).

Stdlib only, no new deps. Emits one JSON object per record with
{ts, level, msg, request_id, method, path, status}.

No PII or secrets in logs: only method, path (no query), status and
request_id are attached. Never log headers, bodies, emails, passwords
or tokens. Callers must keep msg static and pass correlation via `extra`.
"""

import json
import logging
import re
import sys
import uuid
from contextvars import ContextVar
from datetime import UTC, datetime

request_id_var: ContextVar[str | None] = ContextVar("su_tu_request_id", default=None)

_VALID_32_RE = re.compile(r"^[A-Za-z0-9_-]{32}$")


def resolve_request_id(incoming: str | None) -> str:
    """Return incoming ID when valid, else a new uuid4 string.

    Valid means parsable as UUID (36 char with dashes or 32 hex) or
    exactly 32 chars of [A-Za-z0-9_-]. Anything else (including empty,
    too long, or values like "test-123") is replaced. Fail-open: never
    raises, always returns a usable ID.
    """
    try:
        if incoming is not None:
            candidate = incoming.strip()
            if candidate:
                if len(candidate) <= 128:
                    try:
                        uuid.UUID(candidate)
                        return candidate
                    except ValueError:
                        pass
                    if _VALID_32_RE.match(candidate):
                        return candidate
    except Exception:
        pass
    return str(uuid.uuid4())


def get_request_id() -> str | None:
    """Current request ID from context, or None outside a request."""
    try:
        return request_id_var.get()
    except Exception:
        return None


def get_request_id_from_request(request: object) -> str | None:
    """Extract request_id from request.state, fallback to contextvar.

    Fail-open: returns None instead of raising when state is missing.
    """
    try:
        state = getattr(request, "state", None)
        rid = getattr(state, "request_id", None) if state is not None else None
        if isinstance(rid, str) and rid.strip():
            return rid.strip()
    except Exception:
        pass
    return get_request_id()


class JsonFormatter(logging.Formatter):
    """Minimal JSON formatter with fixed keys, no PII.

    Reads request_id, method, path, status from LogRecord `extra`
    when present, else falls back to the request_id contextvar.
    path must already be stripped of query string by the caller.
    """

    def format(self, record: logging.LogRecord) -> str:
        try:
            ts = datetime.fromtimestamp(record.created, tz=UTC).isoformat()
        except Exception:
            ts = datetime.now(UTC).isoformat()
        request_id = getattr(record, "request_id", None)
        if not isinstance(request_id, str) or not request_id:
            request_id = get_request_id()
        method = getattr(record, "method", None)
        path = getattr(record, "path", None)
        status = getattr(record, "status", None)
        if not isinstance(method, str):
            method = None
        if not isinstance(path, str):
            path = None
        if isinstance(status, bool) or not isinstance(status, int):
            # status may arrive as str from counting middleware, coerce when numeric
            try:
                if isinstance(status, str) and status.isdigit():
                    status = int(status)
                elif status is None:
                    pass
                else:
                    status = None if not isinstance(status, int) else status
            except Exception:
                status = None
        try:
            msg = record.getMessage()
        except Exception:
            msg = ""
        payload = {
            "ts": ts,
            "level": record.levelname.lower() if record.levelname else "info",
            "msg": msg,
            "request_id": request_id,
            "method": method,
            "path": path,
            "status": status,
        }
        try:
            return json.dumps(payload, ensure_ascii=False, default=str)
        except Exception:
            return json.dumps(
                {
                    "ts": ts,
                    "level": "info",
                    "msg": "log format error",
                    "request_id": None,
                    "method": None,
                    "path": None,
                    "status": None,
                }
            )


def setup_logging(level: str | None = None) -> logging.Logger:
    """Configure root logger with JSON formatter, idempotent fail-open.

    LOG_LEVEL choice: optional env, default info. Accepted values are
    debug, info, warning, error, critical (case-insensitive). Unknown
    values fall back to info. No .env.example change needed.
    Returns the "su-tu" logger for middleware and handlers to reuse.
    """
    raw = (level or "").strip()
    if not raw:
        try:
            from app.core.config import settings

            raw = str(getattr(settings, "log_level", "info") or "info")
        except Exception:
            raw = "info"
    normalized = raw.strip().lower()
    level_no = logging._nameToLevel.get(normalized.upper(), logging.INFO)
    if not isinstance(level_no, int):
        level_no = logging.INFO

    logger = logging.getLogger("su-tu")
    try:
        root = logging.getLogger()
        root.setLevel(level_no)
        logger.setLevel(level_no)
        has_json = False
        try:
            for h in root.handlers:
                if isinstance(getattr(h, "formatter", None), JsonFormatter):
                    has_json = True
                    break
        except Exception:
            has_json = False
        if not has_json:
            handler = logging.StreamHandler(sys.stdout)
            handler.setFormatter(JsonFormatter())
            handler.setLevel(level_no)
            root.addHandler(handler)
        # Keep uvicorn loggers at same level so plain text does not drown JSON.
        # We do not remove their handlers, just align level and allow propagate.
        for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
            try:
                logging.getLogger(name).setLevel(level_no)
            except Exception:
                pass
    except Exception:
        pass
    return logger
