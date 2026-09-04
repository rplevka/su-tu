"""Soft proximity allowance unit tests - poor GPS in forests and valleys.

Pure unit coverage for ProximityStrategy.validate with mocked POI plus
category objects. No DB, no network, no Redis.
"""

from datetime import UTC, datetime
from types import SimpleNamespace

from app.modules.visits.validation import GpsFix, ProximityStrategy


def _fix(accuracy: float) -> GpsFix:
    return GpsFix(
        lat=49.9942,
        lon=14.3571,
        accuracy=accuracy,
        timestamp=datetime.now(UTC),
        is_mock=False,
        speed_mps=None,
    )


def _category(slug: str, config: dict | None = None):  # type: ignore[type-arg]
    cfg: dict = {} if config is None else dict(config)  # type: ignore[type-arg]
    return SimpleNamespace(slug=slug, config=cfg)


def _poi() -> SimpleNamespace:
    return SimpleNamespace(id=1)


def _now() -> datetime:
    return datetime.now(UTC)


def test_soutok_60m_accuracy_20_succeeds() -> None:
    strat = ProximityStrategy()
    result = strat.validate(_fix(20), _poi(), _category("soutok"), 60.0, _now())
    assert result.ok is True
    assert result.code == "OK"


def test_pramen_40m_accuracy_20_succeeds() -> None:
    strat = ProximityStrategy()
    result = strat.validate(_fix(20), _poi(), _category("pramen"), 40.0, _now())
    assert result.ok is True
    assert result.code == "OK"


def test_100m_accuracy_20_still_too_far() -> None:
    strat = ProximityStrategy()
    result = strat.validate(_fix(20), _poi(), _category("soutok"), 100.0, _now())
    assert result.ok is False
    assert result.code == "TOO_FAR"


def test_accuracy_80_still_bad_accuracy() -> None:
    strat = ProximityStrategy()
    result = strat.validate(_fix(80), _poi(), _category("soutok"), 10.0, _now())
    assert result.ok is False
    assert result.code == "BAD_ACCURACY"


def test_allowance_capped_at_30m() -> None:
    strat = ProximityStrategy()
    # soutok 50 + min(50, 30) = 80, so 85m must still be TOO_FAR
    result = strat.validate(_fix(50), _poi(), _category("soutok"), 85.0, _now())
    assert result.ok is False
    assert result.code == "TOO_FAR"


def test_unknown_slug_fallback_50m_plus_allowance() -> None:
    strat = ProximityStrategy()
    # unknown slug fallback 50 + 20 = 70, so 60m succeeds
    result = strat.validate(_fix(20), _poi(), _category("unknown-slug"), 60.0, _now())
    assert result.ok is True
    assert result.code == "OK"
