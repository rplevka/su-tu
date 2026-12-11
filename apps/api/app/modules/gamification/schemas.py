"""Gamification response schemas - points breakdown, leaderboard (§14 DDL, §5.3 config)."""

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
    poi_name: str | None = None
    visit_id: int | None = None
    reverses_event_id: int | None = None
    created_at: datetime
    metadata: dict[str, Any] = Field(
        default_factory=dict,
        validation_alias=AliasChoices("metadata", "metadata_"),
    )

    model_config = ConfigDict(from_attributes=True)


class PointEventListResponse(BaseModel):
    """One page of a user's points history."""

    items: list[PointEventResponse]
    total: int
    limit: int
    offset: int


class LeaderboardRowResponse(BaseModel):
    """One ranked user, with visit coverage for the same period and category."""

    user_id: int
    display_name: str
    points: int
    rank: int | None
    poi_count: int
    first_finds: int


class LeaderboardResponse(BaseModel):
    """One page of the public leaderboard."""

    items: list[LeaderboardRowResponse]
    total: int
    limit: int
    offset: int
    period: str
