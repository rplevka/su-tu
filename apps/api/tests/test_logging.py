"""Logging v1 tests - §16 (§17 pytest+httpx).

Covers request_id middleware: echo on GET /health and GET /pois,
valid incoming ID respected, invalid replaced, JSON log record has
request_id with no secrets, no real network calls.
"""

import json
import logging
import uuid

import pytest
from httpx import AsyncClient


def _is_uuid(value: str) -> bool:
    try:
        uuid.UUID(value)
        return True
    except Exception:
        return False


async def test_health_echoes_generated_request_id(client: AsyncClient):
    r = await client.get("/api/v1/health")
    assert r.status_code == 200, r.text
    rid = r.headers.get("X-Request-ID") or r.headers.get("x-request-id")
    assert rid, "X-Request-ID missing on GET /health"
    assert _is_uuid(rid), f"generated ID not a UUID: {rid}"


async def test_health_respects_valid_incoming_id(client: AsyncClient):
    valid = str(uuid.uuid4())
    r = await client.get("/api/v1/health", headers={"X-Request-ID": valid})
    assert r.status_code == 200, r.text
    assert r.headers.get("X-Request-ID") == valid


async def test_pois_echoes_request_id(client: AsyncClient):
    valid = str(uuid.uuid4())
    r = await client.get("/api/v1/pois?limit=1", headers={"X-Request-ID": valid})
    assert r.status_code == 200, r.text
    assert r.headers.get("X-Request-ID") == valid

    # without incoming, server generates
    r2 = await client.get("/api/v1/pois?limit=1")
    assert r2.status_code == 200, r2.text
    rid = r2.headers.get("X-Request-ID")
    assert rid and _is_uuid(rid)


@pytest.mark.parametrize("bad", ["test-123", "not-a-uuid", "", "   ", "x" * 200])
async def test_invalid_incoming_id_replaced(client: AsyncClient, bad: str):
    headers = {"X-Request-ID": bad} if bad.strip() else {}
    r = await client.get("/api/v1/health", headers=headers)
    assert r.status_code == 200, r.text
    rid = r.headers.get("X-Request-ID")
    assert rid, "missing X-Request-ID"
    if bad.strip():
        assert rid != bad.strip(), f"invalid ID {bad!r} must be replaced"
    assert _is_uuid(rid), f"replacement must be UUID, got {rid!r}"


async def test_32_char_id_respected(client: AsyncClient):
    candidate = "Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56"
    assert len(candidate) == 32
    r = await client.get("/api/v1/health", headers={"X-Request-ID": candidate})
    assert r.status_code == 200, r.text
    assert r.headers.get("X-Request-ID") == candidate


async def test_metrics_invalid_id_replaced(client: AsyncClient):
    r = await client.get("/api/v1/metrics", headers={"X-Request-ID": "test-123"})
    assert r.status_code == 200, r.text
    rid = r.headers.get("X-Request-ID")
    assert rid and rid != "test-123"
    assert _is_uuid(rid)


async def test_error_response_still_has_request_id(client: AsyncClient):
    valid = str(uuid.uuid4())
    r = await client.get("/api/v1/pois?bbox=bad", headers={"X-Request-ID": valid})
    assert r.status_code == 422, r.text
    assert r.headers.get("X-Request-ID") == valid


def test_resolve_request_id_unit():
    from app.core.logging import resolve_request_id

    valid = str(uuid.uuid4())
    assert resolve_request_id(valid) == valid
    hex32 = uuid.uuid4().hex
    assert resolve_request_id(hex32) == hex32
    custom32 = "Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56"
    assert resolve_request_id(custom32) == custom32
    for bad in ["test-123", "", "   ", None, "x" * 200]:
        out = resolve_request_id(bad)
        assert out != (bad or "")
        assert _is_uuid(out)


def test_json_formatter_has_request_id_and_no_secrets():
    from app.core.logging import JsonFormatter

    fmt = JsonFormatter()
    logger = logging.getLogger("su-tu.test.logging")
    record = logger.makeRecord(
        name=logger.name,
        level=logging.INFO,
        fn="test",
        lno=1,
        msg="request",
        args=(),
        exc_info=None,
        extra={
            "request_id": "11111111-2222-4333-8444-555555555555",
            "method": "GET",
            "path": "/api/v1/health",
            "status": 200,
        },
    )
    out = fmt.format(record)
    data = json.loads(out)
    for key in ("ts", "level", "msg", "request_id", "method", "path", "status"):
        assert key in data, f"missing {key} in {data}"
    assert data["request_id"] == "11111111-2222-4333-8444-555555555555"
    assert data["method"] == "GET"
    assert data["path"] == "/api/v1/health"
    assert data["status"] == 200
    lowered = out.lower()
    for secret in ("password", "secret", "bearer", "token", "authorization", "@example.com"):
        assert secret not in lowered, f"secret leak {secret!r} in log: {out}"


def test_log_admin_action_includes_request_id_no_secrets(caplog):
    from app.modules.ingestion.service import log_admin_action

    rid = str(uuid.uuid4())
    with caplog.at_level(logging.INFO, logger="app.modules.ingestion.service"):
        log_admin_action(42, "staging.reject", "staging:1", {"before": {"a": 1}}, rid)
    assert caplog.records, "expected audit log record"
    rec = caplog.records[-1]
    assert getattr(rec, "request_id", None) == rid or rid in rec.getMessage()
    text = rec.getMessage().lower()
    for secret in ("password", "secret-key", "bearer"):
        assert secret not in text


async def test_unhandled_handler_includes_request_id_no_network():
    from fastapi import Request

    from app.core.errors import unhandled_exception_handler

    rid = str(uuid.uuid4())
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/v1/pois",
        "headers": [(b"x-request-id", rid.encode())],
    }
    req = Request(scope)
    try:
        req.state.request_id = rid
    except Exception:
        pass
    resp = await unhandled_exception_handler(req, RuntimeError("boom"))
    assert resp.status_code == 500
    import json as _json

    body = _json.loads(resp.body.decode())
    assert body.get("code") == "SERVER_ERROR"
    assert body.get("request_id") == rid
    lowered = resp.body.decode().lower()
    for secret in ("password", "secret_key_change_me", "bearer"):
        assert secret not in lowered
