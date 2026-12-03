"""Thursday-close weekly pick. A name must clear accumulation, a higher low, and a held breakout.

Nothing is published when the week has no stock that meets every pillar.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Mapping

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import (
    classified_status,
    company_name_for,
    is_debt_instrument,
    is_prohibited,
    is_pure,
    shariah_label,
)
from app.services.tasi_clock import POST_CLOSE, now_riyadh, phase_label, session_phase

THURSDAY = 3
MIN_BARS = 16
RVOL_MIN = 1.2
CLV_MIN = 0.55
MAX_EXTENSION = 0.06
STOP_CAP = 0.06
TARGET_CAPS = (0.04, 0.07, 0.10)

EMPTY_MESSAGE = (
    "لا يوجد سهم استوفى شروط هدية رزق لهذا الأسبوع. "
    "المطلوب معاً: تجميع مكتمل، ارتداد من قاع أعلى، واختراق مقاومة ثابت عند إغلاق الخميس."
)
HINT = "تُثبَّت هدية رزق عند إغلاق الخميس بتوقيت الرياض، وتبقى للأسبوع التالي."
DISCLAIMER = "البيانات المعروضة للاستشراف والتحليل فقط، وليست توصية مالية معتمدة للشراء أو البيع."


def reference_thursday(moment: datetime | None = None) -> date:
    """Latest Thursday whose 15:30 close is already final."""

    current = now_riyadh(moment)
    day = current.date()
    while day.weekday() != THURSDAY:
        day -= timedelta(days=1)
    if day == current.date() and current.time().replace(microsecond=0) < POST_CLOSE:
        day -= timedelta(days=7)
    return day


def scan_weekly_gift(
    feed: Any = None,
    *,
    snapshots: list[Mapping[str, Any]] | None = None,
    pure_only: bool = False,
    moment: datetime | None = None,
) -> dict[str, Any]:
    current = now_riyadh(moment)
    thursday = reference_thursday(current)
    phase = session_phase(current)
    best: dict[str, Any] | None = None
    source = snapshots if snapshots is not None else _snapshots_from_feed(feed, thursday)
    for item in source:
        if not isinstance(item, Mapping):
            continue
        scored = _score_snapshot(item, thursday, pure_only=pure_only)
        if scored is None:
            continue
        if best is None or float(scored["score"]) > float(best["score"]):
            best = scored
    pick = None if best is None else {key: value for key, value in best.items() if key != "score"}
    return {
        "success": True,
        "active": True,
        "session_phase": phase,
        "session_label": phase_label(phase),
        "session_date": thursday.isoformat(),
        "hint": HINT,
        "message": "" if pick else EMPTY_MESSAGE,
        "disclaimer": DISCLAIMER,
        "scanned_at": current.isoformat(),
        "pick": pick,
    }


def _score_snapshot(snapshot: Mapping[str, Any], thursday: date, *, pure_only: bool) -> dict[str, Any] | None:
    symbol = str(snapshot.get("symbol") or "").strip().upper()
    name = str(snapshot.get("name") or company_name_for(symbol) or symbol)
    if (
        not symbol
        or not is_tasi_main_symbol(symbol)
        or is_prohibited(symbol)
        or is_debt_instrument(symbol, name)
        or (pure_only and not is_pure(symbol))
    ):
        return None
    listed = company_name_for(symbol)
    if listed and listed != symbol:
        name = listed
    bars = _bars_through(snapshot.get("bars") or snapshot.get("history") or [], thursday)
    if len(bars) < MIN_BARS:
        return None
    today = bars[-1]
    if str(today.get("date") or "")[:10] != thursday.isoformat():
        return None
    close = _positive(today.get("close"))
    high = _positive(today.get("high"))
    low = _positive(today.get("low"))
    volume = _positive(today.get("volume"))
    if close is None or high is None or low is None or volume is None or high < low:
        return None
    prior = bars[:-1]
    rvol = _relative_volume(volume, prior)
    flow = _accumulation(bars)
    if rvol is None or rvol < RVOL_MIN or not flow:
        return None
    clv = (close - low) / (high - low) if high > low else 0.0
    if clv < CLV_MIN:
        return None
    higher_low = _higher_low(prior)
    if higher_low is None or close <= higher_low:
        return None
    resistance = _resistance(prior)
    if resistance is None or close <= resistance:
        return None
    extension = (close - resistance) / resistance
    if extension <= 0 or extension > MAX_EXTENSION:
        return None
    stop, targets = _plan(close, resistance, higher_low)
    if stop is None or targets is None:
        return None
    target_1, target_2, target_3 = targets
    return {
        "score": rvol * 10.0 + flow - extension * 20.0,
        "symbol": symbol,
        "name": name,
        "close_price": round(close, 2),
        "breakout_price": f"{resistance:.2f}",
        "target_1": f"{target_1:.2f}",
        "target_2": f"{target_2:.2f}",
        "target_3": f"{target_3:.2f}",
        "stop_loss": f"{stop:.2f}",
        "accumulation": f"تدفق صاعد مع سيولة {rvol:.1f}× دون تصريف",
        "rebound": f"قاع أعلى عند {higher_low:.2f} والسعر فوقه",
        "breakout": f"إغلاق الخميس فوق المقاومة {resistance:.2f}",
        "shariah_status": classified_status(symbol),
        "shariah_label": shariah_label(symbol),
    }


def _bars_through(rows: Any, thursday: date) -> list[dict[str, Any]]:
    cutoff = thursday.isoformat()
    found: list[dict[str, Any]] = []
    if not isinstance(rows, list):
        return found
    for item in rows:
        if not isinstance(item, Mapping):
            continue
        day = str(item.get("date") or "")[:10]
        close = _positive(item.get("close"))
        if len(day) < 10 or day > cutoff or close is None:
            continue
        found.append(
            {
                "date": day,
                "open": _positive(item.get("open")) or close,
                "high": _positive(item.get("high")) or close,
                "low": _positive(item.get("low")) or close,
                "close": close,
                "volume": _positive(item.get("volume")) or 0.0,
            }
        )
    found.sort(key=lambda row: row["date"])
    collapsed: dict[str, dict[str, Any]] = {}
    for row in found:
        collapsed[str(row["date"])] = row
    return [collapsed[day] for day in sorted(collapsed)]


def _relative_volume(volume: float, prior: list[dict[str, Any]]) -> float | None:
    sample = [bar["volume"] for bar in prior[-20:] if bar["volume"] > 0]
    if len(sample) < 8:
        return None
    average = sum(sample) / len(sample)
    if average <= 0:
        return None
    return volume / average


def _accumulation(bars: list[dict[str, Any]]) -> float | None:
    """Positive when OBV is rising into Thursday and the breakout day itself closed up."""

    series = _obv(bars)
    if len(series) < 6 or series[-1] <= series[-5]:
        return None
    if bars[-1]["close"] <= bars[-2]["close"]:
        return None
    return series[-1] - series[-5]


def _obv(bars: list[dict[str, Any]]) -> list[float]:
    total = 0.0
    previous: float | None = None
    series: list[float] = []
    for bar in bars:
        close = bar["close"]
        if previous is not None:
            if close > previous:
                total += bar["volume"]
            elif close < previous:
                total -= bar["volume"]
        series.append(total)
        previous = close
    return series


def _higher_low(prior: list[dict[str, Any]]) -> float | None:
    lows: list[float] = []
    wing = 2
    for index in range(wing, len(prior) - wing):
        low = prior[index]["low"]
        neighbors = [prior[cursor]["low"] for cursor in range(index - wing, index + wing + 1) if cursor != index]
        if neighbors and all(low < neighbor for neighbor in neighbors):
            lows.append(low)
    if len(lows) < 2 or lows[-1] <= lows[-2]:
        return None
    return lows[-1]


def _resistance(prior: list[dict[str, Any]]) -> float | None:
    highs = [bar["high"] for bar in prior[-15:] if bar["high"] > 0]
    if len(highs) < 8:
        return None
    return max(highs)


def _plan(close: float, breakout: float, higher_low: float) -> tuple[float | None, tuple[float, float, float] | None]:
    structural = [level for level in (breakout * 0.997, higher_low * 0.995) if 0 < level < close]
    if not structural:
        return None, None
    stop = max(structural)
    if close - stop > close * STOP_CAP:
        stop = close * (1 - STOP_CAP)
    if stop >= close:
        stop = close * 0.985
    risk = close - stop
    if risk <= 0:
        return None, None
    targets: list[float] = []
    for step, cap in zip((1.0, 1.7, 2.4), TARGET_CAPS, strict=True):
        raw = close + risk * step
        ceiling = close * (1 + cap)
        price = min(max(raw, close * (1 + cap * 0.65)), ceiling)
        if targets and price <= targets[-1]:
            price = min(ceiling, targets[-1] + close * 0.012)
        if price <= close:
            return None, None
        targets.append(round(price, 2))
    if not (targets[0] < targets[1] < targets[2]):
        return None, None
    return round(stop, 2), (targets[0], targets[1], targets[2])


def _snapshots_from_feed(feed: Any, thursday: date) -> list[dict[str, Any]]:
    if feed is None:
        return []
    rows: list[dict[str, Any]] = []
    for symbol in _symbols(feed):
        bars = _feed_bars(feed, symbol, thursday)
        if bars:
            rows.append({"symbol": symbol, "bars": bars})
    return rows


def _symbols(feed: Any) -> list[str]:
    loader = getattr(feed, "_universe_symbols", None)
    if not callable(loader):
        return []
    try:
        found = loader()
    except Exception:
        return []
    if not isinstance(found, list):
        return []
    return [str(item).strip().upper() for item in found if str(item).strip()]


def _feed_bars(feed: Any, symbol: str, thursday: date) -> list[dict[str, Any]]:
    book = getattr(feed, "_quotes", None)
    history = getattr(book, "close_history", None)
    rows: list[Any] = []
    if callable(history):
        try:
            loaded = history(symbol)
        except Exception:
            loaded = []
        if isinstance(loaded, list):
            rows.extend(loaded)
    getter = getattr(book, "get", None)
    quote: dict[str, Any] = {}
    if callable(getter):
        try:
            loaded_quote = getter(symbol)
        except Exception:
            loaded_quote = None
        if isinstance(loaded_quote, dict):
            quote = loaded_quote
    if str(quote.get("session_date") or "")[:10] == thursday.isoformat():
        close = _positive(quote.get("last_price") or quote.get("close"))
        if close is not None:
            rows.append(
                {
                    "date": thursday.isoformat(),
                    "open": quote.get("open") or quote.get("session_open") or close,
                    "high": quote.get("high") or quote.get("session_high") or close,
                    "low": quote.get("low") or quote.get("session_low") or close,
                    "close": close,
                    "volume": quote.get("volume") or quote.get("session_volume") or 0,
                }
            )
    return rows


def _positive(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number <= 0 or abs(number) == float("inf"):
        return None
    return number
