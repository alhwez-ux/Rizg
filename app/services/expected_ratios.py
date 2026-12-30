"""Post-close ranking of stocks whose session left a pre-breakout footprint.

The read uses the last completed TASI session only. A live print during the
open does not move tomorrow's estimate.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Mapping

from app.models.screener import is_tasi_main_symbol
from app.services.fundamental_alignment import judge, load_paper
from app.services.expected_calibration import BASE_WEIGHTS, load_weights
from app.services.shariah import (
    MAX_DEBT_RATIO,
    classified_status,
    company_name_for,
    is_debt_instrument,
    is_prohibited,
    is_pure,
    shariah_label,
)
from app.services.rebound_confirmation import REBOUND_CLOSE_BOOST, confirm_rebound_close
from app.services.tasi_clock import (
    is_tasi_session_date,
    latest_completed_session,
    now_riyadh,
    phase_label,
    session_phase,
)

FORMULA_VERSION = "inflow-v1"
MIN_CONFIDENCE = 75
STRONG_CLOSE_MIN = 50
FALLBACK_SESSIONS = 3
NEAR_MIN = 60
NEAR_LIMIT = 5
NEAR_BADGE = "قريب من معيار الثقة"
SCAN_LIMIT = 15
SURPRISE_LIMIT = 8
CLV_FULL = 0.80
LATE_CLV = 0.78
LATE_RVOL = 1.3
RVOL_LOW = 1.5
RVOL_HIGH = 3.0
CHANGE_LOW = 1.5
CHANGE_HIGH = 5.0
EXTENDED_CHANGE = 8.0
EXTENDED_CHANGE_SCORE = 0.70
PROXIMITY = 0.040
TRIGGER_CAP = 0.08
TRIGGER_FLOOR = 0.01
DAILY_LIMIT = 9.5
DISTRESS_PENALTY = 28.0
SURGE_CHANGE = 2.0
SURGE_FROM_OPEN = 1.6
SURGE_RVOL = 1.8
SURGE_VOLUME_SHARE = 0.30
FIRST_HOUR_SHARE = 1.0 / 6.0
FIRST_HOUR_END = (10, 30)
RED_CLOSE_TOLERANCE = 0.001
WICK_REJECT = 0.45
WICK_SOFT = 0.30
WICK_PENALTY = 14.0
NEAR_HIGH_CLV = 0.90
VALUE_LOW = 1.2
VALUE_HIGH = 2.5
HIGHER_LOW_BARS = 4
CHART_BONUS = 10.0
TOP_CLOSE_CLV = 0.90
NET_LIQUIDITY_MIN = 53.0
LIMIT_UP = 0.10
LIMIT_ROOM_MIN = 2.0

PRIOR_BADGE = "مرشح إغلاق سابق"
SURPRISE_BADGE = "انطلاقة الساعة الأولى / مفاجأة افتتاحية"

WEIGHT_CLV = BASE_WEIGHTS["clv"]
WEIGHT_RVOL = BASE_WEIGHTS["rvol"]
WEIGHT_VCP = BASE_WEIGHTS["vcp"]
WEIGHT_PROXIMITY = BASE_WEIGHTS["proximity"]
WEIGHT_FUNDAMENTAL = BASE_WEIGHTS["fundamental"]

DISCLAIMER = "البيانات المعروضة للاستشراف والتحليل فقط، وليست توصية مالية معتمدة للشراء أو البيع."
FRESH_HINT = "تُحدَّث من إغلاق الجلسة. القراءة تقدير تحليلي لنسب الغد، وليست توصية شراء أو بيع."
LOCKED_HINT = "قائمة مثبتة من 10:00 حتى 15:00 بتوقيت الرياض. التحديث مسموح قبل الافتتاح فقط."
PREOPEN_HINT = "تحديث ما قبل الافتتاح متاح حتى 10:00. بعدها تُثبَّت الرموز حتى 15:00."


def scan_expected_ratios(
    feed: Any = None,
    *,
    snapshots: list[Mapping[str, Any]] | None = None,
    live_quotes: list[Mapping[str, Any]] | None = None,
    pure_only: bool = False,
    moment: datetime | None = None,
    weights: Mapping[str, float] | None = None,
) -> dict[str, Any]:
    """Rank names at or above 75% confidence for the next session."""

    current = now_riyadh(moment)
    phase = session_phase(current)
    active_weights = dict(weights or load_weights())
    source = snapshots if snapshots is not None else _snapshots_from_feed(feed, current)
    rows: list[dict[str, Any]] = []
    near: list[dict[str, Any]] = []
    for item in source:
        if not isinstance(item, Mapping):
            continue
        scored = score_snapshot(item, pure_only=pure_only, weights=active_weights, moment=current)
        if scored is None:
            continue
        if _admits(scored):
            rows.append(scored)
        elif _near_threshold(scored):
            near.append({**scored, "badge": NEAR_BADGE})
    rows.sort(key=_rank_key)
    near.sort(key=_rank_key)
    picked = rows[:SCAN_LIMIT]
    near_picked = [] if picked else near[:NEAR_LIMIT]
    session_day = latest_completed_session(current).isoformat()
    data_day = max(
        (str(item.get("session_date") or "")[:10] for item in source if isinstance(item, Mapping)),
        default="",
    ) or session_day
    session_live = phase in {"preopen", "open", "auction"}
    first_hour = _in_first_hour(current)
    surprises = (
        _opening_surprises(
            feed,
            live_quotes,
            {str(row["symbol"]) for row in picked},
            pure_only=pure_only,
            today=current.date().isoformat(),
        )
        if first_hour
        else []
    )
    return {
        "success": True,
        "session_phase": phase,
        "session_label": phase_label(phase),
        "session_date": session_day,
        "data_date": data_day,
        "source": "eod",
        "formula_version": FORMULA_VERSION,
        "count": len(picked),
        "min_confidence": MIN_CONFIDENCE,
        "first_hour": first_hour,
        "hint": PREOPEN_HINT if phase == "preopen" else (LOCKED_HINT if session_live else FRESH_HINT),
        "disclaimer": DISCLAIMER,
        "scanned_at": current.isoformat(),
        "data": picked,
        "near": near_picked,
        "near_min": NEAR_MIN,
        "surprises": surprises,
    }


def _rank_key(row: Mapping[str, Any]) -> tuple[Any, ...]:
    inflow = row.get("net_inflow")
    if inflow is None:
        inflow = row.get("inflow_liquidity")
    if inflow is None:
        inflow = row.get("net_liquidity_pct")
    return (
        -float(inflow or 0.0),
        0 if row.get("ema_aligned") else 1,
        -float(row.get("rvol") or 0.0),
        -float(row.get("momentum") or 0.0),
        -int(row["confidence"]),
        str(row["symbol"]),
    )


def _near_threshold(row: Mapping[str, Any]) -> bool:
    """Closest clean names under 75, shown separately only when nothing clears the floor."""

    if row.get("chart_reject"):
        return False
    return NEAR_MIN <= int(row.get("confidence") or 0) < MIN_CONFIDENCE


def score_snapshot(
    snapshot: Mapping[str, Any],
    *,
    pure_only: bool = False,
    weights: Mapping[str, float] | None = None,
    moment: datetime | None = None,
) -> dict[str, Any] | None:
    """Weighted confidence for one completed session. None when the name is out of scope."""

    symbol = str(snapshot.get("symbol") or "").strip().upper()
    name = str(snapshot.get("name") or company_name_for(symbol) or symbol)
    if not symbol or not is_tasi_main_symbol(symbol) or is_prohibited(symbol) or is_debt_instrument(symbol, name):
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
    rvol_factor = _rvol_factor(rvol, change, clv)
    atr = _atr14(bars)
    coil = _coil_factor(bars)
    vcp_factor = max(_bar_contraction(high, low, atr), coil)
    resistance_20 = _resistance(bars, 20)
    resistance_50 = _resistance(bars, 50)
    above_value = _above_session_value(close, vwap, opened)
    proximity_factor = _proximity_factor(close, resistance_20, resistance_50, above_value)
    fund_factor, penalty = _fundamental_factor(symbol, snapshot)
    scale = weights or BASE_WEIGHTS
    late_accumulation = _late_accumulation(clv, rvol, change, rvol_factor)
    red_close, wick = _candle_shape(close, opened, high, low)
    higher_lows = _higher_lows(low, bars)
    value_multiple = _relative_value(close, volume, bars)
    chart = _chart_factor(clv, change, coil, higher_lows, value_multiple)

    raw = (
        clv_factor * float(scale.get("clv", WEIGHT_CLV))
        + rvol_factor * float(scale.get("rvol", WEIGHT_RVOL))
        + vcp_factor * float(scale.get("vcp", WEIGHT_VCP))
        + proximity_factor * float(scale.get("proximity", WEIGHT_PROXIMITY))
        + fund_factor * float(scale.get("fundamental", WEIGHT_FUNDAMENTAL))
        + chart * CHART_BONUS
        - _wick_penalty(wick)
        - penalty
    )
    confidence = _clamp_score(raw)
    verdict = confirm_rebound_close(snapshot, moment=moment, pure_only=pure_only)
    applied = 0
    if verdict is not None:
        applied = min(REBOUND_CLOSE_BOOST, max(0, 100 - confidence))
        confidence += applied
    expected_low, expected_high = _expected_gain(close, atr, change, clv)
    trigger = _trigger_price(close, resistance_20, resistance_50, atr, _nearest_swing(close, bars, high))
    status = classified_status(symbol)
    net_liquidity = _net_liquidity_pct(snapshot)
    limit_room = _limit_room_pct(close, prev_close, change)
    top_close = clv is not None and clv >= TOP_CLOSE_CLV
    inflow = _number(snapshot.get("inflow"))
    outflow = _number(snapshot.get("outflow"))
    net_inflow = _number(snapshot.get("net_flow") or snapshot.get("net_inflow"))
    if net_inflow is None and inflow is not None and outflow is not None:
        net_inflow = inflow - outflow
    elif net_inflow is None and inflow is not None:
        net_inflow = inflow
    inflow_liquidity = inflow if inflow is not None else net_inflow
    if inflow_liquidity is None and volume > 0:
        inflow_liquidity = close * volume
    if net_inflow is None and inflow_liquidity is not None:
        net_inflow = inflow_liquidity if (change or 0) >= 0 else -float(inflow_liquidity)
    ema_aligned, ema10, ema20 = _ema_trend(bars, close)
    return {
        "symbol": symbol,
        "name": name,
        "confidence": confidence,
        "expected_low": expected_low,
        "expected_high": expected_high,
        "expected_label": f"+{expected_low:.1f}% إلى +{expected_high:.1f}%",
        "trigger_price": f"{trigger:.2f}",
        "reason": _reason(
            clv, rvol, change, vcp_factor, proximity_factor, late_accumulation, coil, higher_lows, value_multiple
        ),
        "close_price": round(close, 2),
        "session_date": str(snapshot.get("session_date") or "")[:10],
        "shariah_status": status,
        "shariah_label": shariah_label(symbol),
        "origin": "prior_close",
        "badge": PRIOR_BADGE,
        "rebound_badge": "" if verdict is None else str(verdict["badge"]),
        "previous_close": None if verdict is None else verdict["previous_close"],
        "change_percent": None if verdict is None else verdict["change_percent"],
        "rebound_boost": applied,
        "factors": {
            "clv": round(clv_factor, 3),
            "rvol": round(rvol_factor, 3),
            "vcp": round(vcp_factor, 3),
            "proximity": round(proximity_factor, 3),
            "fundamental": round(fund_factor, 3),
            "chart": round(chart, 3),
        },
        "upper_wick": None if wick is None else round(wick, 3),
        "chart_reject": red_close or (wick is not None and wick >= WICK_REJECT),
        "strong_close": _strong_close(change, rvol, clv),
        "close_location": None if clv is None else round(clv, 3),
        "net_liquidity_pct": None if net_liquidity is None else round(net_liquidity, 1),
        "net_inflow": None if net_inflow is None else round(net_inflow, 2),
        "inflow_liquidity": None if inflow_liquidity is None else round(float(inflow_liquidity), 2),
        "rvol": None if rvol is None else round(rvol, 2),
        "momentum": None if change is None else round(change, 2),
        "ema10": None if ema10 is None else round(ema10, 4),
        "ema20": None if ema20 is None else round(ema20, 4),
        "ema_aligned": ema_aligned,
        "limit_room_pct": None if limit_room is None else round(limit_room, 2),
        "top_close_priority": bool(
            top_close
            and net_liquidity is not None
            and net_liquidity > NET_LIQUIDITY_MIN
            and limit_room is not None
            and limit_room >= LIMIT_ROOM_MIN
        ),
    }


def _ema_trend(bars: list[Mapping[str, Any]], close: float) -> tuple[bool, float | None, float | None]:
    closes = [_positive(bar.get("close")) for bar in bars]
    series = [value for value in closes if value is not None]
    if not series or series[-1] != close:
        series.append(close)
    ema10 = _ema_last(series, 10)
    ema20 = _ema_last(series, 20)
    aligned = bool(ema10 is not None and ema20 is not None and close > ema10 and ema10 > ema20)
    return aligned, ema10, ema20


def _ema_last(closes: list[float], period: int) -> float | None:
    if len(closes) < period or period < 1:
        return None
    prev = sum(closes[:period]) / period
    weight = 2 / (period + 1)
    for value in closes[period:]:
        prev = value * weight + prev * (1 - weight)
    return prev


def _net_liquidity_pct(snapshot: Mapping[str, Any]) -> float | None:
    """Inflow share of two-way session value, in percent."""

    inflow = _number(snapshot.get("inflow"))
    outflow = _number(snapshot.get("outflow"))
    if inflow is None or outflow is None or inflow < 0 or outflow < 0 or inflow + outflow <= 0:
        return None
    return inflow / (inflow + outflow) * 100.0


def _limit_room_pct(close: float, prev_close: float | None, change: float | None) -> float | None:
    """Distance from the close to the +10% daily limit, in percent of the close."""

    base = prev_close
    if base is None and change is not None and change > -100:
        base = close / (1 + change / 100.0)
    if base is None or base <= 0:
        return None
    return max(0.0, (base * (1 + LIMIT_UP) - close) / close * 100.0)


def _snapshots_from_feed(feed: Any, moment: datetime) -> list[dict[str, Any]]:
    """Bars of the last completed session, or of the newest one up to 3 sessions back when it has none."""

    if feed is None:
        return []
    cutoff = latest_completed_session(moment)
    for _ in range(FALLBACK_SESSIONS + 1):
        rows = _snapshots_for_day(feed, cutoff)
        if rows:
            return rows
        cutoff = _previous_session(cutoff)
    return []


def _previous_session(day: date) -> date:
    day -= timedelta(days=1)
    while not is_tasi_session_date(day):
        day -= timedelta(days=1)
    return day


def _snapshots_for_day(feed: Any, cutoff: date) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for symbol in _symbols(feed):
        quote = _quote(feed, symbol)
        session, prior = _session_and_prior(quote, _history(feed, symbol), cutoff)
        if session is None:
            continue
        close = _positive(session.get("close"))
        if close is None:
            continue
        same_day = str(quote.get("session_date") or "")[:10] == cutoff.isoformat()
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
                "inflow": quote.get("inflow") if same_day else session.get("inflow"),
                "outflow": quote.get("outflow") if same_day else session.get("outflow"),
                "net_flow": quote.get("net_flow") if same_day else session.get("net_flow"),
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
    reader = getattr(feed, "daily_closes", None)
    if callable(reader):
        try:
            rows = reader(symbol)
        except Exception:
            rows = []
        if isinstance(rows, list) and rows:
            return rows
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


def _strong_close(change: float | None, rvol: float | None, clv: float | None) -> bool:
    """A held limit-up: extended gain, real relative volume, and a close at the high."""

    return bool(
        change is not None
        and change >= EXTENDED_CHANGE
        and rvol is not None
        and rvol >= RVOL_LOW
        and clv is not None
        and clv >= CLV_FULL
    )


def _admits(row: Mapping[str, Any]) -> bool:
    """75 remains the pre-breakout floor. A confirmed strong close is not dropped only for finishing under it."""

    if row.get("chart_reject"):
        return False
    confidence = int(row.get("confidence") or 0)
    if confidence >= MIN_CONFIDENCE:
        return True
    return bool(row.get("strong_close")) and confidence >= STRONG_CLOSE_MIN


def _candle_shape(
    close: float, opened: float | None, high: float | None, low: float | None
) -> tuple[bool, float | None]:
    """(closed under its open, upper-wick share of the session range)."""

    red = opened is not None and close < opened * (1 - RED_CLOSE_TOLERANCE)
    if high is None or low is None or high <= low:
        return red, None
    body_top = max(close, opened) if opened is not None else close
    return red, max(0.0, high - body_top) / (high - low)


def _wick_penalty(wick: float | None) -> float:
    if wick is None or wick <= WICK_SOFT:
        return 0.0
    return WICK_PENALTY * min(1.0, (wick - WICK_SOFT) / (WICK_REJECT - WICK_SOFT))


def _higher_lows(session_low: float | None, bars: list[Mapping[str, Any]]) -> bool:
    lows = [_positive(bar.get("low")) for bar in bars[-HIGHER_LOW_BARS:]]
    if session_low is None or len(lows) < HIGHER_LOW_BARS or any(value is None for value in lows):
        return False
    series = [*lows, session_low]
    rises = sum(1 for prev, nxt in zip(series, series[1:]) if nxt >= prev)
    return rises >= len(series) - 2 and series[-1] > series[0]


def _relative_value(close: float, volume: float, bars: list[Mapping[str, Any]]) -> float | None:
    values = []
    for bar in bars[-20:]:
        price = _positive(bar.get("close"))
        shares = _positive(bar.get("volume"))
        if price and shares:
            values.append(price * shares)
    if volume <= 0 or len(values) < 15:
        return None
    average = sum(values) / len(values)
    return (close * volume) / average if average > 0 else None


def _chart_factor(
    clv: float | None,
    change: float | None,
    coil: float,
    higher_lows: bool,
    value_multiple: float | None,
) -> float:
    """Leader footprint: coiled higher lows, real traded value, close pinned near the high."""

    if change is None or change < 0 or change >= EXTENDED_CHANGE:
        return 0.0
    structure = 1.0 if higher_lows and coil >= 0.65 else 0.6 if higher_lows or coil >= 0.65 else 0.0
    value = 0.0 if value_multiple is None else _band(value_multiple, VALUE_LOW, VALUE_HIGH, 0.6)
    near_high = 1.0 if clv is not None and clv >= NEAR_HIGH_CLV else 0.5 if clv is not None and clv >= CLV_FULL else 0.0
    return 0.35 * structure + 0.30 * near_high + 0.35 * value * max(structure, near_high)


def _rvol_factor(rvol: float | None, change: float | None, clv: float | None) -> float:
    if rvol is None or change is None or change < -0.4:
        return 0.0
    volume_score = _band(rvol, RVOL_LOW, RVOL_HIGH, 0.5)
    if change >= EXTENDED_CHANGE:
        if not _strong_close(change, rvol, clv) or volume_score <= 0:
            return 0.0
        return volume_score * EXTENDED_CHANGE_SCORE
    change_score = _band(change, CHANGE_LOW, CHANGE_HIGH, 1.5)
    if clv is not None and clv >= LATE_CLV and rvol >= LATE_RVOL and -0.2 <= change < CHANGE_LOW:
        change_score = max(change_score, 0.85)
    return volume_score * change_score


def _late_accumulation(clv: float | None, rvol: float | None, change: float | None, rvol_factor: float) -> bool:
    return bool(
        rvol_factor > 0
        and clv is not None
        and clv >= LATE_CLV
        and rvol is not None
        and rvol >= LATE_RVOL
        and change is not None
        and -0.2 <= change < CHANGE_LOW
    )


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
        if true_range is not None and true_range >= 0:
            ranges.append(true_range)
        if close is not None:
            prev_close = close
    if len(ranges) < 10:
        return None
    sample = ranges[-14:]
    return sum(sample) / len(sample)


def _bar_contraction(high: float | None, low: float | None, atr: float | None) -> float:
    if high is None or low is None or atr is None or atr <= 0 or high <= low:
        return 0.0
    ratio = (high - low) / atr
    if ratio <= 0.70:
        return 1.0
    if ratio >= 1.15:
        return 0.0
    return (1.15 - ratio) / (1.15 - 0.70)


def _coil_factor(bars: list[Mapping[str, Any]]) -> float:
    """Credit a multi-day contraction even when the latest bar has already widened."""

    ranges: list[float] = []
    for bar in bars[-12:]:
        span = _bar_range(bar)
        if span is not None:
            ranges.append(span)
    if len(ranges) < 8:
        return 0.0
    window = ranges[-8:]
    base = window[:-3]
    recent = window[-3:]
    ordered = sorted(base)
    baseline = ordered[len(ordered) // 2]
    if baseline <= 0:
        return 0.0
    if all(span <= baseline * 0.72 for span in recent):
        return 1.0
    if all(span <= baseline * 0.90 for span in recent):
        return 0.65
    return 0.0


def _bar_range(bar: Mapping[str, Any]) -> float | None:
    high = _positive(bar.get("high"))
    low = _positive(bar.get("low"))
    if high is None or low is None or high <= low:
        return None
    return high - low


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
        # Far under a prior high is not a pre-breakout. The score stays 0;
        # a confirmed strong close is admitted later without borrowing these points.
        if gap < -0.004 or gap > PROXIMITY:
            continue
        best = max(best, 1.0 - (max(gap, 0.0) / PROXIMITY) * 0.45)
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


def _nearest_swing(close: float, bars: list[Mapping[str, Any]], session_high: float | None) -> float | None:
    """Closest high above the reference close that is still inside the breakout cap."""

    ceiling = close * (1 + TRIGGER_CAP)
    levels: list[float] = []
    if session_high is not None and close < session_high <= ceiling:
        levels.append(session_high)
    for bar in bars[-20:]:
        level = _positive(bar.get("high")) or _positive(bar.get("close"))
        if level is not None and close < level <= ceiling:
            levels.append(level)
    if not levels:
        return None
    return min(levels)


def _trigger_price(
    close: float,
    resistance_20: float | None,
    resistance_50: float | None,
    atr: float | None = None,
    nearest: float | None = None,
) -> float:
    """Nearest swing above the reference close, never a distant high.

    A 20-day high inside the near band is kept. Otherwise the closest capped
    swing is used. A far high is replaced by one ATR step, itself capped.
    """

    ceiling = close * (1 + TRIGGER_CAP)
    overhead = [
        level
        for level in (resistance_20, resistance_50)
        if level is not None and close <= level <= close * (1 + PROXIMITY)
    ]
    if overhead:
        return round(min(overhead), 2)
    if nearest is not None and close < nearest <= ceiling:
        return round(nearest, 2)
    step = TRIGGER_FLOOR
    if atr is not None and atr > 0 and close > 0:
        step = min(TRIGGER_CAP, max(TRIGGER_FLOOR, atr / close))
    return round(min(close * (1 + step), ceiling), 2)


def _reason(
    clv: float | None,
    rvol: float | None,
    change: float | None,
    vcp_factor: float,
    proximity_factor: float,
    late_accumulation: bool = False,
    coil: float = 0.0,
    higher_lows: bool = False,
    value_multiple: float | None = None,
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
    if late_accumulation:
        parts.append("تجميع آخر الجلسة")
    if vcp_factor >= 0.85 and coil < 0.65:
        parts.append("نطاق متقلص")
    elif coil >= 0.65:
        parts.append("انضغاط سعري")
    elif proximity_factor >= 0.7:
        parts.append("قرب المقاومة وفوق متوسط الجلسة")
    if higher_lows:
        parts.append("قيعان صاعدة")
    if value_multiple is not None and value_multiple >= VALUE_LOW and not any("x" in part for part in parts):
        parts.append(f"قيمة تداول {value_multiple:.1f}x")
    if not parts:
        parts.append("بصمة ما قبل الاختراق")
    return " + ".join(parts[:3])


def completed_session_changes(feed: Any, symbols: list[str], day: str) -> dict[str, float]:
    """Percent change of a finished session, taken from that session's close."""

    target = str(day or "")[:10]
    if feed is None or len(target) < 10:
        return {}
    found: dict[str, float] = {}
    for symbol in symbols:
        history = [item for item in _history(feed, symbol) if isinstance(item, Mapping)]
        closes: list[tuple[str, float]] = []
        for item in history:
            session_day = str(item.get("date") or "")[:10]
            close = _positive(item.get("close"))
            if len(session_day) < 10 or close is None or session_day > target:
                continue
            closes.append((session_day, close))
        closes.sort(key=lambda item: item[0])
        if len(closes) < 2 or closes[-1][0] != target or closes[-2][1] <= 0:
            continue
        found[str(symbol).strip().upper()] = ((closes[-1][1] - closes[-2][1]) / closes[-2][1]) * 100.0
    return found


