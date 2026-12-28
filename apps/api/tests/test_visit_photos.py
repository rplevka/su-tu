"""Visit photo processing and API tests (§13.1, §14, §21)."""

import asyncio
import base64
import datetime
import json
import shutil
import struct
import subprocess
import tempfile
import uuid
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import event, text

from app.modules.visits import photo_processing
from app.modules.visits.photo_processing import (
    MAX_PHOTO_BYTES,
    MAX_PHOTO_PIXELS,
    MAX_PHOTOS_PER_VISIT,
    PHOTO_MAX_EDGE,
    InvalidPhotoError,
    PhotoTooLargeError,
    process_visit_photo,
)

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
FFPROBE = shutil.which("ffprobe") or "ffprobe"
POI_LAT = 49.99528
POI_LON = 14.40139


def _image_bytes(
    fmt: str = "PNG",
    size: tuple[int, int] = (2048, 1536),
    alpha: bool = False,
    frames: int = 1,
) -> bytes:
    width, height = size
    if frames > 1:
        source = "testsrc=s=20x20:r=10"
    elif alpha:
        source = f"color=c=red@0.0:s={width}x{height},format=rgba"
    else:
        source = f"color=c=blue:s={width}x{height}"
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / f"input.{fmt.lower()}"
        cmd = [
            FFMPEG,
            "-v",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            source,
            "-frames:v",
            str(frames),
            str(path),
        ]
        subprocess.run(cmd, check=True, capture_output=True)
        return path.read_bytes()


def _probe(data: bytes) -> dict[str, object]:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "probe.jpg"
        path.write_bytes(data)
        result = subprocess.run(
            [
                FFPROBE,
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                "stream=codec_name,width,height:format_tags",
                "-of",
                "json",
                str(path),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        payload = json.loads(result.stdout)
    stream = payload["streams"][0]
    return {
        "codec": stream.get("codec_name"),
        "width": int(stream["width"]),
        "height": int(stream["height"]),
        "tags": payload.get("format", {}).get("tags", {}),
    }


def _first_pixel(data: bytes) -> tuple[int, int, int]:
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "pixel.jpg"
        path.write_bytes(data)
        result = subprocess.run(
            [
                FFMPEG,
                "-v",
                "error",
                "-i",
                str(path),
                "-frames:v",
                "1",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "pipe:1",
            ],
            check=True,
            capture_output=True,
        )
    return result.stdout[0], result.stdout[1], result.stdout[2]


def test_processes_and_downscales_landscape_png_to_safe_jpeg():
    raw = _image_bytes("PNG", (2048, 1536))
    result = process_visit_photo(raw)
    assert result.mime == "image/jpeg"
    assert result.width == PHOTO_MAX_EDGE
    assert result.height == 768
    assert result.image_data[:3] == b"\xff\xd8\xff"
    assert result.byte_size == len(result.image_data)
    probed = _probe(result.image_data)
    assert probed["codec"] == "mjpeg"
    assert (probed["width"], probed["height"]) == (1024, 768)


def test_processes_portrait_and_flattens_transparent_png():
    raw = _image_bytes("PNG", (1200, 2400), alpha=True)
    result = process_visit_photo(raw)
    assert (result.width, result.height) == (512, 1024)
    r, g, b = _first_pixel(result.image_data)
    assert min(r, g, b) > 240


def test_strips_metadata_segments():
    raw = _image_bytes("JPEG", (1600, 1200))
    comment = b"secret-location"
    marker = b"\xff\xfe" + struct.pack(">H", len(comment) + 2) + comment
    marked = raw[:2] + marker + raw[2:]
    assert comment in marked
    result = process_visit_photo(marked)
    assert comment not in result.image_data
    assert _probe(result.image_data)["tags"] == {}


def test_accepts_webp_input():
    raw = _image_bytes("WEBP", (800, 600))
    result = process_visit_photo(raw)
    assert result.mime == "image/jpeg"
    assert (result.width, result.height) == (800, 600)


@pytest.mark.parametrize(
    "raw",
    [
        b"not an image at all, just malware pretending to be png",
        b"<svg xmlns='http://www.w3.org/2000/svg'></svg>",
        b"<html><script>alert(1)</script></html>",
        _image_bytes("GIF", (20, 20)),
        b"",
    ],
)
def test_rejects_non_allowed_or_fake_media(raw):
    with pytest.raises(InvalidPhotoError):
        process_visit_photo(raw)


def test_rejects_animated_image():
    raw = _image_bytes("WEBP", (20, 20), frames=2)
    with pytest.raises(InvalidPhotoError):
        process_visit_photo(raw)


def test_rejects_oversize_bytes_and_pixels(monkeypatch):
    with pytest.raises(PhotoTooLargeError):
        process_visit_photo(b"x" * (MAX_PHOTO_BYTES + 1))
    assert MAX_PHOTO_PIXELS == 25_000_000
    monkeypatch.setattr(photo_processing, "MAX_PHOTO_PIXELS", 1000)
    raw = _image_bytes("PNG", (100, 100))
    with pytest.raises(InvalidPhotoError):
        process_visit_photo(raw)


# API integration helpers ----------------------------------------------------


def _email(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:8]}@example.com"


async def _user(client: AsyncClient, prefix: str) -> tuple[int, dict[str, str]]:
    email = _email(prefix)
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "password123", "display_name": prefix.title()},
    )
    assert reg.status_code == 201, reg.text
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "password123"},
    )
    assert login.status_code == 200, login.text
    token = login.json().get("access_token") or login.json().get("access")
    return reg.json()["id"], {"Authorization": f"Bearer {token}"}


