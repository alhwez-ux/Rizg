"""Proactive 10-year TASI cycle outlook.

This reading does not call the index-alert classifier and does not change
the live index quote, correction states, or the 4-billion liquidity rule.
"""

from __future__ import annotations

import json
import logging
import math
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.services.tasi_clock import TASI_TZ

logger = logging.getLogger(__name__)

_CACHE_SECONDS = 6 * 60 * 60
_MIN_POINTS = 12
_DECADE_YEARS = 9.0
_DATA_ROOTS = (
    Path(__file__).resolve().parents[2] / "data",
    Path("data"),
)

_bars_cache: tuple[float, list[dict[str, Any]]] | None = None


def forecast_index(rows: Any, *, live_value: float | None = None) -> dict[str, Any]:
    """Cycle, momentum, liquidity, extension, and volatility. Partial history stays cautious."""

    points = _points(rows)
    if len(points) < _MIN_POINTS:
        return _fallback(len(points))
    closes = [point["close"] for point in points]
    last = _positive(live_value) or closes[-1]
    low = min(min(closes), last)
    high = max(max(closes), last)
    span = high - low
    position = 0.5 if span <= 0 else (last - low) / span
    years = _span_years(points[0]["date"], points[-1]["date"])
    coverage = "decade" if years >= _DECADE_YEARS else "partial"

    back = closes[-7] if len(closes) >= 7 else closes[0]
    momentum = (last / back - 1.0) if back > 0 else 0.0
    liquidity = _liquidity_ratio(points)
    mean = sum(closes) / len(closes)
    deviation = _stdev(closes)
    extension = 0.0 if deviation <= 0 else (last - mean) / deviation
    volatility = _volatility_ratio(closes)

    cycle_score = _clamp((0.5 - position) / 0.5)
    momentum_score = _clamp(momentum / 0.12)
    liquidity_score = 0.0 if liquidity is None else _clamp((liquidity - 1.0) / 0.35)
    extension_score = _clamp(-extension / 1.5)
    volatility_score = _clamp(1.0 - volatility)
    score = (
        0.30 * cycle_score
        + 0.25 * momentum_score
        + 0.20 * liquidity_score
        + 0.15 * extension_score
        + 0.10 * volatility_score
    )

    if score >= 0.18:
        direction = "up"
    elif score <= -0.18:
        direction = "down"
    else:
        direction = "flat"

    overextended = position >= 0.82 or extension >= 1.35
    liquidity_weak = liquidity is not None and liquidity < 0.85
    pullback_pressure = momentum < -0.04 and position > 0.55
    if overextended or pullback_pressure or direction == "down" or (liquidity_weak and momentum <= 0):
        stance = "caution"
    elif direction == "up" and coverage == "decade" and not liquidity_weak:
        stance = "opportunity"
    else:
        stance = "balance"

    caution_level = high if overextended else mean + deviation * 0.5
    upside = last + max(0.0, (high - last) * 0.5)
    support = max(low, mean - deviation)
    return {
        "success": True,
        "direction": direction,
        "stance": stance,
        "coverage": coverage,
        "years": round(years, 2),
        "points": len(points),
        "score": round(score, 4),
        "position": round(position, 4),
        "momentum": round(momentum, 4),
        "liquidity_ratio": None if liquidity is None else round(liquidity, 4),
        "extension": round(extension, 4),
        "volatility_ratio": round(volatility, 4),
        "last": _px(last),
        "support": _px(support),
        "upside": _px(min(high, upside)),
        "caution_level": _px(min(high, max(last, caution_level)) if overextended else caution_level),
        "low": _px(low),
        "high": _px(high),
    }


def build_tasi_forecast(*, fetcher: Any = None, live_value: float | None = None) -> dict[str, Any]:
    """Load the monthly decade, then read the cached live print without refreshing it."""

    bars = cached_monthly_bars(fetcher=fetcher)
    quote = live_value
    if quote is None:
        try:
            from app.services.tasi_index import current_tasi_index, quote_from_local_bridge

            current = current_tasi_index() or quote_from_local_bridge() or {}
            quote = _positive(current.get("value"))
        except Exception:
            quote = None
    if not bars or _positive(quote) is None:
        return _fallback(len(_points(bars)))
    return forecast_index(bars, live_value=_positive(quote))


def cached_monthly_bars(*, fetcher: Any = None) -> list[dict[str, Any]]:
    global _bars_cache
    now = time.monotonic()
    if fetcher is None and _bars_cache and now - _bars_cache[0] < _CACHE_SECONDS:
        return list(_bars_cache[1])
    load = fetcher or _local_monthly_bars
    try:
        bars = list(load() or [])
    except Exception:
        logger.warning("TASI decade history unavailable", exc_info=True)
        return list(_bars_cache[1]) if _bars_cache else []
    if bars and fetcher is None:
        _bars_cache = (now, bars)
    return bars


