from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.photo import PhotoResponse


class VisitBase(BaseModel):
    visited_at: datetime | None = None
    accessibility_rating: int | None = Field(default=None, ge=1, le=5)
    popularity_rating: int | None = Field(default=None, ge=1, le=5)
    transport_mode: str | None = Field(default=None, max_length=20)
    weather: str | None = Field(default=None, max_length=100)
    distance_from_point: float | None = Field(default=None, ge=0)
    notes: str | None = None

    @field_validator("transport_mode")
    @classmethod
    def validate_transport_mode(cls, value: str | None) -> str | None:
        allowed = {"foot", "bike", "car", "boat", "other", None}
        if value not in allowed:
            raise ValueError("transport_mode must be one of foot, bike, car, boat, other")
        return value


class VisitCreate(VisitBase):
    point_id: str


class VisitUpdate(VisitBase):
    pass


class VisitResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str
    point_id: str
    visited_at: datetime
    accessibility_rating: int | None
    popularity_rating: int | None
    transport_mode: str | None
    weather: str | None
    distance_from_point: float | None
    notes: str | None
    created_at: datetime
    photos: list[PhotoResponse] = []
