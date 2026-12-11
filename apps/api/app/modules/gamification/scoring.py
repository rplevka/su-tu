"""Pure scoring rules for visits - no IO, no ORM (§5.3 config, §14 DDL).

Callers pass POI metadata in and persist the resulting breakdown. Difficulty
scales base points by elevation when known, and falls back to the Strahler
stream order otherwise.
"""

from dataclasses import dataclass
from math import isfinite
from typing import Any

MAX_DIFFICULTY = 2.0
MAX_STRAHLER_DIFFICULTY = 1.6
STRAHLER_STEP = 0.08
DISCOVERY_RANKS = 10
DISCOVERY_BASE = 110
DISCOVERY_STEP = 10
DEFAULT_BASE_POINTS = 100


@dataclass(frozen=True)
class PointsBreakdown:
    """Awarded points split by kind. The three awarded fields sum to total."""

    base_points: int
    difficulty: float
    base_value: int
    base_awarded: int
    discovery_bonus: int
    revisit_awarded: int
    total: int
    visit_rank: int | None
    revisit_capped: bool


def difficulty_multiplier(elevation_m: float | None, strahler_order: int | None) -> float:
    """Return the points multiplier, bounded by 2.0.

    Elevation wins when known. Missing elevation falls back to stream order,
    capped at 1.6. No metadata at all yields 1.0.
    """
    if elevation_m is not None:
        elevation_m = max(0.0, elevation_m)
        return min(MAX_DIFFICULTY, 1 + elevation_m / (elevation_m + 1000))
    if strahler_order is not None:
        return min(
            MAX_STRAHLER_DIFFICULTY, 1 + STRAHLER_STEP * max(0, strahler_order - 1)
        )
    return 1.0


def config_int(config: dict[str, Any] | None, key: str, default: int) -> int:
    """Read an integer tunable from category config with a safe fallback."""
    if not config:
        return default
    value = config.get(key, default)
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return default


def clamped_base_points(base_points: int) -> int:
    """Clamp a configured base value so awards never go negative."""
    return max(0, int(base_points))


def clamped_revisit_pct(revisit_pct: int) -> int:
    """Clamp a configured revisit percent to the 0 to 100 range."""
    return max(0, min(100, int(revisit_pct)))


def _optional_float(value: Any) -> float | None:
    """Coerce a metadata value to a finite float; malformed values are unknown."""
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if isfinite(number) else None


def _optional_int(value: Any) -> int | None:
    """Coerce a metadata value to an int; malformed values are unknown."""
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):
        return None


def poi_effort(metadata: dict[str, Any] | None) -> tuple[float | None, int | None]:
    """Parse elevation and stream order from POI metadata.

    Missing or malformed values become None so scoring falls back to the
    next signal instead of raising.
    """
    data = metadata or {}
    return (
        _optional_float(data.get("elevation_m")),
        _optional_int(data.get("strahler_order")),
    )


def first_visit_value(base_points: int, metadata: dict[str, Any] | None) -> int:
    """First-visit value for a POI: base points scaled by its effort."""
    elevation_m, strahler_order = poi_effort(metadata)
    return round(
        clamped_base_points(base_points)
        * difficulty_multiplier(elevation_m, strahler_order)
    )


def rank_bonus_pct(rank: int | None) -> int:
    """Return the first-discovery bonus percent for ranks 1 to 10, else 0."""
    if rank is None or rank < 1 or rank > DISCOVERY_RANKS:
        return 0
    return max(0, DISCOVERY_BASE - DISCOVERY_STEP * rank)


def score_first_visit(
    base_points: int,
    elevation_m: float | None,
    strahler_order: int | None,
    rank: int,
) -> PointsBreakdown:
    """Score a first visit: full base value plus a discovery bonus by rank."""
    base_points = clamped_base_points(base_points)
    difficulty = difficulty_multiplier(elevation_m, strahler_order)
    base_value = round(base_points * difficulty)
    discovery_bonus = round(base_value * rank_bonus_pct(rank) / 100)
    return PointsBreakdown(
        base_points=base_points,
        difficulty=difficulty,
        base_value=base_value,
        base_awarded=base_value,
        discovery_bonus=discovery_bonus,
        revisit_awarded=0,
        total=base_value + discovery_bonus,
        visit_rank=rank,
        revisit_capped=False,
    )


def score_revisit(
    base_points: int,
    elevation_m: float | None,
    strahler_order: int | None,
    revisit_pct: int,
    *,
    capped: bool = False,
) -> PointsBreakdown:
    """Score a revisit: a percent of base value, zero once the yearly cap is hit."""
    base_points = clamped_base_points(base_points)
    revisit_pct = clamped_revisit_pct(revisit_pct)
    difficulty = difficulty_multiplier(elevation_m, strahler_order)
    base_value = round(base_points * difficulty)
    revisit_awarded = 0 if capped else round(base_value * revisit_pct / 100)
    return PointsBreakdown(
        base_points=base_points,
        difficulty=difficulty,
        base_value=base_value,
        base_awarded=0,
        discovery_bonus=0,
        revisit_awarded=revisit_awarded,
        total=revisit_awarded,
        visit_rank=None,
        revisit_capped=capped,
    )