async def _poi_id(db_session) -> int:
    row = await db_session.execute(
        text("SELECT id FROM pois WHERE slug = 'soutok-vltava-berounka'")
    )
    return int(row.scalar_one())


async def _collect(client: AsyncClient, headers: dict[str, str], poi_id: int) -> dict:
    r = await client.post(
        "/api/v1/visits",
        headers=headers,
        json={
            "poi_id": poi_id,
            "lat": POI_LAT,
            "lon": POI_LON,
            "accuracy": 5,
            "timestamp": datetime.datetime.now(datetime.UTC).isoformat(),
            "client_uuid": str(uuid.uuid4()),
        },
    )
    assert r.status_code == 200, r.text
    return r.json()


def _b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode()


async def _upload(
    client: AsyncClient, headers: dict[str, str], visit_id: int, raw: bytes | None = None
):
    return await client.post(
        f"/api/v1/visits/{visit_id}/photos",
        headers=headers,
        json={"image_base64": _b64(raw if raw is not None else _image_bytes("PNG", (2048, 1536)))},
    )


@pytest.mark.asyncio
async def test_review_transport_validation_and_book_entry(client: AsyncClient, db_session):
    poi_id = await _poi_id(db_session)
    _, headers = await _user(client, "transport")
    visit = await _collect(client, headers, poi_id)
    visit_id = visit["id"]

    bad = await client.put(
        f"/api/v1/visits/{visit_id}/review",
        headers=headers,
        json={"rating": 4, "transport": "teleport"},
    )
    assert bad.status_code == 422

    saved = await client.put(
        f"/api/v1/visits/{visit_id}/review",
        headers=headers,
        json={"rating": 4, "comment": "  Nice bike ride  ", "transport": "bike"},
    )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["transport"] == "bike"
    assert body["comment"] == "Nice bike ride"

    book = await client.get(f"/api/v1/pois/{poi_id}/visits", headers=headers)
    assert book.status_code == 200, book.text
    entry = next(e for e in book.json()["entries"] if e["visit_id"] == visit_id)
    assert entry["transport"] == "bike"
    assert entry["photos"] == []

    legacy = await client.put(
        f"/api/v1/visits/{visit_id}/review",
        headers=headers,
        json={"rating": 3},
    )
    assert legacy.status_code == 200, legacy.text
    assert legacy.json()["transport"] is None


@pytest.mark.asyncio
async def test_photo_upload_serves_downscaled_jpeg_and_book_lists_it(
    client: AsyncClient, db_session
):
    poi_id = await _poi_id(db_session)
    _, headers = await _user(client, "photos")
    _, other_headers = await _user(client, "otherphoto")
    visit = await _collect(client, headers, poi_id)
    visit_id = visit["id"]

    up = await _upload(client, headers, visit_id)
    assert up.status_code == 201, up.text
    photo = up.json()
    assert photo["width"] == 1024
    assert photo["height"] == 768

    got = await client.get(f"/api/v1/visit-photos/{photo['id']}")
    assert got.status_code == 200
    assert got.headers["content-type"] == "image/jpeg"
    assert got.headers["x-content-type-options"] == "nosniff"
    assert got.headers["cache-control"] == "private, no-store"
    assert got.content[:3] == b"\xff\xd8\xff"
    probed = _probe(got.content)
    assert probed["codec"] == "mjpeg"
    assert (probed["width"], probed["height"]) == (1024, 768)

    book = await client.get(f"/api/v1/pois/{poi_id}/visits", headers=headers)
    assert book.status_code == 200, book.text
    entry = next(e for e in book.json()["entries"] if e["visit_id"] == visit_id)
    assert entry["photos"] == [
        {"id": photo["id"], "width": 1024, "height": 768}
    ]

    foreign = await _upload(client, other_headers, visit_id)
    assert foreign.status_code == 403
    missing = await client.get("/api/v1/visit-photos/00000000-0000-0000-0000-000000000000")
    assert missing.status_code == 404
    unauth_delete = await client.delete(f"/api/v1/visits/{visit_id}/photos/{photo['id']}")
    assert unauth_delete.status_code == 401
    deleted = await client.delete(
        f"/api/v1/visits/{visit_id}/photos/{photo['id']}", headers=headers
    )
    assert deleted.status_code == 200, deleted.text
    assert (await client.get(f"/api/v1/visit-photos/{photo['id']}")).status_code == 404


