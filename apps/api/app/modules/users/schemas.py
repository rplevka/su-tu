"""Users schemas — §13.1 GET/PATCH /me."""

from datetime import datetime

from pydantic import BaseModel, Field


class UserMeResponse(BaseModel):
    id: int
    email: str
    display_name: str
    role: str
    created_at: datetime | None
    is_active: bool

    model_config = {"from_attributes": True}


class PatchMeRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=100)

    # strip whitespace
    model_config = {"str_strip_whitespace": True}
