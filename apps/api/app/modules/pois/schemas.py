"""POI schemas per §13.1, §13.3, §5.2 - data-driven categories, GeoJSON."""

from typing import Any

from pydantic import BaseModel, Field


# ---------------------------------------------------------------------------
# Categories - §5.2, §13.1: [{id,slug,name,name_en,icon,color,sort_order,config,is_enabled}]
# ---------------------------------------------------------------------------
class CategoryOut(BaseModel):
    id: int
    slug: str
    name: str
    name_en: str | None = None
    icon: str
    color: str
    sort_order: int
    config: dict[str, Any] = Field(default_factory=dict)
    is_enabled: bool

    model_config = {"from_attributes": True}


# ---------------------------------------------------------------------------
# POIs - GeoJSON FeatureCollection (§10: dynamic GeoJSON via GET /pois?bbox=)
# ---------------------------------------------------------------------------
class PoiProperties(BaseModel):
    id: int
    slug: str | None = None
    name: str
    alt_names: list[str] | None = None
    description: str | None = None
    category_id: int
    category_slug: str
    source: str
    confidence: str
    status: str
    metadata: dict[str, Any] = Field(default_factory=dict, alias="metadata_")
    accuracy_m: float | None = None
    distance_m: float | None = None

    model_config = {"from_attributes": True, "populate_by_name": True}


class PoiGeometry(BaseModel):
    type: str = "Point"
    coordinates: list[float]  # [lon, lat]


class PoiFeature(BaseModel):
    type: str = "Feature"
    geometry: PoiGeometry
    properties: PoiProperties
    id: int | None = None


class PoiFeatureCollection(BaseModel):
    type: str = "FeatureCollection"
    features: list[PoiFeature]
    total: int
    limit: int
    offset: int
