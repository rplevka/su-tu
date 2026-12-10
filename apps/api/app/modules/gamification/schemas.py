"""Gamification response schemas - points breakdown (§14 DDL, §5.3 config)."""

from datetime import datetime
from typing import Any

from pydantic import AliasChoices, BaseModel, ConfigDict, Field


class PointsBreakdownResponse(BaseModel):
    """Awarded points split by kind; the three awarded fields sum to the total."""

    base_points: int
    difficulty: float
    base_value: int
    base_awarded: int
    discovery_bonus: int
    revisit_awarded: int


class PointEventResponse(BaseModel):
    """One append-only ledger row, reversals included."""

    id: int
    kind: str
    points: int
    poi_id: int | None = None
    visit_id: int | None = None
    reverses_event_id: int | None = None
    created_at: datetime
    metadata: dict[str, Any] = Field(
        default_factory=dict,
        validation_alias=AliasChoices("metadata", "metadata_"),
    )

    model_config = ConfigDict(from_attributes=True)
