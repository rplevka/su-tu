"""Validation extension point — strategy pattern (§8.3, §11)."""

from typing import Protocol


class GpsFix(Protocol):
    lat: float
    lon: float
    accuracy: float
    timestamp: str


class ValidationResult(Protocol):
    ok: bool
    code: str
    distance_m: float | None


class ValidationStrategy(Protocol):
    def validate(self, fix, poi, cat) -> ValidationResult: ...


# TODO: implement ProximityStrategy as first strategy for all categories v1
# strategies: dict[str, ValidationStrategy] = {"proximity": ProximityStrategy}
# v2: "photo": PhotoStrategy, "quiz": QuizStrategy
