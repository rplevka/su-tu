from __future__ import annotations

from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator


class PointBase(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str | None = None
    latitude: float
    longitude: float
    tags: dict[str, Any] = Field(default_factory=dict)

    @field_validator("latitude")
    @classmethod
    def validate_latitude(cls, value: float) -> float:
        if not -90 <= value <= 90:
            raise ValueError("latitude must be between -90 and 90")
        return value

    @field_validator("longitude")
    @classmethod
    def validate_longitude(cls, value: float) -> float:
        if not -180 <= value <= 180:
            raise ValueError("longitude must be between -180 and 180")
        return value


class PointCreate(PointBase):
    category_slug: str
    source: str = Field(default="custom", max_length=20)
    osm_id: int | None = None


class PointUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    category_slug: str | None = None
    source: str | None = Field(default=None, max_length=20)
    osm_id: int | None = None
    tags: dict[str, Any] | None = None
    is_active: bool | None = None

    @field_validator("latitude")
    @classmethod
    def validate_optional_latitude(cls, value: float | None) -> float | None:
        if value is not None and not -90 <= value <= 90:
            raise ValueError("latitude must be between -90 and 90")
        return value

    @field_validator("longitude")
    @classmethod
    def validate_optional_longitude(cls, value: float | None) -> float | None:
        if value is not None and not -180 <= value <= 180:
            raise ValueError("longitude must be between -180 and 180")
        return value


class PointResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    description: str | None
    latitude: float
    longitude: float
    source: str
    osm_id: int | None
    category_id: str
    category_slug: str | None
    tags: dict[str, Any]
    created_by: str | None
    created_at: datetime
    is_active: bool


class PointStatsResponse(BaseModel):
    point_id: str
    visit_count: int
    avg_accessibility_rating: float | None
    avg_popularity_rating: float | None
