"""Visit photo processing and API tests (§13.1, §14, §21)."""

import io

import pytest
from PIL import Image

from app.modules.visits.photo_processing import (
    MAX_PHOTO_BYTES,
    MAX_PHOTO_PIXELS,
    PHOTO_MAX_EDGE,
    InvalidPhotoError,
    PhotoTooLargeError,
    process_visit_photo,
)

POI_LAT = 49.99528
POI_LON = 14.40139


def _image_bytes(
    fmt: str = "PNG",
    size: tuple[int, int] = (2048, 1536),
    color: tuple[int, ...] = (40, 120, 200),
    mode: str = "RGB",
    **save_kwargs: object,
) -> bytes:
    image = Image.new(mode, size, color)
    out = io.BytesIO()
    image.save(out, format=fmt, **save_kwargs)
    return out.getvalue()


def test_processes_and_downscales_landscape_png_to_safe_jpeg():
    raw = _image_bytes("PNG", (2048, 1536))
    result = process_visit_photo(raw)
    assert result.mime == "image/jpeg"
    assert result.width == PHOTO_MAX_EDGE
    assert result.height == 768
    assert result.image_data[:3] == b"\xff\xd8\xff"
    assert result.byte_size == len(result.image_data)
    with Image.open(io.BytesIO(result.image_data)) as img:
        assert img.format == "JPEG"
        assert img.size == (1024, 768)
        assert img.mode == "RGB"


def test_processes_portrait_and_flattens_transparent_png():
    raw = _image_bytes("PNG", (1200, 2400), (255, 0, 0, 0), mode="RGBA")
    result = process_visit_photo(raw)
    assert (result.width, result.height) == (512, 1024)
    with Image.open(io.BytesIO(result.image_data)) as img:
        r, g, b = img.getpixel((0, 0))
        assert min(r, g, b) > 240


def test_strips_exif_metadata():
    exif = Image.Exif()
    exif[0x010E] = "secret-location"
    raw = _image_bytes("JPEG", (1600, 1200), exif=exif)
    result = process_visit_photo(raw)
    with Image.open(io.BytesIO(result.image_data)) as img:
        assert dict(img.getexif()) == {}
    assert b"secret-location" not in result.image_data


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
    frames = [
        Image.new("RGB", (20, 20), (255, 0, 0)),
        Image.new("RGB", (20, 20), (0, 0, 255)),
    ]
    out = io.BytesIO()
    frames[0].save(
        out,
        format="WEBP",
        save_all=True,
        append_images=frames[1:],
        duration=100,
        loop=0,
    )
    with pytest.raises(InvalidPhotoError):
        process_visit_photo(out.getvalue())


def test_rejects_oversize_bytes_and_pixels():
    with pytest.raises(PhotoTooLargeError):
        process_visit_photo(b"x" * (MAX_PHOTO_BYTES + 1))
    big = Image.new("1", (5100, 5000))
    out = io.BytesIO()
    big.save(out, format="PNG")
    assert 5100 * 5000 > MAX_PHOTO_PIXELS
    with pytest.raises(InvalidPhotoError):
        process_visit_photo(out.getvalue())
