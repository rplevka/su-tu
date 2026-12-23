"""Gamification response schemas - points breakdown, leaderboard (§14 DDL, §5.3 config)."""

from datetime import datetime
from typing import Any, Literal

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


AchievementKind = Literal[
    "river_completion", "top_collector", "region_top", "poi_podium", "activity"
]


class RiverAchievementResponse(BaseModel):
    """One curated river badge with the caller's completion progress."""

    key: str
    name: str
    name_en: str
    landmark: str
    landmark_en: str
    image_url: str
    collected: int
    total: int
    earned: bool
    earned_pct: int = 0
    earned_at: datetime | None = None


class ActivityAchievementResponse(BaseModel):
    """One DB-defined activity, visit, or streak badge with caller progress."""

    key: str
    group_key: str
    name: str
    name_en: str
    description: str | None = None
    description_en: str | None = None
    image_url: str
    metric: str
    value: int
    target: int
    earned: bool
    earned_pct: int = 0
    earned_at: datetime | None = None


class EarnedAchievementResponse(BaseModel):
    """One badge currently held by the caller."""

    key: str
    kind: AchievementKind
    name: str
    name_en: str
    image_url: str
    earned_at: datetime | None = None
    tier: int | None = None
    poi_id: int | None = None
    poi_name: str | None = None
    region: str | None = None
    points: int | None = None
    collected: int | None = None
    total: int | None = None


class AchievementSummaryResponse(BaseModel):
    """Counts for the profile achievements card header."""

    total_earned: int
    river_badges: int
    rivers_completed: int
    rivers_total: int
    podium_badges: int
    top_collector: bool
    region_top: list[str]


class AchievementsMeResponse(BaseModel):
    """Profile achievements payload: earned badges plus river and activity progress."""

    earned: list[EarnedAchievementResponse]
    rivers: list[RiverAchievementResponse]
    activities: list[ActivityAchievementResponse] = Field(default_factory=list)
    summary: AchievementSummaryResponse
