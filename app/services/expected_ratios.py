"""Post-close ranking of stocks whose session left a pre-breakout footprint.

The read uses the last completed TASI session only. A live print during the
open does not move tomorrow's estimate.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Mapping

from app.models.screener import is_tasi_main_symbol
from app.services.fundamental_alignment import judge, load_paper
from app.services.shariah import (
    MAX_DEBT_RATIO,
    classified_status,
    company_name_for,
    is_prohibited,
    is_pure,
    shariah_label,
)
from app.services.tasi_clock import latest_completed_session, now_riyadh, phase_label, session_phase

MIN_CONFIDENCE = 75
SCAN_LIMIT = 15
CLV_FULL = 0.80
RVOL_LOW = 1.5
RVOL_HIGH = 3.0
CHANGE_LOW = 1.5
CHANGE_HIGH = 5.0
PROXIMITY = 0.025
DAILY_LIMIT = 9.5
DISTRESS_PENALTY = 28.0

WEIGHT_CLV = 30.0
WEIGHT_RVOL = 25.0
WEIGHT_VCP = 20.0
WEIGHT_PROXIMITY = 15.0
WEIGHT_FUNDAMENTAL = 10.0

DISCLAIMER = "البيانات المعروضة للاستشراف والتحليل فقط، وليست توصية مالية معتمدة للشراء أو البيع."
FRESH_HINT = "تُحدَّث من إغلاق الجلسة. القراءة تقدير تحليلي لنسب الغد، وليست توصية شراء أو بيع."
LOCKED_HINT = "قراءة مثبتة من إغلاق الجلسة المكتملة، وتُحدَّث بعد إغلاق اليوم."


def scan_expected_ratios(
    feed: Any = None,
    *,
    snapshots: list[Mapping[str, Any]] | None = None,
    pure_only: bool = False,
    moment: datetime | None = None,
) -> dict[str, Any]:
    """Rank names at or above 75% confidence for the next session."""

    current = now_riyadh(moment)
    phase = session_phase(current)
    source = snapshots if snapshots is not None else _snapshots_from_feed(feed, current)
    rows: list[dict[str, Any]] = []
    for item in source:
        if not isinstance(item, Mapping):
            continue
        scored = score_snapshot(item, pure_only=pure_only)
        if scored is None or int(scored["confidence"]) < MIN_CONFIDENCE:
            continue
        rows.append(scored)
    rows.sort(key=lambda row: (-int(row["confidence"]), -float(row["expected_high"]), str(row["symbol"])))
    picked = rows[:SCAN_LIMIT]
    session_live = phase in {"preopen", "open", "auction"}
    return {
        "success": True,
        "session_phase": phase,
        "session_label": phase_label(phase),
        "session_date": latest_completed_session(current).isoformat(),
        "source": "eod",
        "count": len(picked),
        "min_confidence": MIN_CONFIDENCE,
        "hint": LOCKED_HINT if session_live else FRESH_HINT,
        "disclaimer": DISCLAIMER,
        "scanned_at": current.isoformat(),
        "data": picked,
    }


def score_snapshot(snapshot: Mapping[str, Any], *, pure_only: bool = False) -> dict[str, Any] | None:
    """Weighted confidence for one completed session. None when the name is out of scope."""

    symbol = str(snapshot.get("symbol") or "").strip().upper()
    if not symbol or not is_tasi_main_symbol(symbol) or is_prohibited(symbol):
        return None
    if pure_only and not is_pure(symbol):
        return None
    close = _positive(snapshot.get("close") or snapshot.get("last_price") or snapshot.get("close_price"))
    if close is None:
        return None
    bars = [dict(bar) for bar in snapshot.get("bars") or snapshot.get("history") or [] if isinstance(bar, Mapping)]
    high = _positive(snapshot.get("high") or snapshot.get("session_high"))
    low = _positive(snapshot.get("low") or snapshot.get("session_low"))
    opened = _positive(snapshot.get("open") or snapshot.get("session_open"))
    volume = _positive(snapshot.get("volume") or snapshot.get("session_volume")) or 0.0
    prev_close = _positive(bars[-1].get("close")) if bars else None
    change = _number(snapshot.get("change_percent"))
    if change is None and prev_close:
        change = ((close - prev_close) / prev_close) * 100.0
    vwap = _positive(snapshot.get("vwap") or snapshot.get("session_vwap"))

    clv = _close_location(close, high, low)
    clv_factor = _clv_factor(clv)
    rvol = _relative_volume(volume, bars)
    rvol_factor = _rvol_factor(rvol, change)
    atr = _atr14(bars)
    vcp_factor = _vcp_factor(high, low, atr)
    resistance_20 = _resistance(bars, 20)
    resistance_50 = _resistance(bars, 50)
    above_value = _above_session_value(close, vwap, opened)
    proximity_factor = _proximity_factor(close, resistance_20, resistance_50, above_value)
    fund_factor, penalty = _fundamental_factor(symbol, snapshot)

    raw = (
        clv_factor * WEIGHT_CLV
        + rvol_factor * WEIGHT_RVOL
        + vcp_factor * WEIGHT_VCP
        + proximity_factor * WEIGHT_PROXIMITY
        + fund_factor * WEIGHT_FUNDAMENTAL
        - penalty
    )
    confidence = _clamp_score(raw)
    expected_low, expected_high = _expected_gain(close, atr, change, clv)
    trigger = _trigger_price(close, resistance_20, resistance_50)
    status = classified_status(symbol)
    return {
        "symbol": symbol,
        "name": str(snapshot.get("name") or company_name_for(symbol) or symbol),
        "confidence": confidence,
        "expected_low": expected_low,
        "expected_high": expected_high,
        "expected_label": f"+{expected_low:.1f}% إلى +{expected_high:.1f}%",
        "trigger_price": f"{trigger:.2f}",
        "reason": _reason(clv, rvol, change, vcp_factor, proximity_factor),
        "close_price": round(close, 2),
        "session_date": str(snapshot.get("session_date") or "")[:10],
        "shariah_status": status,
        "shariah_label": shariah_label(symbol),
    }


def _snapshots_from_feed(feed: Any, moment: datetime) -> list[dict[str, Any]]:
    if feed is None:
        return []
    cutoff = latest_completed_session(moment)
    rows: list[dict[str, Any]] = []
    for symbol in _symbols(feed):
        session, prior = _session_and_prior(_quote(feed, symbol), _history(feed, symbol), cutoff)
        if session is None:
            continue
        close = _positive(session.get("close"))
        if close is None:
            continue
        rows.append(
            {
                "symbol": symbol,
                "close": close,
                "high": session.get("high"),
                "low": session.get("low"),
                "open": session.get("open"),
                "volume": session.get("volume"),
                "vwap": session.get("vwap"),
                "change_percent": session.get("change_percent"),
                "session_date": cutoff.isoformat(),
                "bars": prior,
            }
        )
    return rows


def _symbols(feed: Any) -> list[str]:
    loader = getattr(feed, "_universe_symbols", None)
    if callable(loader):
        try:
            found = loader()
        except Exception:
            found = None
        if isinstance(found, list) and found:
            return [str(item).strip().upper() for item in found if str(item).strip()]
    book = getattr(feed, "_quotes", None)
    snap = getattr(book, "snapshot", None)
    if not callable(snap):
        return []
    try:
        rows = snap()
    except Exception:
        return []
    if not isinstance(rows, list):
        return []
    symbols: list[str] = []
    for row in rows:
        if isinstance(row, dict) and row.get("symbol"):
            symbols.append(str(row["symbol"]).strip().upper())
    return symbols


def _history(feed: Any, symbol: str) -> list[Any]:
    book = getattr(feed, "_quotes", None)
    loader = getattr(book, "close_history", None)
    if not callable(loader):
        return []
    try:
        rows = loader(symbol)
    except Exception:
        return []
    return rows if isinstance(rows, list) else []


def _quote(feed: Any, symbol: str) -> dict[str, Any]:
    book = getattr(feed, "_quotes", None)
    getter = getattr(book, "get", None)
    if not callable(getter):
        return {}
    try:
        row = getter(symbol)
    except Exception:
        return {}
    return dict(row) if isinstance(row, dict) else {}


def _session_and_prior(
    quote: Mapping[str, Any],
    history: list[Any],
    cutoff: Any,
) -> tuple[dict[str, Any] | None, list[dict[str, Any]]]:
    cutoff_iso = cutoff.isoformat()
    prior: list[dict[str, Any]] = []
    session: dict[str, Any] | None = None
    for item in history:
        if not isinstance(item, Mapping):
            continue
        day = str(item.get("date") or "")[:10]
        if len(day) < 10 or day > cutoff_iso:
            continue
        if day == cutoff_iso:
            session = dict(item)
        else:
            prior.append(dict(item))
    prior.sort(key=lambda row: str(row.get("date") or ""))
    if str(quote.get("session_date") or "")[:10] == cutoff_iso:
        close = _positive(quote.get("last_price") or quote.get("close") or quote.get("close_price"))
        if close is not None:
            base = dict(session or {})
            base["close"] = close
            for dest, keys in (
                ("high", ("high", "session_high")),
                ("low", ("low", "session_low")),
                ("open", ("open", "session_open")),
                ("volume", ("volume", "session_volume")),
            ):
                value = _first_positive(quote, keys)
                if value is None:
                    value = _positive(base.get(dest))
                if value is not None:
                    base[dest] = value
            vwap = _positive(quote.get("session_vwap") or quote.get("vwap"))
            if vwap is not None:
                base["vwap"] = vwap
            change = _number(quote.get("change_percent"))
            if change is None:
                change = _number(quote.get("price_change_pct"))
            if change is not None:
                base["change_percent"] = change
            session = base
    if session is None or _positive(session.get("close")) is None:
        return None, prior
    return session, prior


def _close_location(close: float, high: float | None, low: float | None) -> float | None:
    if high is None or low is None or high <= low:
        return None
    return (close - low) / (high - low)


def _clv_factor(clv: float | None) -> float:
    if clv is None:
        return 0.0
    if clv >= CLV_FULL:
        return 1.0
    if clv <= 0.50:
        return 0.0
    return (clv - 0.50) / (CLV_FULL - 0.50)


def _relative_volume(volume: float, bars: list[Mapping[str, Any]]) -> float | None:
    volumes = [_positive(bar.get("volume")) for bar in bars[-20:]]
    sample = [value for value in volumes if value]
    if volume <= 0 or len(sample) < 15:
        return None
    average = sum(sample) / len(sample)
    if average <= 0:
        return None
    return volume / average


def _rvol_factor(rvol: float | None, change: float | None) -> float:
    if rvol is None or change is None or change < 0 or change >= 8.0:
        return 0.0
    volume_score = _band(rvol, RVOL_LOW, RVOL_HIGH, 0.5)
    change_score = _band(change, CHANGE_LOW, CHANGE_HIGH, 1.5)
    return volume_score * change_score


def _band(value: float, low: float, high: float, fade: float) -> float:
    if fade <= 0:
        return 0.0
    if low <= value <= high:
        return 1.0
    if value < low:
        return max(0.0, 1.0 - (low - value) / fade)
    return max(0.0, 1.0 - (value - high) / fade)


def _atr14(bars: list[Mapping[str, Any]]) -> float | None:
    ranges: list[float] = []
    prev_close: float | None = None
    for bar in bars:
        close = _positive(bar.get("close"))
        high = _positive(bar.get("high"))
        low = _positive(bar.get("low"))
        true_range: float | None = None
        if high is not None and low is not None and high >= low:
            true_range = high - low
            if prev_close is not None:
                true_range = max(true_range, abs(high - prev_close), abs(low - prev_close))
        elif prev_close is not None and close is not None:
            true_range = abs(close - prev_close)
        if true_range is not None and true_range > 0:
            ranges.append(true_range)
        if close is not None:
            prev_close = close
    if len(ranges) < 10:
        return None
    sample = ranges[-14:]
    return sum(sample) / len(sample)


def _vcp_factor(high: float | None, low: float | None, atr: float | None) -> float:
    if high is None or low is None or atr is None or atr <= 0 or high <= low:
        return 0.0
    ratio = (high - low) / atr
    if ratio <= 0.70:
        return 1.0
    if ratio >= 1.15:
        return 0.0
    return (1.15 - ratio) / (1.15 - 0.70)


def _resistance(bars: list[Mapping[str, Any]], window: int) -> float | None:
    highs: list[float] = []
    for bar in bars[-window:]:
        level = _positive(bar.get("high")) or _positive(bar.get("close"))
        if level is not None:
            highs.append(level)
    if not highs:
        return None
    return max(highs)


def _above_session_value(close: float, vwap: float | None, opened: float | None) -> bool:
    if vwap is not None:
        return close > vwap
    if opened is not None:
        return close > opened
    return False


def _proximity_factor(
    close: float,
    resistance_20: float | None,
    resistance_50: float | None,
    above_value: bool,
) -> float:
    if not above_value:
        return 0.0
    best = 0.0
    for level in (resistance_20, resistance_50):
        if level is None or level <= 0:
            continue
        gap = (level - close) / level
        if gap < -0.004 or gap > PROXIMITY:
            continue
        best = max(best, 1.0 - (max(gap, 0.0) / PROXIMITY) * 0.3)
    return best


def _fundamental_factor(symbol: str, snapshot: Mapping[str, Any]) -> tuple[float, float]:
    paper = load_paper(symbol, snapshot)
    verdict = judge(paper)
    severe = (
        (paper.net_income is not None and paper.net_income <= 0)
        or (paper.eps is not None and paper.eps < 0)
        or (paper.debt_ratio is not None and paper.debt_ratio > MAX_DEBT_RATIO)
    )
    if severe:
        return 0.0, DISTRESS_PENALTY
    if verdict.healthy:
        return 1.0, 0.0
    if verdict.weak:
        return 0.0, 8.0
    return 0.5, 0.0


def _expected_gain(
    close: float,
    atr: float | None,
    change: float | None,
    clv: float | None,
) -> tuple[float, float]:
    atr_pct = ((atr / close) * 100.0) if atr and close else 2.0
    atr_pct = min(max(atr_pct, 0.8), 8.0)
    momentum = 0.0 if change is None else min(max(change, 0.0), 6.0)
    lift = 0.9 if clv is not None and clv >= CLV_FULL else 0.35 if clv is not None and clv >= 0.65 else 0.0
    low = min(max(atr_pct * 0.55 + momentum * 0.28 + lift, 1.2), 8.0)
    high = min(max(atr_pct * 1.20 + momentum * 0.42 + lift * 1.7, low + 0.8), DAILY_LIMIT)
    low_rounded = round(low, 1)
    high_rounded = round(high, 1)
    if high_rounded <= low_rounded:
        high_rounded = min(DAILY_LIMIT, round(low_rounded + 0.8, 1))
    return low_rounded, min(high_rounded, DAILY_LIMIT)


def _trigger_price(close: float, resistance_20: float | None, resistance_50: float | None) -> float:
    overhead = [
        level
        for level in (resistance_20, resistance_50)
        if level is not None and close <= level <= close * (1 + PROXIMITY)
    ]
    if overhead:
        return round(min(overhead), 2)
    above = [level for level in (resistance_20, resistance_50) if level is not None and level > close]
    if above:
        return round(min(above), 2)
    return round(close * 1.01, 2)


def _reason(
    clv: float | None,
    rvol: float | None,
    change: float | None,
    vcp_factor: float,
    proximity_factor: float,
) -> str:
    parts: list[str] = []
    if clv is not None and clv >= CLV_FULL:
        parts.append("إغلاق عند القمة")
    elif clv is not None and clv >= 0.70:
        parts.append("إغلاق قرب القمة")
    if (
        rvol is not None
        and RVOL_LOW <= rvol <= RVOL_HIGH
        and change is not None
        and CHANGE_LOW <= change <= CHANGE_HIGH
    ):
        parts.append(f"سيولة تجميعية {rvol:.1f}x")
    elif rvol is not None and rvol >= RVOL_LOW:
        parts.append(f"حجم نسبي {rvol:.1f}x")
    if vcp_factor >= 0.85:
        parts.append("نطاق متقلص")
    elif proximity_factor >= 0.7:
        parts.append("قرب المقاومة وفوق متوسط الجلسة")
    if not parts:
        parts.append("بصمة ما قبل الاختراق")
    return " + ".join(parts[:3])


def _clamp_score(value: float) -> int:
    if value != value or abs(value) == float("inf"):
        return 0
    return max(0, min(100, int(value + 0.5)))


def _first_positive(row: Mapping[str, Any], keys: tuple[str, ...]) -> float | None:
    for key in keys:
        value = _positive(row.get(key))
        if value is not None:
            return value
    return None


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or abs(number) == float("inf"):
        return None
    return number


def _positive(value: Any) -> float | None:
    number = _number(value)
    if number is None or number <= 0:
        return None
    return number
