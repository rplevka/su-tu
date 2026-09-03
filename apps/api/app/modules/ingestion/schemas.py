"""Admin schemas - staging review, POI edit, category config (§6.4, §13.1, §5.2)."""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class IngestRunRequest(BaseModel):
    """POST /admin/ingest/run per §6.4 §13.1.

    Same pipeline as etl.ingest CLI: optional limit, source filter,
    fixture path (default etl/fixtures/sample.json), dry_run flag
    (default false means apply). Invalid limit or source yields 422.
    """

    model_config = ConfigDict(populate_by_name=True)

    limit: int | None = Field(None, ge=1, le=100, description="limit fixture records")
    source: Literal["dibavod", "osm", "csgs", "all"] = Field(
        "all", description="filter fixture by source"
    )
    fixture: str | None = Field(
        None, max_length=500, description="fixture path, default etl/fixtures/sample.json"
    )
    dry_run: bool = Field(
        False, alias="dry-run", description="dry-run builds diff without DB write"
    )


class StagingPatchRequest(BaseModel):
    """PATCH /admin/staging/{id} per §13.1.

    action approve inserts into pois, reject sets rejected, move updates staging geom.
    """

    action: Literal["approve", "reject", "move"] = Field(
        ..., description="approve inserts pois, reject sets rejected, move updates geom"
    )
    lon: float | None = Field(None, ge=-180, le=180, description="longitude WGS84 §8.5")
    lat: float | None = Field(None, ge=-90, le=90, description="latitude WGS84 §8.5")
    metadata: dict[str, Any] | None = Field(None, description="metadata override")
    reason: str | None = Field(None, max_length=1000, description="reject reason")


class PoiAdminPatchRequest(BaseModel):
    """PATCH /admin/pois/{id} per §13.1 - move pin, hide, edit metadata.

    Keeps visits intact per §5.4 (no visit delete, only poi geom/status/metadata).
    """

    lon: float | None = Field(None, ge=-180, le=180, description="move pin lon §8.5")
    lat: float | None = Field(None, ge=-90, le=90, description="move pin lat §8.5")
    status: str | None = Field(None, description="published or hidden")
    metadata: dict[str, Any] | None = Field(None, description="metadata replacement")
    name: str | None = Field(None, min_length=1, max_length=500, description="poi name")


class CategoryAdminPatchRequest(BaseModel):
    """PATCH /admin/categories/{slug} per §5.2 - edit config without migration."""

    config: dict[str, Any] = Field(..., description="config patch merged into existing")
