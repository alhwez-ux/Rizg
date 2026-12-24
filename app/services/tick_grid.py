"""Tadawul price grid: <25 → 0.01, <50 → 0.02, <100 → 0.05, ≥100 → 0.10."""

from __future__ import annotations

import math

_EPS = 1e-6


def tick_size(price: float) -> float:
    if price < 25:
        return 0.01
    if price < 50:
        return 0.02
    if price < 100:
        return 0.05
    return 0.10


def _snap(units: float, step: float) -> float:
    return round(units * step, 2)


def tick_round(value: float) -> float:
    """Nearest valid price."""

    step = tick_size(value)
    return _snap(round(value / step), step)


def tick_floor(value: float) -> float:
    """Highest valid price at or below `value`; used for targets so the level is fillable."""

    step = tick_size(value)
    return _snap(math.floor(value / step + _EPS), step)


def tick_ceil(value: float) -> float:
    """Lowest valid price at or above `value`; keeps a minimum reward multiple after snapping."""

    step = tick_size(value)
    return _snap(math.ceil(value / step - _EPS), step)


def tick_below(level: float) -> float:
    """First valid price strictly under `level`; a stop one tick beneath a swept low."""

    step = tick_size(level * (1 - 1e-9))
    return _snap(math.ceil(level / step - _EPS) - 1, step)
