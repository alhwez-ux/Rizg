"""Bounded self-calibration for the T-1 expected-ratio weights.

A completed session is compared with the list saved from the prior close.
Weights move only when that list contains both a name that actually moved
and a name that did not, and each weight stays inside a fixed band around
its base so the 75% confidence scale remains intact.
"""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any, Mapping

FACTORS = ("clv", "rvol", "vcp", "proximity", "fundamental")
BASE_WEIGHTS = {
    "clv": 30.0,
    "rvol": 25.0,
    "vcp": 20.0,
    "proximity": 15.0,
    "fundamental": 10.0,
}
BAND_LOW = 0.70
BAND_HIGH = 1.35
STEP = 1.5
WIN_CHANGE = 2.0
MISS_CHANGE = 0.0
_DEFAULT_PATH = Path("data/expected_ratio_calibration.json")
_GUARD = threading.RLock()


def load_weights(path: Path | None = None) -> dict[str, float]:
    state = _read(path)
    stored = state.get("weights") if isinstance(state, dict) else None
    if not isinstance(stored, Mapping):
        return dict(BASE_WEIGHTS)
    raw = {factor: _number(stored.get(factor)) for factor in FACTORS}
    if any(value is None for value in raw.values()):
        return dict(BASE_WEIGHTS)
    return _fit({factor: float(raw[factor] or 0.0) for factor in FACTORS})


def learn(
    rows: list[Mapping[str, Any]] | tuple[Mapping[str, Any], ...],
    outcomes: Mapping[str, float],
    *,
    outcome_session: str,
    path: Path | None = None,
) -> dict[str, float] | None:
    """Nudge weights from one resolved session. None when the sample is too thin."""

    day = str(outcome_session or "")[:10]
    if len(day) < 10:
        return None
    with _GUARD:
        state = _read(path)
        if str(state.get("learned_through") or "")[:10] == day:
            return load_weights(path)
        comparable: list[tuple[Mapping[str, Any], int]] = []
        for row in rows:
            if not isinstance(row, Mapping):
                continue
            symbol = str(row.get("symbol") or "").strip().upper()
            factors = row.get("factors")
            change = outcomes.get(symbol)
            if not symbol or not isinstance(factors, Mapping) or change is None:
                continue
            if change >= WIN_CHANGE:
                comparable.append((factors, 1))
            elif change <= MISS_CHANGE:
                comparable.append((factors, 0))
        wins = [factors for factors, flag in comparable if flag == 1]
        misses = [factors for factors, flag in comparable if flag == 0]
        if len(wins) < 1 or len(misses) < 1:
            return None
        current = load_weights(path)
        nudged = dict(current)
        for factor in FACTORS:
            edge = _mean(wins, factor) - _mean(misses, factor)
            edge = max(-1.0, min(1.0, edge))
            nudged[factor] = current[factor] + edge * STEP
        fitted = _fit(nudged)
        _write({"learned_through": day, "weights": fitted}, path)
        return fitted


def _mean(rows: list[Mapping[str, Any]], factor: str) -> float:
    values = [_number(row.get(factor)) or 0.0 for row in rows]
    return sum(values) / len(values)


def _fit(weights: Mapping[str, float]) -> dict[str, float]:
    values = {factor: float(weights.get(factor) or BASE_WEIGHTS[factor]) for factor in FACTORS}
    for _ in range(4):
        for factor, base in BASE_WEIGHTS.items():
            values[factor] = min(base * BAND_HIGH, max(base * BAND_LOW, values[factor]))
        gap = 100.0 - sum(values.values())
        if abs(gap) < 0.05:
            break
        free = [
            factor
            for factor, base in BASE_WEIGHTS.items()
            if base * BAND_LOW + 0.05 < values[factor] < base * BAND_HIGH - 0.05
        ]
        if not free:
            break
        share = gap / len(free)
        for factor in free:
            values[factor] += share
    return {factor: round(values[factor], 2) for factor in FACTORS}


def _read(path: Path | None) -> dict[str, Any]:
    target = path or _DEFAULT_PATH
    try:
        payload = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _write(payload: Mapping[str, Any], path: Path | None) -> None:
    target = path or _DEFAULT_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(dict(payload), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or abs(number) == float("inf"):
        return None
    return number
