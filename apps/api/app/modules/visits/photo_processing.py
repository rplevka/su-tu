"""Server-side validation, stripping, and downscaling for visit photos (§21)."""

from dataclasses import dataclass
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_PHOTO_BYTES = 5 * 1024 * 1024
MAX_PHOTOS_PER_VISIT = 5
MAX_PHOTO_PIXELS = 25_000_000
PHOTO_MAX_EDGE = 1024
PHOTO_JPEG_QUALITY = 82
ALLOWED_PHOTO_FORMATS = frozenset({"JPEG", "PNG", "WEBP"})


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


def process_visit_photo(raw: bytes) -> ProcessedPhoto:
    """Validate, strip metadata, downscale, and re-encode an uploaded image as JPEG."""
    if not raw or len(raw) < 32:
        raise InvalidPhotoError("Photo is empty or too small")
    if len(raw) > MAX_PHOTO_BYTES:
        raise PhotoTooLargeError("Photo exceeds 5 MB")

    try:
        with Image.open(BytesIO(raw)) as probe:
            if probe.format not in ALLOWED_PHOTO_FORMATS:
                raise InvalidPhotoError("Unsupported image format")
            width, height = probe.size
            if width <= 0 or height <= 0:
                raise InvalidPhotoError("Invalid image dimensions")
            if width * height > MAX_PHOTO_PIXELS:
                raise InvalidPhotoError("Image has too many pixels")
            if getattr(probe, "is_animated", False) or getattr(probe, "n_frames", 1) > 1:
                raise InvalidPhotoError("Animated images are not supported")
            probe.verify()

        with Image.open(BytesIO(raw)) as raw_image:
            if raw_image.format not in ALLOWED_PHOTO_FORMATS:
                raise InvalidPhotoError("Unsupported image format")
            if getattr(raw_image, "is_animated", False) or getattr(raw_image, "n_frames", 1) > 1:
                raise InvalidPhotoError("Animated images are not supported")
            width, height = raw_image.size
            if width <= 0 or height <= 0:
                raise InvalidPhotoError("Invalid image dimensions")
            if width * height > MAX_PHOTO_PIXELS:
                raise InvalidPhotoError("Image has too many pixels")
            raw_image.load()
            image: Image.Image = ImageOps.exif_transpose(raw_image)
            if image.mode in ("RGBA", "LA") or (
                image.mode == "P" and "transparency" in image.info
            ):
                rgba = image.convert("RGBA")
                background = Image.new("RGB", rgba.size, (255, 255, 255))
                background.paste(rgba, mask=rgba.getchannel("A"))
                image = background
            else:
                image = image.convert("RGB")
            image.thumbnail(
                (PHOTO_MAX_EDGE, PHOTO_MAX_EDGE), Image.Resampling.LANCZOS
            )
            out = BytesIO()
            image.save(
                out,
                format="JPEG",
                quality=PHOTO_JPEG_QUALITY,
                optimize=True,
                progressive=True,
            )
            data = out.getvalue()
            return ProcessedPhoto(
                image_data=data,
                mime="image/jpeg",
                width=image.width,
                height=image.height,
                byte_size=len(data),
            )
    except (
        UnidentifiedImageError,
        Image.DecompressionBombError,
        OSError,
        ValueError,
        SyntaxError,
    ) as exc:
        if isinstance(exc, InvalidPhotoError):
            raise
        raise InvalidPhotoError("Invalid image payload") from exc
