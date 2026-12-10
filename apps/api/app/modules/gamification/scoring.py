"""Pure scoring rules for visits - no IO, no ORM (§5.3 config, §14 DDL).

Callers pass POI metadata in and persist the resulting breakdown. Difficulty
scales base points by elevation when known, and falls back to the Strahler
stream order otherwise.
"""

from dataclasses import dataclass

MAX_DIFFICULTY = 2.0
MAX_STRAHLER_DIFFICULTY = 1.6
STRAHLER_STEP = 0.08
DISCOVERY_RANKS = 10
DISCOVERY_BASE = 110
DISCOVERY_STEP = 10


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
