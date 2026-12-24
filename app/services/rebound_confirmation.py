"""Confirm a rebound only after the session close is final and higher.

The boost is not an intraday print. A later session's last cannot replace the
locked close, and a name that fails any gate keeps its baseline score.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Mapping

from app.models.screener import is_tasi_main_symbol
from app.services.correction_radar import rebound_support_pivot
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_pure
from app.services.tasi_clock import latest_completed_session, now_riyadh

CONFIRM_BADGE = "ارتداد مؤكد بإغلاق أعلى"
REBOUND_CLOSE_BOOST = 8
RVOL_CONFIRM = 1.2
CLV_CONFIRM = 0.55
_RVOL_FLOOR = 8


def confirm_rebound_close(
    snapshot: Mapping[str, Any],
    *,
    moment: datetime | None = None,
    pure_only: bool = False,
) -> dict[str, Any] | None:
    """Fields for a confirmed higher close, or None when any gate fails."""

    if not isinstance(snapshot, Mapping):
        return None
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
    resolved = _completed_session(snapshot, now_riyadh(moment))
    if resolved is None:
        return None
    session = resolved["session"]
    previous_close = float(resolved["previous"]["close"])
    close = float(session["close"])
    if previous_close <= 0 or close <= previous_close:
        return None
    prior_closes = [float(bar["close"]) for bar in resolved["prior"]]
    pivot = rebound_support_pivot(prior_closes)
    if pivot is None or close <= pivot:
        return None
    if _faded_under_measured_support(snapshot, close, prior_closes):
        return None
    rvol = _relative_volume(float(session["volume"]), resolved["prior"])
    clv = _close_location(close, session.get("high"), session.get("low"))
    aligned = _positive_alignment(resolved["ordered"], snapshot)
    liquid = rvol is not None and rvol >= RVOL_CONFIRM
    upper = aligned and clv is not None and clv >= CLV_CONFIRM
    if not liquid and not upper:
        return None
    change = ((close - previous_close) / previous_close) * 100.0
    return {
        "badge": CONFIRM_BADGE,
        "close_price": round(close, 4),
        "previous_close": round(previous_close, 4),
        "change_percent": round(change, 2),
        "pivot": round(pivot, 4),
        "relative_volume": None if rvol is None else round(rvol, 3),
    }


def _completed_session(snapshot: Mapping[str, Any], moment: datetime) -> dict[str, Any] | None:
    """Latest session whose close is final, ignoring a later print."""

    cutoff = latest_completed_session(moment).isoformat()
    merged: dict[str, dict[str, Any]] = {}
    sources = list(snapshot.get("history") or []) + list(snapshot.get("bars") or [])
    for item in sources:
        if not isinstance(item, Mapping):
            continue
        day = str(item.get("date") or item.get("session_date") or "")[:10]
        close = _positive(item.get("close"))
        if len(day) < 10 or close is None or day > cutoff:
            continue
        merged[day] = {
            "date": day,
            "close": close,
            "high": _positive(item.get("high")),
            "low": _positive(item.get("low")),
            "volume": _positive(item.get("volume")) or 0.0,
        }
    quote_day = str(snapshot.get("session_date") or "")[:10]
    if quote_day and quote_day <= cutoff:
        close = _positive(snapshot.get("close") or snapshot.get("close_price") or snapshot.get("last_price"))
        if close is not None:
            base = dict(merged.get(quote_day) or {"date": quote_day, "high": None, "low": None, "volume": 0.0})
            base["close"] = close
            high = _positive(snapshot.get("high") or snapshot.get("session_high"))
            low = _positive(snapshot.get("low") or snapshot.get("session_low"))
            volume = _positive(snapshot.get("volume") or snapshot.get("session_volume"))
            if high is not None:
                base["high"] = high
            if low is not None:
                base["low"] = low
            if volume is not None:
                base["volume"] = volume
            merged[quote_day] = base
    ordered = [merged[day] for day in sorted(merged)]
    if len(ordered) < 2:
        return None
    return {"session": ordered[-1], "previous": ordered[-2], "prior": ordered[:-1], "ordered": ordered}


def _faded_under_measured_support(snapshot: Mapping[str, Any], close: float, prior_closes: list[float]) -> bool:
    """A support already on the tape counts only when it sits inside the pullback."""

    measured = _positive(snapshot.get("support"))
    if measured is None or not prior_closes:
        return False
    window = prior_closes[-20:]
    floor = min(window)
    ceiling = max(window)
    if not (floor <= measured <= ceiling):
        return False
    return close <= measured


def _relative_volume(volume: float, prior: list[dict[str, Any]]) -> float | None:
    if volume <= 0:
        return None
    sample = [float(bar["volume"]) for bar in prior[-20:] if float(bar["volume"]) > 0][-10:]
    if len(sample) < _RVOL_FLOOR:
        return None
    average = sum(sample) / len(sample)
    if average <= 0:
        return None
    return volume / average


def _close_location(close: float, high: Any, low: Any) -> float | None:
    top = _positive(high)
    bottom = _positive(low)
    if top is None or bottom is None or top <= bottom:
        return None
    return (close - bottom) / (top - bottom)


def _positive_alignment(bars: list[dict[str, Any]], snapshot: Mapping[str, Any]) -> bool:
    """Measured institutional flow decides; OBV over five sessions is the fallback."""

    flow = _flow_positive(snapshot)
    if flow is not None:
        return flow
    return _obv_rising(bars)


def _obv_rising(bars: list[dict[str, Any]], lookback: int = 5) -> bool:
    total = 0.0
    previous: float | None = None
    series: list[float] = []
    for bar in bars:
        close = float(bar["close"])
        volume = float(bar["volume"])
        if previous is not None:
            if close > previous and volume > 0:
                total += volume
            elif close < previous and volume > 0:
                total -= volume
        series.append(total)
        previous = close
    if len(series) < 2:
        return False
    base = series[-1 - lookback] if len(series) > lookback else series[0]
    return series[-1] > base


def _flow_positive(snapshot: Mapping[str, Any]) -> bool | None:
    if "institutional_inflow" in snapshot or "institutional_outflow" in snapshot:
        inflow = _number(snapshot.get("institutional_inflow"))
        outflow = _number(snapshot.get("institutional_outflow"))
        if inflow is None or outflow is None or inflow < 0 or outflow < 0 or inflow + outflow <= 0:
            return None
        return inflow > outflow
    net = _number(snapshot.get("net_flow"))
    if net is not None and net != 0:
        return net > 0
    buy = _number(snapshot.get("buy_volume"))
    sell = _number(snapshot.get("sell_volume"))
    if buy is not None and sell is not None and buy >= 0 and sell >= 0 and buy + sell > 0:
        return buy > sell
    return None


def _positive(value: Any) -> float | None:
    number = _number(value)
    if number is None or number <= 0:
        return None
    return number


def _number(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number in (float("inf"), float("-inf")):
        return None
    return number
