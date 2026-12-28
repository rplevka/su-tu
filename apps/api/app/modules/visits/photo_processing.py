"""Server-side validation, stripping, and downscaling for visit photos (§21).

Uses system ffprobe/ffmpeg so arbitrary bytes are never decoded by a Python
image library or served back. Pillow was removed after an OSV advisory with no
fixed release (GHSA-rr9w-vmjp-9cg9).
"""

import json
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

MAX_PHOTO_BYTES = 5 * 1024 * 1024
MAX_PHOTOS_PER_VISIT = 5
MAX_PHOTO_PIXELS = 25_000_000
PHOTO_MAX_EDGE = 1024
PHOTO_JPEG_QUALITY = 82

FFPROBE_TIMEOUT_S = 5
FFMPEG_TIMEOUT_S = 10

_ALLOWED_PROBES = {
    "jpeg": ({"mjpeg", "jpeg"}, {"image2", "jpeg_pipe"}),
    "png": ({"png"}, {"png_pipe"}),
    "webp": ({"webp"}, {"webp_pipe"}),
}
_FFPROBE_ENTRIES = "stream=codec_name,width,height,pix_fmt:format=format_name,nb_streams"
_SCALE_FILTER = (
    "scale='min(1024,iw)':'min(1024,ih)':"
    "force_original_aspect_ratio=decrease:flags=lanczos"
)
_WHITE_FLATTEN_FILTER = (
    "format=rgba,"
    "geq=r='r(X,Y)*alpha(X,Y)/255+255*(1-alpha(X,Y)/255)':"
    "g='g(X,Y)*alpha(X,Y)/255+255*(1-alpha(X,Y)/255)':"
    "b='b(X,Y)*alpha(X,Y)/255+255*(1-alpha(X,Y)/255)':"
    "a=255"
)


class InvalidPhotoError(ValueError):
    """Uploaded payload is not a safe, supported static image."""


class PhotoTooLargeError(InvalidPhotoError):
    """Uploaded image exceeds the encoded byte cap."""


@dataclass(frozen=True)
class ProcessedPhoto:
    image_data: bytes
    mime: str
    width: int
    height: int
    byte_size: int


@dataclass(frozen=True)
class _ProbeResult:
    kind: str
    width: int
    height: int
    pix_fmt: str
    codec: str
    format_name: str


def _detect_kind(raw: bytes) -> str:
    if raw.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "webp"
    raise InvalidPhotoError("Unsupported image format")


def _probe_file(path: Path) -> _ProbeResult:
    try:
        completed = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-show_entries",
                _FFPROBE_ENTRIES,
                "-of",
                "json",
                str(path),
            ],
            check=False,
            capture_output=True,
            timeout=FFPROBE_TIMEOUT_S,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise InvalidPhotoError("Could not inspect image") from exc
    if completed.returncode != 0:
        raise InvalidPhotoError("Invalid image payload")
    try:
        payload = json.loads(completed.stdout.decode("utf-8", errors="replace") or "{}")
    except json.JSONDecodeError as exc:
        raise InvalidPhotoError("Invalid image payload") from exc
    streams = payload.get("streams")
    fmt = payload.get("format")
    if not isinstance(streams, list) or len(streams) != 1 or not isinstance(fmt, dict):
        raise InvalidPhotoError("Unsupported media layout")
    stream = streams[0]
    if not isinstance(stream, dict) or int(fmt.get("nb_streams") or 0) != 1:
        raise InvalidPhotoError("Unsupported media layout")
    try:
        width = int(stream.get("width") or 0)
        height = int(stream.get("height") or 0)
    except (TypeError, ValueError) as exc:
        raise InvalidPhotoError("Invalid image dimensions") from exc
    return _ProbeResult(
        kind="",
        width=width,
        height=height,
        pix_fmt=str(stream.get("pix_fmt") or ""),
        codec=str(stream.get("codec_name") or ""),
        format_name=str(fmt.get("format_name") or ""),
    )


def _validate_probe(kind: str, probe: _ProbeResult) -> None:
    allowed_codecs, allowed_formats = _ALLOWED_PROBES[kind]
    formats = {item.strip() for item in probe.format_name.split(",") if item.strip()}
    if probe.codec not in allowed_codecs or not formats.intersection(allowed_formats):
        raise InvalidPhotoError("Unsupported image format")
    if probe.width <= 0 or probe.height <= 0:
        raise InvalidPhotoError("Invalid image dimensions")
    if probe.width * probe.height > MAX_PHOTO_PIXELS:
        raise InvalidPhotoError("Image has too many pixels")


def _has_alpha(pix_fmt: str) -> bool:
    return any(
        token in pix_fmt
        for token in ("rgba", "bgra", "argb", "abgr", "yuva", "ya8", "ya16", "gbrap", "pal8")
    )


def _encode_jpeg(input_path: Path, output_path: Path, pix_fmt: str) -> None:
    filters = _SCALE_FILTER
    if _has_alpha(pix_fmt):
        filters = f"{filters},{_WHITE_FLATTEN_FILTER}"
    filters = f"{filters},format=yuvj420p"
    try:
        completed = subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-xerror",
                "-y",
                "-i",
                str(input_path),
                "-vf",
                filters,
                "-frames:v",
                "1",
                "-map_metadata",
                "-1",
                "-an",
                "-c:v",
                "mjpeg",
                "-q:v",
                "3",
                str(output_path),
            ],
            check=False,
            capture_output=True,
            timeout=FFMPEG_TIMEOUT_S,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise InvalidPhotoError("Could not process image") from exc
    if completed.returncode != 0 or not output_path.exists():
        raise InvalidPhotoError("Could not process image")


def process_visit_photo(raw: bytes) -> ProcessedPhoto:
    """Validate, strip metadata, downscale, and re-encode an uploaded image as JPEG."""
    if not raw or len(raw) < 32:
        raise InvalidPhotoError("Photo is empty or too small")
    if len(raw) > MAX_PHOTO_BYTES:
        raise PhotoTooLargeError("Photo exceeds 5 MB")
    kind = _detect_kind(raw)

    with tempfile.TemporaryDirectory(prefix="sutu-photo-") as tmp:
        temp_dir = Path(tmp)
        input_path = temp_dir / "input"
        output_path = temp_dir / "output.jpg"
        input_path.write_bytes(raw)
        probe = _probe_file(input_path)
        _validate_probe(kind, probe)
        _encode_jpeg(input_path, output_path, probe.pix_fmt)
        data = output_path.read_bytes()
        if len(data) < 32 or not data.startswith(b"\xff\xd8\xff"):
            raise InvalidPhotoError("Could not process image")
        out_probe = _probe_file(output_path)
        if out_probe.codec != "mjpeg" or out_probe.width <= 0 or out_probe.height <= 0:
            raise InvalidPhotoError("Could not process image")
        if max(out_probe.width, out_probe.height) > PHOTO_MAX_EDGE:
            raise InvalidPhotoError("Could not downscale image")
        return ProcessedPhoto(
            image_data=data,
            mime="image/jpeg",
            width=out_probe.width,
            height=out_probe.height,
            byte_size=len(data),
        )
