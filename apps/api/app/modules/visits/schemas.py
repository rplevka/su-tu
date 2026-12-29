"""Visit schemas - §13.1 POST /visits, GET /visits/me (§11.1 validation)."""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.modules.gamification.schemas import PointsBreakdownResponse


class VisitCreateRequest(BaseModel):
    """POST /visits payload per §11.1, §13.1, §8.5.

    Fields: poi_id, lat, lon, accuracy, timestamp, client_uuid
    Validation: lat/lon ranges §8.5, accuracy >0, timestamp ISO8601.
    """

    poi_id: int = Field(..., gt=0, description="POI id")
    lat: float = Field(..., ge=-90, le=90, description="latitude WGS84 §8.5")
    lon: float = Field(..., ge=-180, le=180, description="longitude WGS84 §8.5")
    accuracy: float = Field(..., gt=0, le=1000, description="GPS accuracy meters §8.5")
    timestamp: datetime = Field(..., description="GPS fix timestamp ISO8601")
    client_uuid: str | None = Field(
        None, description="Client idempotency UUID §13.2 offline replay"
    )
    # Hardening v1 plumbing per §11.3 (additive, default-allow, §11.1 unchanged).
    # Old clients omit these fields and keep working.
    is_mock: bool = Field(
        False, description="Client mock provider flag §11.3, rejected only when enabled"
    )
    speed_mps: float | None = Field(
        None, ge=0, description="Client speed m/s §11.3, rejected only when over max"
    )
    offline: bool = Field(
        False,
        description=(
            "Queued offline and replayed later; allows past timestamp up to "
            "offline_max_age_seconds §9.5"
        ),
    )

    @model_validator(mode="after")
    def validate_offline_client_uuid(self) -> "VisitCreateRequest":
        if self.offline and not self.client_uuid:
            raise ValueError("client_uuid is required for offline replay")
        return self

    @field_validator("client_uuid")
    @classmethod
    def validate_uuid(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.strip()
        if not v:
            return None
        # Basic UUID shape check - allow any string but prefer UUID format
        # If contains hyphen and length 36, try strict check, else accept
        if len(v) < 4:
            raise ValueError("client_uuid too short")
        return v


TransportMode = Literal["walk", "bike", "car", "raft"]


class VisitReviewRequest(BaseModel):
    """Rating, optional comment, and optional transport vote attached to a visit."""

    rating: int = Field(..., ge=1, le=5, description="1 to 5 stars")
    comment: str | None = Field(None, max_length=500, description="Optional comment")
    transport: TransportMode | None = Field(
        None, description="Optional means of transport: walk, bike, car, or raft"
    )

    @field_validator("comment")
    @classmethod
    def normalize_comment(cls, value: str | None) -> str | None:
        if value is None:
            return None
        trimmed = value.strip()
        return trimmed or None


class VisitPhotoUploadRequest(BaseModel):
    """Base64 image payload for a visit photo upload."""

    image_base64: str = Field(..., min_length=32, max_length=7_000_000)


class VisitPhotoResponse(BaseModel):
    id: UUID
    width: int
    height: int


class VisitResponse(BaseModel):
    """POST success per Appendix A - idempotent 200 plus points breakdown."""

    id: int
    poi_id: int
    was_already_collected: bool = Field(..., description="idempotent retry flag §13.2")
    distance_m: float | None = Field(None, description="server ST_Distance meters §11.1")
    visited_at: datetime | None = Field(None, description="server visited_at")
    visit_rank: int | None = Field(None, description="first-visit rank, null for revisits")
    points_awarded: int = Field(0, description="points awarded by this visit")
    points_breakdown: PointsBreakdownResponse | None = Field(
        None, description="award split by kind, sums to points_awarded"
    )
    total_points: int = Field(0, description="user lifetime points after the award")
    next_revisit_at: datetime | None = Field(None, description="cooldown end for this POI")
    revisit_capped: bool = Field(False, description="yearly paid revisit cap reached")
    rating: int | None = Field(None, description="1 to 5 stars for this visit")
    comment: str | None = Field(None, description="Optional comment for this visit")
    transport: str | None = Field(None, description="Optional transport vote for this visit")

    model_config = {"from_attributes": True}


class VisitHistoryItem(BaseModel):
    """Single visit in GET /visits/me history."""

    id: int
    poi_id: int
    distance_m: float | None = None
    visited_at: datetime | None = None
    client_uuid: str | None = None
    fix_accuracy_m: float | None = None
    rating: int | None = None
    comment: str | None = None
    transport: str | None = None

    model_config = {"from_attributes": True}


# For GET with poi_id check - explicit collected flag for usability
class VisitCheckResponse(BaseModel):
    collected: bool
    visit: dict[str, Any] | None = None
    # also include flat fields for compat with POST shape
    id: int | None = None
    poi_id: int | None = None
    distance_m: float | None = None
    visited_at: datetime | None = None
    was_already_collected: bool | None = None
