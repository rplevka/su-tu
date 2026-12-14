"""Users schemas - §13.1 GET/PATCH /me + §4 stats."""

from datetime import datetime

from pydantic import BaseModel, Field


class UserMeResponse(BaseModel):
    id: int
    email: str
    display_name: str
    role: str
    created_at: datetime | None
    is_active: bool
    avatar_updated_at: datetime | None = None

    model_config = {"from_attributes": True}


class AvatarUploadRequest(BaseModel):
    image_base64: str = Field(..., min_length=32, max_length=1_500_000)
    mime: str = Field(..., pattern=r"^image/(jpeg|png|webp)$")


class PatchMeRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=100)

    # strip whitespace
    model_config = {"str_strip_whitespace": True}


class ByCategoryStat(BaseModel):
    category_id: int
    slug: str
    name: str
    name_en: str | None = None
    icon: str
    color: str
    total: int
    total_in_category: int
    collected: int
    completion_pct: float


class MeStatsResponse(BaseModel):
    total: int
    total_collected: int
    collected: int
    total_pois: int
    total_published: int
    completion_pct: float
    completion: float
    by_category: list[ByCategoryStat]