@pytest.mark.asyncio
async def test_photo_upload_errors_and_limit(client: AsyncClient, db_session):
    poi_id = await _poi_id(db_session)
    _, headers = await _user(client, "limits")
    visit = await _collect(client, headers, poi_id)
    visit_id = visit["id"]

    bad_b64 = await client.post(
        f"/api/v1/visits/{visit_id}/photos",
        headers=headers,
        json={"image_base64": "!" * 40},
    )
    assert bad_b64.status_code == 422
    assert bad_b64.json()["code"] == "INVALID_PHOTO"

    fake = await _upload(client, headers, visit_id, b"<svg xmlns='http://www.w3.org/2000/svg'></svg>")
    assert fake.status_code == 422
    assert fake.json()["code"] == "INVALID_PHOTO"

    huge_b64 = await client.post(
        f"/api/v1/visits/{visit_id}/photos",
        headers=headers,
        json={"image_base64": "A" * 7_000_001},
    )
    assert huge_b64.status_code == 413
    assert huge_b64.json()["code"] == "PHOTO_TOO_LARGE"

    too_big = await _upload(client, headers, visit_id, b"x" * (MAX_PHOTO_BYTES + 1))
    assert too_big.status_code == 413
    assert too_big.json()["code"] == "PHOTO_TOO_LARGE"

    for _ in range(MAX_PHOTOS_PER_VISIT):
        ok = await _upload(client, headers, visit_id, _image_bytes("PNG", (100, 80)))
        assert ok.status_code == 201, ok.text
    sixth = await _upload(client, headers, visit_id)
    assert sixth.status_code == 409
    assert sixth.json()["code"] == "PHOTO_LIMIT_REACHED"


@pytest.mark.asyncio
async def test_soft_deleted_visit_hides_and_rejects_photos(client: AsyncClient, db_session):
    poi_id = await _poi_id(db_session)
    _, headers = await _user(client, "softdel")
    visit = await _collect(client, headers, poi_id)
    visit_id = visit["id"]
    up = await _upload(client, headers, visit_id)
    assert up.status_code == 201
    photo_id = up.json()["id"]

    deleted = await client.delete(f"/api/v1/visits/{visit_id}", headers=headers)
    assert deleted.status_code == 200, deleted.text
    assert (await client.get(f"/api/v1/visit-photos/{photo_id}")).status_code == 404
    late = await _upload(client, headers, visit_id)
    assert late.status_code == 404


@pytest.mark.asyncio
async def test_visit_book_photo_query_does_not_select_image_bytes(client: AsyncClient, db_session):
    poi_id = await _poi_id(db_session)
    _, headers = await _user(client, "projection")
    visit = await _collect(client, headers, poi_id)
    up = await _upload(client, headers, visit["id"])
    assert up.status_code == 201

    statements: list[str] = []

    def capture(_conn, _cursor, statement, _parameters, _context, _executemany):
        statements.append(statement)

    bind = db_session.get_bind()
    sync_engine = getattr(bind, "sync_engine", bind)
    event.listen(sync_engine, "before_cursor_execute", capture)
    try:
        book = await client.get(f"/api/v1/pois/{poi_id}/visits", headers=headers)
    finally:
        event.remove(sync_engine, "before_cursor_execute", capture)
    assert book.status_code == 200, book.text
    photo_queries = [sql for sql in statements if "FROM visit_photos" in sql]
    assert photo_queries, "visit book did not query photos"
    assert all("image_data" not in sql for sql in photo_queries)


@pytest.mark.asyncio
async def test_concurrent_sixth_photo_upload_is_rejected(client: AsyncClient, db_session):
    poi_id = await _poi_id(db_session)
    _, headers = await _user(client, "concurrent")
    visit = await _collect(client, headers, poi_id)
    visit_id = visit["id"]
    raw = _image_bytes("PNG", (120, 90))

    responses = await asyncio.gather(*[_upload(client, headers, visit_id, raw) for _ in range(6)])
    statuses = sorted(r.status_code for r in responses)
    assert statuses == [201, 201, 201, 201, 201, 409]
    rejected = next(r for r in responses if r.status_code == 409)
    assert rejected.json()["code"] == "PHOTO_LIMIT_REACHED"
    rows = await db_session.execute(
        text(
            "SELECT sort_order FROM visit_photos WHERE visit_id = :visit_id ORDER BY sort_order"
        ),
        {"visit_id": visit_id},
    )
    assert [int(row[0]) for row in rows.all()] == [0, 1, 2, 3, 4]