def parse_monthly_chart(payload: Any) -> list[dict[str, Any]]:
    result = ((payload.get("chart") or {}).get("result") or [None])[0] if isinstance(payload, dict) else None
    if not isinstance(result, dict):
        return []
    stamps = result.get("timestamp")
    quote = ((result.get("indicators") or {}).get("quote") or [None])[0]
    closes = quote.get("close") if isinstance(quote, dict) else None
    volumes = quote.get("volume") if isinstance(quote, dict) else None
    if not isinstance(stamps, list) or not isinstance(closes, list):
        return []
    folded: dict[str, dict[str, Any]] = {}
    for index, stamp in enumerate(stamps):
        close = _positive(closes[index] if index < len(closes) else None)
        if close is None:
            continue
        try:
            moment = datetime.fromtimestamp(float(stamp), tz=timezone.utc).astimezone(TASI_TZ)
        except (TypeError, ValueError, OSError):
            continue
        month = moment.date().replace(day=1).isoformat()
        volume = _num(volumes[index]) if isinstance(volumes, list) and index < len(volumes) else None
        if volume is None or volume < 0:
            volume = None
        folded[month] = {"date": month, "close": close, "volume": volume}
    rows = list(folded.values())
    rows.sort(key=lambda row: row["date"])
    return rows


def _download_monthly_bars() -> list[dict[str, Any]]:
    """Yahoo monthly download stays off. TickChart daily closes are folded locally."""

    return _local_monthly_bars()


def _local_monthly_bars() -> list[dict[str, Any]]:
    folded: dict[str, dict[str, Any]] = {}
    for bar in _local_tasi_daily_bars():
        day = str(bar.get("date") or "")[:10]
        close = _positive(bar.get("close"))
        if len(day) < 10 or close is None:
            continue
        month = f"{day[:7]}-01"
        volume = _num(bar.get("volume"))
        folded[month] = {
            "date": month,
            "close": close,
            "volume": None if volume is None or volume < 0 else volume,
        }
    rows = list(folded.values())
    rows.sort(key=lambda row: row["date"])
    return rows


def _local_tasi_daily_bars() -> list[dict[str, Any]]:
    for root in _DATA_ROOTS:
        cache_path = root / "ohlc_cache" / "TASI.json"
        try:
            payload = json.loads(cache_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            payload = None
        rows = payload.get("bars") if isinstance(payload, dict) else None
        if isinstance(rows, list) and rows:
            return [dict(row) for row in rows if isinstance(row, dict)]
        daily_path = root / "tickchart_daily.json"
        try:
            daily = json.loads(daily_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        book = daily.get("bars") if isinstance(daily, dict) else None
        rows = book.get("TASI") if isinstance(book, dict) else None
        if isinstance(rows, list) and rows:
            return [dict(row) for row in rows if isinstance(row, dict)]
    return []


def _fallback(points: int) -> dict[str, Any]:
    return {
        "success": True,
        "direction": "flat",
        "stance": "caution",
        "coverage": "none",
        "years": 0.0,
        "points": points,
        "score": 0.0,
        "position": None,
        "momentum": None,
        "liquidity_ratio": None,
        "extension": None,
        "volatility_ratio": None,
        "last": None,
        "support": None,
        "upside": None,
        "caution_level": None,
        "low": None,
        "high": None,
    }


def _points(rows: Any) -> list[dict[str, Any]]:
    if not isinstance(rows, list):
        return []
    clean: list[dict[str, Any]] = []
    for item in rows:
        if not isinstance(item, dict):
            continue
        close = _positive(item.get("close"))
        day = str(item.get("date") or "")[:10]
        if close is None or len(day) < 10:
            continue
        volume = _num(item.get("volume"))
        clean.append({"date": day, "close": close, "volume": None if volume is None or volume < 0 else volume})
    clean.sort(key=lambda row: row["date"])
    return clean


def _liquidity_ratio(points: list[dict[str, Any]]) -> float | None:
    volumes = [point["volume"] for point in points if isinstance(point.get("volume"), (int, float)) and point["volume"] > 0]
    if len(volumes) < 6:
        return None
    recent = volumes[-3:]
    base = volumes[-12:] if len(volumes) >= 12 else volumes
    base_mean = sum(base) / len(base)
    if base_mean <= 0:
        return None
    return (sum(recent) / len(recent)) / base_mean


def _volatility_ratio(closes: list[float]) -> float:
    returns = [closes[index] / closes[index - 1] - 1.0 for index in range(1, len(closes)) if closes[index - 1] > 0]
    if len(returns) < 4:
        return 1.0
    full = _stdev(returns)
    if full <= 0:
        return 1.0
    window = returns[-12:] if len(returns) >= 12 else returns
    return _stdev(window) / full


def _span_years(start: str, end: str) -> float:
    try:
        opened = datetime.fromisoformat(start).date()
        closed = datetime.fromisoformat(end).date()
    except ValueError:
        return 0.0
    return max(0.0, (closed - opened).days / 365.25)


def _stdev(values: list[float]) -> float:
    if len(values) < 2:
        return 0.0
    mean = sum(values) / len(values)
    variance = sum((value - mean) ** 2 for value in values) / len(values)
    return math.sqrt(variance)


def _clamp(value: float, low: float = -1.0, high: float = 1.0) -> float:
    return max(low, min(high, value))


def _px(value: float) -> float:
    return round(float(value) + 1e-9, 2)


def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number in (float("inf"), float("-inf")):
        return None
    return number


def _positive(value: Any) -> float | None:
    number = _num(value)
    if number is None or number <= 0:
        return None
    return number
