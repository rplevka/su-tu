from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict


class PhotoResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    visit_id: str
    filename: str
    original_filename: str
    file_path: str
    file_size: int
    created_at: datetime
