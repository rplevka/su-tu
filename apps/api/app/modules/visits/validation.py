"""Validation extension point - strategy pattern (§8.3, §11.1, §5.2)."""

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol

DEFAULT_OFFLINE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60


@dataclass
class GpsFix:
    lat: float
    lon: float
    accuracy: float
    timestamp: datetime
    # Hardening v1 plumbing per §11.3 (additive, default-allow).
    is_mock: bool = False
    speed_mps: float | None = None
    # Offline queue replay per §9.5: captured earlier, synced later.
    offline: bool = False


@dataclass
class ValidationResult:
    ok: bool
    code: str  # OK | TOO_FAR | BAD_ACCURACY | STALE_FIX | INVALID_GPS | MOCK_LOCATION | TOO_FAST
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


def _config_value(cfg: dict[str, Any], key: str, default: Any = None) -> Any:
    """Read hardening flag from categories.config per §5.2.

    Checks top-level key first, then nested validation_config dict.
    Returns default when missing. Keeps strategy pluggable per §8.3.
    """
    if key in cfg:
        return cfg.get(key, default)
    vc = cfg.get("validation_config")
    if isinstance(vc, dict) and key in vc:
        return vc.get(key, default)
    return default


def resolve_reject_mock(cfg: dict[str, Any]) -> bool:
    """Return reject_mock flag, default False (default-allow per §11.3)."""
    raw = _config_value(cfg, "reject_mock", False)
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, (int, float)):
        return bool(raw)
    if isinstance(raw, str):
        return raw.strip().lower() in ("1", "true", "yes", "on")
    return False


def resolve_max_speed_mps(cfg: dict[str, Any]) -> float | None:
    """Return max_speed_mps flag, default None (disabled per §11.3)."""
    raw = _config_value(cfg, "max_speed_mps", None)
    if raw is None:
        return None
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return None
    if val < 0:
        return None
    return val


class ProximityStrategy:
    """v1 honest-hiker proximity check plus §11.3 hardening plumbing.

    Honest path per §11.1 (server ST_Distance, soutok 50m, pramen 30m,
    accuracy 50m, age 300s) is unchanged when hardening flags are off.
    Hardening per §11.3 is additive and default-allow:
      - reject_mock (bool, default False): when True and fix.is_mock,
        return MOCK_LOCATION.
      - max_speed_mps (float or None, default None): when set and
        fix.speed_mps exceeds it, return TOO_FAST.
    Strategy stays pluggable per §8.3.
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

        # soutok 50, pramen 30 per §11.1 - category.config holds it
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
        offline_max_age = cfg.get("offline_max_age_seconds", DEFAULT_OFFLINE_MAX_AGE_SECONDS)
        try:
            offline_max_age = max(0.0, float(offline_max_age))
        except (TypeError, ValueError):
            offline_max_age = float(DEFAULT_OFFLINE_MAX_AGE_SECONDS)

        # Ensure now is UTC aware
        if now.tzinfo is None:
            now = now.replace(tzinfo=UTC)
        fix_ts = fix.timestamp
        if fix_ts.tzinfo is None:
            fix_ts = fix_ts.replace(tzinfo=UTC)

        # 1) Accuracy check - BEFORE distance per UX (§11.2 poor GPS)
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
                detail=(f"accuracy {acc:.1f}m exceeds limit {float(max_accuracy):.1f}m"),
                distance_m=distance_m,
            )

        # 2) Staleness check. Offline replays may be older, but future
        # timestamps stay bounded by the normal online max age.
        age_seconds = (now - fix_ts).total_seconds()
        if bool(getattr(fix, "offline", False)):
            if age_seconds < -float(max_age) or age_seconds > offline_max_age:
                return ValidationResult(
                    ok=False,
                    code="STALE_FIX",
                    title="Stale GPS fix",
                    detail=(
                        f"offline fix timestamp {fix_ts.isoformat()} is "
                        f"{age_seconds:.0f}s from server time {now.isoformat()}, "
                        f"max offline {offline_max_age:.0f}s"
                    ),
                    distance_m=distance_m,
                )
        elif abs(age_seconds) > float(max_age):
            return ValidationResult(
                ok=False,
                code="STALE_FIX",
                title="Stale GPS fix",
                detail=(
                    f"fix timestamp {fix_ts.isoformat()} is {abs(age_seconds):.0f}s "
                    f"away from server time {now.isoformat()}, "
                    f"max {float(max_age):.0f}s"
                ),
                distance_m=distance_m,
            )

        # 3) Mock provider check per §11.3 (default-allow, only when enabled)
        if resolve_reject_mock(cfg) and bool(getattr(fix, "is_mock", False)):
            return ValidationResult(
                ok=False,
                code="MOCK_LOCATION",
                title="Mock location",
                detail="mock location rejected for this category",
                distance_m=distance_m,
            )

        # 4) Speed check per §11.3 (default-allow, only when max configured)
        max_speed = resolve_max_speed_mps(cfg)
        if max_speed is not None:
            speed = getattr(fix, "speed_mps", None)
            if speed is not None:
                try:
                    speed_f = float(speed)
                except (TypeError, ValueError):
                    speed_f = None
                if speed_f is not None and speed_f > float(max_speed):
                    return ValidationResult(
                        ok=False,
                        code="TOO_FAST",
                        title="Too fast",
                        detail=(f"speed {speed_f:.1f}m/s exceeds limit {float(max_speed):.1f}m/s"),
                        distance_m=distance_m,
                    )

        # 5) Distance check - ST_Distance already computed server-side per §8.5 no trust client
        # Soft allowance for poor GPS in forests and valleys: effective radius
        # is default_radius_m plus min(accuracy, 30). Accuracy above
        # max_accuracy_m is still rejected above.
        effective_radius = float(default_radius) + min(float(acc), 30.0)
        if distance_m > effective_radius:
            return ValidationResult(
                ok=False,
                code="TOO_FAR",
                title="Too far from POI",
                detail=(
                    f"{distance_m:.1f}m away, need within {effective_radius:.1f}m "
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


# Strategy dispatch - §5.2 taxonomy data-driven: category.validation_config.strategy
# v1 only proximity, but keep extensible
proximity_strategy = ProximityStrategy()

strategies: dict[str, ValidationStrategy] = {
    "proximity": proximity_strategy,  # v1 for all categories per §8.3
    # v2: "photo": PhotoStrategy, "quiz": QuizStrategy
}


def get_strategy(category: Any) -> ValidationStrategy:
    """Resolve strategy from category.config.strategy - defaults to proximity."""
    cfg: dict[str, Any] = {}
    if hasattr(category, "config") and isinstance(category.config, dict):
        cfg = category.config
    # support both top-level "strategy" and nested "validation_config.strategy"
    strat_key: str | None = cfg.get("strategy")
    if strat_key is None:
        vc = cfg.get("validation_config")
        if isinstance(vc, dict):
            strat_key = vc.get("strategy")
    if strat_key is None:
        # No explicit strategy - default proximity per §8.3 / §11
        return proximity_strategy
    strat = strategies.get(strat_key)
    if strat is None:
        # Unknown strategy - fallback to proximity for safety
        return proximity_strategy
    return strat