def _in_first_hour(moment: datetime) -> bool:
    phase = session_phase(moment)
    if phase not in {"preopen", "open"}:
        return False
    clock = moment.timetz().replace(tzinfo=None)
    return (clock.hour, clock.minute) < FIRST_HOUR_END


def _opening_surprises(
    feed: Any,
    live_quotes: list[Mapping[str, Any]] | None,
    listed: set[str],
    *,
    pure_only: bool,
    today: str,
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for quote in _live_rows(feed, live_quotes):
        scored = _surprise_row(quote, listed, pure_only=pure_only, today=today, feed=feed if live_quotes is None else None)
        if scored is not None:
            rows.append(scored)
    rows.sort(key=lambda row: (-float(row["change_percent"]), -float(row["liquidity_multiple"] or 0), str(row["symbol"])))
    return rows[:SURPRISE_LIMIT]


def _live_rows(feed: Any, live_quotes: list[Mapping[str, Any]] | None) -> list[Mapping[str, Any]]:
    if live_quotes is not None:
        return [row for row in live_quotes if isinstance(row, Mapping)]
    rows: list[dict[str, Any]] = []
    for symbol in _symbols(feed):
        quote = _quote(feed, symbol)
        if not quote:
            continue
        quote["symbol"] = quote.get("symbol") or symbol
        rows.append(quote)
    return rows


def _surprise_row(
    quote: Mapping[str, Any],
    listed: set[str],
    *,
    pure_only: bool,
    today: str,
    feed: Any,
) -> dict[str, Any] | None:
    symbol = str(quote.get("symbol") or "").strip().upper()
    name = str(quote.get("name") or company_name_for(symbol) or symbol)
    if (
        not symbol
        or symbol in listed
        or not is_tasi_main_symbol(symbol)
        or is_prohibited(symbol)
        or is_debt_instrument(symbol, name)
        or (pure_only and not is_pure(symbol))
    ):
        return None
    if str(quote.get("session_date") or "")[:10] != today:
        return None
    price = _shown_live_price(feed, symbol) if feed is not None else None
    if price is None:
        price = _positive(quote.get("last_price"))
    if price is None:
        return None
    change = _number(quote.get("change_percent"))
    previous = _positive(quote.get("prev_close"))
    if change is None and previous:
        change = ((price - previous) / previous) * 100.0
    opened = _positive(quote.get("open") or quote.get("session_open"))
    from_open = ((price - opened) / opened) * 100.0 if opened else None
    price_surge = (change is not None and change >= SURGE_CHANGE) or (from_open is not None and from_open >= SURGE_FROM_OPEN)
    if not price_surge or change is None or change <= 0:
        return None
    multiple = _liquidity_multiple(quote, feed, symbol)
    if multiple is None or multiple < SURGE_RVOL:
        return None
    status = classified_status(symbol)
    return {
        "symbol": symbol,
        "name": name,
        "last_price": round(price, 2),
        "change_percent": round(change, 2),
        "liquidity_multiple": round(multiple, 2),
        "badge": SURPRISE_BADGE,
        "origin": "opening_surprise",
        "reason": f"ارتفع {change:.1f}% مع سيولة {multiple:.1f}× في الساعة الأولى",
        "shariah_status": status,
        "shariah_label": shariah_label(symbol),
    }


def _shown_live_price(feed: Any, symbol: str) -> float | None:
    shower = getattr(feed, "_shown_price", None)
    if not callable(shower):
        return None
    try:
        return _positive(shower(symbol))
    except Exception:
        return None


def _liquidity_multiple(quote: Mapping[str, Any], feed: Any, symbol: str) -> float | None:
    ratio = _number(quote.get("volume_ratio"))
    if ratio is not None and ratio >= SURGE_RVOL:
        return ratio
    volume = _positive(quote.get("volume") or quote.get("session_volume"))
    average = _positive(quote.get("avg_volume"))
    if average is None and feed is not None:
        volumes = [_positive(bar.get("volume")) for bar in _history(feed, symbol)[-20:] if isinstance(bar, Mapping)]
        sample = [value for value in volumes if value]
        if len(sample) >= 10:
            average = sum(sample) / len(sample)
    if volume is None or average is None or average <= 0:
        return None
    share = volume / average
    if share < SURGE_VOLUME_SHARE:
        return None
    return share / FIRST_HOUR_SHARE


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
