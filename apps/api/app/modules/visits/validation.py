"""Validation extension point — strategy pattern (§8.3, §11.1, §5.2)."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol


@dataclass
class GpsFix:
    lat: float
    lon: float
    accuracy: float
    timestamp: datetime


@dataclass
class ValidationResult:
    ok: bool
    code: str  # OK | TOO_FAR | BAD_ACCURACY | STALE_FIX | INVALID_GPS
    detail: str
    title: str
    distance_m: float | None = None


class ValidationStrategy(Protocol):
    def validate(
        self,
        fix: GpsFix,
        poi: Any,  # Poi ORM
        category: Any,  # Category ORM
        distance_m: float,
        now: datetime,
    ) -> ValidationResult: ...


class ProximityStrategy:
    """v1 honest-hiker proximity check — §11.1 server computes ST_Distance.

    Conditions (all must pass):
      - ST_Distance(poi.geom, fix) <= category.config.default_radius_m
      - fix.accuracy <= category.config.max_accuracy_m (default 50)
      - abs(now - fix.timestamp) <= category.config.max_age_seconds (default 300)
      - lat/lon ranges already via Pydantic §8.5 but double-check
    """

    def validate(
        self,
        fix: GpsFix,
        poi: Any,
        category: Any,
        distance_m: float,
        now: datetime,
    ) -> ValidationResult:
        # Use category config as source of truth per §5.2, fallback to defaults
        cfg: dict[str, Any] = {}
        if hasattr(category, "config") and isinstance(category.config, dict):
            cfg = category.config

        # soutok 50, pramen 30 per §11.1 — category.config holds it
        default_radius = cfg.get("default_radius_m")
        if default_radius is None:
            # fallback by slug
            slug = getattr(category, "slug", "")
            if slug == "soutok":
                default_radius = 50
            elif slug == "pramen":
                default_radius = 30
            else:
                default_radius = 50

        max_accuracy = cfg.get("max_accuracy_m", 50)
        max_age = cfg.get("max_age_seconds", 300)

        # Ensure now is UTC aware
        if now.tzinfo is None:
            now = now.replace(tzinfo=UTC)
        fix_ts = fix.timestamp
        if fix_ts.tzinfo is None:
            fix_ts = fix_ts.replace(tzinfo=UTC)

        # 1) Accuracy check — BEFORE distance per UX (§11.2 poor GPS)
        # Reject fixes reporting high accuracy value (inaccurate)
        try:
            acc = float(fix.accuracy)
        except Exception:
            return ValidationResult(
                ok=False,
                code="BAD_ACCURACY",
                title="Bad GPS accuracy",
                detail="Invalid accuracy value",
                distance_m=distance_m,
            )
        if acc <= 0:
            return ValidationResult(
                ok=False,
                code="BAD_ACCURACY",
                title="Bad GPS accuracy",
                detail=f"accuracy {acc}m must be >0",
                distance_m=distance_m,
            )
        if acc > float(max_accuracy):
            return ValidationResult(
                ok=False,
                code="BAD_ACCURACY",
                title="Bad GPS accuracy",
                detail=(
                    f"accuracy {acc:.1f}m exceeds limit {float(max_accuracy):.1f}m"
                ),
                distance_m=distance_m,
            )

        # 2) Staleness check
        age_seconds = abs((now - fix_ts).total_seconds())
        if age_seconds > float(max_age):
            return ValidationResult(
                ok=False,
                code="STALE_FIX",
                title="Stale GPS fix",
                detail=(
                    f"fix timestamp {fix_ts.isoformat()} is {age_seconds:.0f}s "
                    f"away from server time {now.isoformat()}, "
                    f"max {float(max_age):.0f}s"
                ),
                distance_m=distance_m,
            )

        # 3) Distance check — ST_Distance already computed server-side per §8.5 no trust client
        if distance_m > float(default_radius):
            return ValidationResult(
                ok=False,
                code="TOO_FAR",
                title="Too far from POI",
                detail=(
                    f"{distance_m:.1f}m away, need within {float(default_radius):.1f}m "
                    f"(accuracy {acc:.1f}m)"
                ),
                distance_m=distance_m,
            )

        # All checks passed
        return ValidationResult(
            ok=True,
            code="OK",
            title="OK",
            detail="Within radius, accuracy and age OK",
            distance_m=distance_m,
        )


# Strategy dispatch — §5.2 taxonomy data-driven: category.validation_config.strategy
# v1 only proximity, but keep extensible
proximity_strategy = ProximityStrategy()

strategies: dict[str, ValidationStrategy] = {
    "proximity": proximity_strategy,  # v1 for all categories per §8.3
    # v2: "photo": PhotoStrategy, "quiz": QuizStrategy
}


def get_strategy(category: Any) -> ValidationStrategy:
    """Resolve strategy from category.config.strategy — defaults to proximity."""
    cfg: dict[str, Any] = {}
    if hasattr(category, "config") and isinstance(category.config, dict):
        cfg = category.config
    # support both top-level "strategy" and nested "validation_config.strategy"
    strat_key: str | None = cfg.get("strategy")
    if strat_key is None:
        vc = cfg.get("validation_config")
        if isinstance(vc, dict):
            strat_key = vc.get("strategy")  # type: ignore[assignment]
    if strat_key is None:
        # No explicit strategy — default proximity per §8.3 / §11
        return proximity_strategy
    strat = strategies.get(strat_key)
    if strat is None:
        # Unknown strategy — fallback to proximity for safety
        return proximity_strategy
    return strat
