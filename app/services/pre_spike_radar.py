"""Pre-spike accumulation radar with a limit-up fade / bull-trap guard.

Each bar is one TASI session. The reading looks for quiet accumulation before a
spike: held session lows, a strong close, a still-modest day change, a muted
volume lift, and a contracted range. A near-limit high that fades back toward
the prior close is a trap, and a live print that no longer matches the current
price basis is blocked rather than scored. This module does not call the
liquidity-hunt radar or any of its routes.
"""

from __future__ import annotations

from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_unlisted_symbol, sector_for
from app.services.tasi_clock import latest_completed_session, now_riyadh, session_phase
from app.services.tick_grid import tick_below, tick_size

LOOKBACK = 48
MIN_BARS = 2
MAX_ROWS = 24
CONSOLIDATION = 5
VOLUME_WINDOW = 20
RANGE_WINDOW = 20
RANGE_TEXT_WINDOW = 10
MACD_FAST = 12
MACD_SLOW = 26
MACD_SIGNAL = 9
LIQUIDITY_SUPPORT = 1.15
LIQUIDITY_MID = 0.80
SIDEWAYS_SPAN = 0.06
# Main-market daily limit is ±10%. A larger close-to-close step is a rebase/split.
REBASE_RATIO = 1.25
# Mid-series pockets (split then recovery) sit >3x away from the latest close.
POCKET_RATIO = 3.0
# Live/reference vs last close.
ALIGN_RATIO = 1.15
ANTI_BREAKDOWN = 0.99
CLOSE_LOCATION_MIN = 0.70
CHANGE_MIN_PCT = -0.5
CHANGE_MAX_PCT = 4.5
VOLUME_RATIO_MIN = 1.15
VOLUME_RATIO_MAX = 1.80
SQUEEZE_RATIO = 0.65
TRAP_HIGH_MULT = 1.085
TRAP_CLOSE_MULT = 1.01
TRAP_CLOSE_LOCATION = 0.40
READY_RATIO = 0.80
WATCH_RATIO = 0.60
STATUS_READY = "PRE_SPIKE_READY"
STATUS_WATCH = "WATCH"
STATUS_TRAP = "TRAP_WARNING"
STATUS_BLOCKED = "BLOCKED_BASIS"
_RANK = {STATUS_READY: 0, STATUS_WATCH: 1, STATUS_TRAP: 2, STATUS_BLOCKED: 3}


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


def _px(value: float) -> float:
    return round(float(value) + 1e-9, 2)


def _blocked(symbol: str, name: str | None = None, sector: str | None = None) -> bool:
    ticker = str(symbol or "").strip().upper()
    label = f"{name or ''} {sector or ''}"
    if not is_tasi_main_symbol(ticker):
        return True
    if is_unlisted_symbol(ticker) or is_prohibited(ticker) or is_debt_instrument(ticker, name, sector):
        return True
    return "صندوق" in label


def _ohlc_bars(history: Any) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    if not isinstance(history, list):
        return rows
    for item in history:
        if not isinstance(item, dict):
            continue
        close = _positive(item.get("close") or item.get("last_price"))
        if close is None:
            continue
        open_ = _positive(item.get("open")) or close
        high = _positive(item.get("high"))
        low = _positive(item.get("low"))
        complete = high is not None and low is not None
        high = max(high or close, open_, close)
        low = min(low or close, open_, close)
        if high < low:
            continue
        bar: dict[str, Any] = {
            "open": open_,
            "high": high,
            "low": low,
            "close": close,
            "complete": complete and high > low,
        }
        day = str(item.get("date") or item.get("session_date") or "")[:10]
        if len(day) >= 10:
            bar["date"] = day
        volume = _positive(item.get("volume") or item.get("session_volume"))
        if volume is not None:
            bar["volume"] = volume
        rows.append(bar)
    return rows


def _off_basis(price: float, basis: float, limit: float) -> bool:
    if price <= 0 or basis <= 0:
        return True
    ratio = price / basis
    return ratio >= limit or ratio <= 1 / limit


def _rebase_cut(bars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep only the latest price basis after a split/rebase step in close history."""

    cut = 0
    for index in range(1, len(bars)):
        previous = float(bars[index - 1]["close"])
        current = float(bars[index]["close"])
        if previous <= 0 or current <= 0:
            continue
        ratio = current / previous
        if ratio >= REBASE_RATIO or ratio <= 1 / REBASE_RATIO:
            cut = index
    return bars[cut:]


def _basis_consistent_tail(bars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Drop a mid-series split pocket and keep the tail that matches the latest close."""

    if not bars:
        return []
    latest = float(bars[-1]["close"])
    start = len(bars) - 1
    while start > 0:
        previous = float(bars[start - 1]["close"])
        current = float(bars[start]["close"])
        if _off_basis(previous, current, REBASE_RATIO) or _off_basis(previous, latest, POCKET_RATIO):
            break
        start -= 1
    return bars[start:]


def _current_basis_bars(history: Any) -> list[dict[str, Any]]:
    bars = _basis_consistent_tail(_rebase_cut(_ohlc_bars(history)))
    if len(bars) > LOOKBACK:
        return bars[-LOOKBACK:]
    return bars


def _ratio_aligned(left: float, right: float, limit: float = ALIGN_RATIO) -> bool:
    if left <= 0 or right <= 0:
        return False
    ratio = left / right
    return (1 / limit) <= ratio <= limit


def _live_bar(live_row: dict[str, Any] | None) -> dict[str, Any] | None:
    if not isinstance(live_row, dict):
        return None
    open_ = _positive(live_row.get("open"))
    high = _positive(live_row.get("high"))
    low = _positive(live_row.get("low"))
    close = _positive(live_row.get("last_price") or live_row.get("close"))
    day = str(live_row.get("session_date") or live_row.get("date") or "")[:10]
    if open_ is None or high is None or low is None or close is None:
        return None
    high = max(high, open_, close)
    low = min(low, open_, close)
    bar: dict[str, Any] = {
        "open": open_,
        "high": high,
        "low": low,
        "close": close,
        "complete": high > low,
    }
    if len(day) >= 10:
        bar["date"] = day
    volume = _positive(live_row.get("volume") or live_row.get("session_volume"))
    if volume is not None:
        bar["volume"] = volume
    return bar


def _series_with_live(bars: list[dict[str, Any]], live_row: dict[str, Any] | None) -> list[dict[str, Any]]:
    today = _live_bar(live_row)
    if today is None:
        return bars
    if bars and str(bars[-1].get("date") or "")[:10] and today.get("date") == bars[-1].get("date"):
        merged = dict(bars[-1])
        merged.update(today)
        return [*bars[:-1], merged]
    if bars and not today.get("date"):
        merged = dict(bars[-1])
        merged.update({key: today[key] for key in ("open", "high", "low", "close", "complete")})
        if today.get("volume") is not None:
            merged["volume"] = today["volume"]
        return [*bars[:-1], merged]
    return [*bars, today]


def _prev_close(
    bars: list[dict[str, Any]],
    live_row: dict[str, Any] | None,
    *,
    allow_live: bool = True,
) -> float | None:
    if allow_live:
        live_prev = _positive((live_row or {}).get("prev_close") or (live_row or {}).get("previous_close"))
        if live_prev is not None:
            return live_prev
    if len(bars) >= 2:
        return float(bars[-2]["close"])
    return None


def _close_location(high: float, low: float, close: float) -> float:
    return (close - low) / max(high - low, 1e-6)


def _change_pct(
    close: float,
    prev_close: float,
    live_row: dict[str, Any] | None,
    *,
    allow_live: bool = True,
) -> float | None:
    if allow_live:
        live_change = _num((live_row or {}).get("change_percent") or (live_row or {}).get("change_pct"))
        if live_change is not None:
            return live_change
    if prev_close <= 0:
        return None
    return (close / prev_close - 1.0) * 100.0


def _volume_ratio_20d(bars: list[dict[str, Any]]) -> float | None:
    if len(bars) < VOLUME_WINDOW + 1:
        return None
    current = _positive(bars[-1].get("volume"))
    history = [_positive(bar.get("volume")) for bar in bars[-(VOLUME_WINDOW + 1) : -1]]
    if current is None or any(value is None for value in history):
        return None
    average = sum(float(value) for value in history) / VOLUME_WINDOW
    if average <= 0:
        return None
    return current / average


def _current_volume(
    bars: list[dict[str, Any]],
    live_row: dict[str, Any] | None,
    *,
    allow_live: bool = True,
) -> float | None:
    if bars:
        bar_volume = _positive(bars[-1].get("volume"))
        if bar_volume is not None and not allow_live:
            return bar_volume
    if allow_live:
        live_volume = _positive((live_row or {}).get("volume") or (live_row or {}).get("session_volume"))
        if live_volume is not None:
            return live_volume
    if bars:
        return _positive(bars[-1].get("volume"))
    return None


def _volume_text(value: Any) -> str | None:
    volume = _positive(value)
    if volume is None:
        return None
    if volume >= 1_000_000_000:
        return f"{volume / 1_000_000_000:.2f}B"
    if volume >= 1_000_000:
        return f"{volume / 1_000_000:.2f}M"
    if volume >= 1_000:
        return f"{volume / 1_000:.2f}K"
    return str(int(round(volume)))


def _liquidity_text(volume_ratio: float | None) -> str | None:
    if volume_ratio is None:
        return None
    if volume_ratio > VOLUME_RATIO_MAX:
        return "غير هادئ"
    if VOLUME_RATIO_MIN <= volume_ratio <= VOLUME_RATIO_MAX:
        return "داعم"
    if volume_ratio >= LIQUIDITY_MID:
        return "متوسط"
    return "ضعيف"


def _ema_series(values: list[float], period: int) -> list[float]:
    if period < 1 or len(values) < period:
        return []
    k = 2.0 / (period + 1)
    out = [sum(values[:period]) / period]
    for value in values[period:]:
        out.append(value * k + out[-1] * (1.0 - k))
    return out


def _macd_histogram_pair(closes: list[float]) -> tuple[float, float] | None:
    if len(closes) < MACD_SLOW + MACD_SIGNAL:
        return None
    fast = _ema_series(closes, MACD_FAST)
    slow = _ema_series(closes, MACD_SLOW)
    if not fast or not slow:
        return None
    macd_line = [left - right for left, right in zip(fast[-len(slow) :], slow)]
    signal = _ema_series(macd_line, MACD_SIGNAL)
    if len(signal) < 2:
        return None
    aligned = macd_line[-len(signal) :]
    current = aligned[-1] - signal[-1]
    previous = aligned[-2] - signal[-2]
    if current != current or previous != previous:
        return None
    return current, previous


def _momentum_text(bars: list[dict[str, Any]]) -> str | None:
    closes = [float(bar["close"]) for bar in bars if _positive(bar.get("close")) is not None]
    pair = _macd_histogram_pair(closes)
    if pair is None:
        return None
    current, previous = pair
    hist = f"{current:+.3f}"
    if current > previous:
        return f"تحسن ({hist} هيستوغرام)"
    if current < previous:
        return f"تراجع ({hist} هيستوغرام)"
    return f"مستقر ({hist} هيستوغرام)"


def _sideways_sessions(bars: list[dict[str, Any]], squeeze: bool | None) -> int | None:
    complete = _complete_bars(bars)
    if len(complete) < CONSOLIDATION:
        return None
    window = complete[-min(RANGE_TEXT_WINDOW, len(complete)) :]
    last = float(window[-1]["close"])
    if last <= 0:
        return None
    span = (max(float(bar["high"]) for bar in window) - min(float(bar["low"]) for bar in window)) / last
    if squeeze is True or span <= SIDEWAYS_SPAN:
        return len(window)
    return None


def _range_text(bars: list[dict[str, Any]], squeeze: bool | None) -> str | None:
    complete = _complete_bars(bars)
    if len(complete) < CONSOLIDATION:
        return None
    sessions = min(RANGE_TEXT_WINDOW, len(complete))
    sideways = _sideways_sessions(bars, squeeze)
    if sideways is not None:
        return f"سياق عرضي {sideways} جلسات"
    return f"مدى متسع {sessions} جلسات"


def _bullish_engulfing(bars: list[dict[str, Any]]) -> bool:
    complete = _complete_bars(bars)
    if len(complete) < 2:
        return False
    previous = complete[-2]
    candle = complete[-1]
    prev_open = float(previous["open"])
    prev_close = float(previous["close"])
    open_ = float(candle["open"])
    close = float(candle["close"])
    if not (prev_close < prev_open and close > open_):
        return False
    prev_body = prev_open - prev_close
    body = close - open_
    return open_ <= prev_close and close >= prev_open and body > prev_body


def _note(
    *,
    status: str,
    bars: list[dict[str, Any]],
    squeeze: bool | None,
    is_bull_trap: bool,
    checks: dict[str, Any] | None = None,
    blocked_note: str | None = None,
) -> str | None:
    if status == STATUS_BLOCKED:
        return blocked_note or "السعر الحي لا يطابق أساس السجل الحالي"
    if status == STATUS_TRAP or is_bull_trap:
        return "ارتفاع قريب من الحد ثم إغلاق متراجع"
    flags = checks or {}
    if flags.get("quiet_volume_surge") is None or flags.get("squeeze") is None:
        return "القراءة ناقصة: الحجم أو المدى غير متوفر"
    missed: list[str] = []
    if flags.get("anti_breakdown") is False:
        missed.append("كسر القاع")
    if flags.get("close_location") is False:
        missed.append("إغلاق ضعيف")
    if flags.get("pre_spike_band") is False:
        missed.append("خارج نطاق ما قبل الانفجار")
    if flags.get("quiet_volume_surge") is False:
        missed.append("الحجم غير هادئ")
    if flags.get("squeeze") is False:
        missed.append("المدى غير مضغوط")
    engulfing = _bullish_engulfing(bars)
    sideways = _sideways_sessions(bars, squeeze) is not None
    if status == STATUS_READY and not missed:
        if engulfing and sideways:
            return "ابتلاع صاعد داخل نطاق عرضي"
        return "تجميع هادئ مكتمل الشروط"
    if missed:
        prefix = "ترقب" if status == STATUS_WATCH else "غير مكتمل"
        return f"{prefix} · ينقص { '، '.join(missed)}"
    if engulfing and sideways:
        return "ابتلاع صاعد داخل نطاق عرضي"
    if engulfing:
        return "ابتلاع صاعد"
    if status == STATUS_WATCH:
        return "ترقب اكتمال شروط التجميع"
    return None


def _closed_like(phase: str | None = None) -> bool:
    return (phase or session_phase()) in {"weekend", "closed", "preopen"}


def _canonical_history(series: Any, live_row: dict[str, Any] | None) -> Any:
    daily = (live_row or {}).get("daily_history")
    if isinstance(daily, list) and len(daily) >= MIN_BARS:
        return daily
    return series


def _price_matches_close(price: float, close: float) -> bool:
    tick = tick_size(close)
    return abs(float(price) - float(close)) <= tick + 1e-9


def _bar_date(bars: list[dict[str, Any]]) -> str:
    if not bars:
        return ""
    return str(bars[-1].get("date") or "")[:10]


def _integrity_block(
    history_bars: list[dict[str, Any]],
    bars: list[dict[str, Any]],
    live_row: dict[str, Any] | None,
    phase: str,
) -> str | None:
    if not history_bars:
        return "لا توجد شموع مكتملة للقراءة"
    last = history_bars[-1]
    if not last.get("complete"):
        return "شمعة الجلسة غير مكتملة"
    last_day = _bar_date(history_bars)
    last_close = float(last["close"])
    live_price = _positive((live_row or {}).get("last_price") or (live_row or {}).get("close"))
    completed = latest_completed_session().isoformat()
    today = now_riyadh().date().isoformat()
    if _closed_like(phase):
        if len(last_day) < 10 or last_day != completed:
            return "سجل الشموع لا يغطي جلسة الإغلاق المعتمدة"
        # Closed quotes may still hold an older cache print. The completed candle
        # is the price basis; only a rebase-scale mismatch is a real conflict.
        if live_price is not None and not _ratio_aligned(live_price, last_close):
            return "السعر الحي لا يطابق أساس السجل الحالي"
        return None
    scored_day = _bar_date(bars)
    if scored_day not in {today, completed}:
        return "سجل الشموع لا يغطي جلسة التداول الحالية"
    if _basis_blocked(history_bars, live_row):
        return "السعر الحي لا يطابق أساس السجل الحالي"
    if live_price is not None and scored_day == today:
        scored_close = float(bars[-1]["close"])
        if not _price_matches_close(live_price, scored_close):
            return "السعر الحي لا يطابق شمعة الجلسة"
    return None


def _annotation_fields(
    bars: list[dict[str, Any]],
    live_row: dict[str, Any] | None,
    *,
    status: str,
    volume_ratio: float | None,
    squeeze: bool | None,
    is_bull_trap: bool,
    checks: dict[str, Any] | None = None,
    blocked_note: str | None = None,
    allow_live_volume: bool = True,
) -> dict[str, Any]:
    volume = _current_volume(bars, live_row, allow_live=allow_live_volume)
    ratio = None if volume_ratio is None else round(volume_ratio, 4)
    return {
        "volume": _volume_text(volume),
        "volume_ratio_20d": ratio,
        "liquidity_text": _liquidity_text(volume_ratio),
        "momentum_text": _momentum_text(bars),
        "range_text": _range_text(bars, squeeze),
        "note": _note(
            status=status,
            bars=bars,
            squeeze=squeeze,
            is_bull_trap=is_bull_trap,
            checks=checks,
            blocked_note=blocked_note,
        ),
        "bar_date": _bar_date(bars) or None,
    }


def _scan_stamp() -> tuple[str, str, str]:
    scanned = now_riyadh()
    phase = session_phase(scanned)
    session_day = scanned.date() if phase in {"preopen", "open", "auction"} else latest_completed_session(scanned)
    return scanned.isoformat(timespec="seconds"), session_day.isoformat(), phase


def _complete_bars(bars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [bar for bar in bars if bar.get("complete")]


def _avg_range(bars: list[dict[str, Any]]) -> float | None:
    ranges = [float(bar["high"]) - float(bar["low"]) for bar in bars if bar.get("complete")]
    if not ranges or any(span <= 0 for span in ranges):
        return None
    return sum(ranges) / len(ranges)


def _squeeze_ok(bars: list[dict[str, Any]]) -> bool | None:
    complete = _complete_bars(bars)
    if len(complete) < RANGE_WINDOW:
        return None
    short = _avg_range(complete[-CONSOLIDATION:])
    long = _avg_range(complete[-RANGE_WINDOW:])
    if short is None or long is None or long <= 0:
        return None
    return short <= SQUEEZE_RATIO * long


def _hard_stop(bars: list[dict[str, Any]]) -> float | None:
    complete = _complete_bars(bars)
    window = complete[-CONSOLIDATION:] if len(complete) >= CONSOLIDATION else complete
    lows = [float(bar["low"]) for bar in window if _positive(bar.get("low")) is not None]
    if not lows:
        return None
    return min(lows)


def _basis_blocked(
    history_bars: list[dict[str, Any]],
    live_row: dict[str, Any] | None,
) -> bool:
    live_price = _positive((live_row or {}).get("last_price") or (live_row or {}).get("close"))
    if not history_bars:
        return False
    last_close = float(history_bars[-1]["close"])
    if live_price is not None and not _ratio_aligned(live_price, last_close):
        return True
    live_day = str((live_row or {}).get("session_date") or "")[:10]
    last_day = str(history_bars[-1].get("date") or "")[:10]
    if len(live_day) >= 10 and len(last_day) >= 10 and live_day < last_day:
        return True
    for key in ("open", "high", "low"):
        value = _positive((live_row or {}).get(key))
        if value is not None and _off_basis(value, last_close, ALIGN_RATIO):
            return True
    return False


def _masked_levels() -> dict[str, Any]:
    return {"stop_loss": None, "entry_zone": None, "invalidation": None}


def _levels(close: float, high: float, hard_stop: float | None) -> dict[str, Any]:
    if hard_stop is None:
        return _masked_levels()
    stop = tick_below(hard_stop)
    zone_high = high if high >= close else close
    return {
        "stop_loss": stop,
        "entry_zone": {"from": _px(close), "to": _px(zone_high)},
        "invalidation": _px(hard_stop),
    }


def _normalized_score(passed: int, available: int) -> tuple[int, float]:
    if available <= 0:
        return 0, 0.0
    ratio = passed / available
    if available == 5:
        return passed, ratio
    if ratio >= 0.999:
        return 5, ratio
    if ratio >= READY_RATIO:
        return 4, ratio
    if ratio >= WATCH_RATIO:
        return 3, ratio
    return max(0, min(5, int(round(ratio * 5)))), ratio


def _blocked_payload(
    ticker: str,
    live: dict[str, Any],
    bars: list[dict[str, Any]],
    note: str,
    *,
    allow_live_volume: bool,
) -> dict[str, Any]:
    live_price = _positive(live.get("last_price") or live.get("close"))
    candle_close = _positive(bars[-1].get("close")) if bars else None
    shown = candle_close if _closed_like() and candle_close is not None else live_price
    volume_ratio = _volume_ratio_20d(bars)
    squeeze = _squeeze_ok(bars)
    payload = {
        "symbol": ticker,
        "status": STATUS_BLOCKED,
        "score": 0,
        "score_max": 5,
        "is_bull_trap": False,
        "last_price": _px(shown) if shown is not None else None,
        "change_pct": None,
        **_masked_levels(),
    }
    payload.update(
        _annotation_fields(
            bars,
            live,
            status=STATUS_BLOCKED,
            volume_ratio=volume_ratio,
            squeeze=squeeze,
            is_bull_trap=False,
            blocked_note=note,
            allow_live_volume=allow_live_volume,
        )
    )
    return payload


def evaluate_pre_spike(
    symbol: str,
    series: Any,
    live_row: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Score one name for pre-spike accumulation, a trap, or a blocked basis."""

    ticker = str(symbol or "").strip().upper()
    live = live_row if isinstance(live_row, dict) else {}
    phase = session_phase()
    closed_like = _closed_like(phase)
    history_bars = _current_basis_bars(_canonical_history(series, live))
    live_price = _positive(live.get("last_price") or live.get("close"))
    bars = history_bars if closed_like else _series_with_live(history_bars, live)
    blocked_note = _integrity_block(history_bars, bars, live, phase)
    if blocked_note:
        return _blocked_payload(
            ticker,
            live,
            bars or history_bars,
            blocked_note,
            allow_live_volume=not closed_like,
        )
    if len(bars) < MIN_BARS:
        return None
    current = bars[-1]
    if not current.get("complete"):
        return None
    open_ = float(current["open"])
    high = float(current["high"])
    low = float(current["low"])
    close = float(current["close"])
    prev_close = _prev_close(bars, live, allow_live=not closed_like)
    if prev_close is None or prev_close <= 0:
        return None
    location = _close_location(high, low, close)
    change_pct = _change_pct(close, prev_close, live, allow_live=not closed_like)
    volume_ratio = _volume_ratio_20d(bars)
    squeeze = _squeeze_ok(bars)
    hard_stop = _hard_stop(bars)
    is_bull_trap = high >= prev_close * TRAP_HIGH_MULT and (
        close <= prev_close * TRAP_CLOSE_MULT or location <= TRAP_CLOSE_LOCATION
    )
    checks = {
        "anti_breakdown": low >= open_ * ANTI_BREAKDOWN,
        "close_location": location >= CLOSE_LOCATION_MIN,
        "pre_spike_band": change_pct is not None and CHANGE_MIN_PCT <= change_pct <= CHANGE_MAX_PCT,
        "quiet_volume_surge": None if volume_ratio is None else VOLUME_RATIO_MIN <= volume_ratio <= VOLUME_RATIO_MAX,
        "squeeze": squeeze,
    }
    measured = [flag for flag in checks.values() if flag is not None]
    available = len(measured)
    passed = sum(1 for flag in measured if flag)
    score, ratio = _normalized_score(passed, available)
    shown_price = close if closed_like or live_price is None else live_price
    payload: dict[str, Any] = {
        "symbol": ticker,
        "status": STATUS_WATCH,
        "score": score,
        "score_max": 5,
        "checks_passed": passed,
        "checks_available": available,
        "is_bull_trap": is_bull_trap,
        "last_price": _px(shown_price),
        "change_pct": None if change_pct is None else round(change_pct, 2),
        "close_location": round(location, 4),
        "volume_ratio_20d": None if volume_ratio is None else round(volume_ratio, 4),
        "hard_stop": None if hard_stop is None else _px(hard_stop),
        "checks": checks,
    }
    if is_bull_trap:
        payload["status"] = STATUS_TRAP
        payload.update(_masked_levels())
        payload.update(
            _annotation_fields(
                bars,
                live,
                status=STATUS_TRAP,
                volume_ratio=volume_ratio,
                squeeze=squeeze,
                is_bull_trap=True,
                checks=checks,
                allow_live_volume=not closed_like,
            )
        )
        return payload
    ready = available == 5 and passed == 5
    if ready:
        payload["status"] = STATUS_READY
        payload["score"] = 5
    elif ratio >= WATCH_RATIO:
        payload["status"] = STATUS_WATCH
    else:
        return None
    payload.update(_levels(close, high, hard_stop))
    payload.update(
        _annotation_fields(
            bars,
            live,
            status=str(payload["status"]),
            volume_ratio=volume_ratio,
            squeeze=squeeze,
            is_bull_trap=False,
            checks=checks,
            allow_live_volume=not closed_like,
        )
    )
    return payload


def _row_rank(row: dict[str, Any]) -> tuple[int, int, str]:
    return (
        _RANK.get(str(row.get("status") or ""), 9),
        -int(row.get("score") or 0),
        str(row.get("symbol") or ""),
    )


def _scan_rows(data: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep the ranked head, and still return every blocked-basis row for the closed scan."""

    head = data[:MAX_ROWS]
    seen = {str(row.get("symbol") or "") for row in head}
    blocked = [
        row
        for row in data[MAX_ROWS:]
        if str(row.get("status") or "") == STATUS_BLOCKED and str(row.get("symbol") or "") not in seen
    ]
    return [*head, *blocked]


def scan_pre_spike_radar(
    feed: Any = None,
    *,
    snapshots: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    scanned_at, session_date, phase = _scan_stamp()
    hint = (
        "رادار التجميع قبل الانفجار وحارس المصيدة: تجميع هادئ بمدى ضيق وحجم معتدل "
        "قبل قفزة سعرية. تحذير المصيدة عند ارتفاع قريب من الحد ثم إغلاق متراجع. "
        "تُحجب المستويات عند اختلاف أساس السعر."
    )
    try:
        raw = snapshots if snapshots is not None else _snapshots(feed)
        data: list[dict[str, Any]] = []
        seen: set[str] = set()
        for item in raw or []:
            if not isinstance(item, dict):
                continue
            symbol = str(item.get("symbol") or "").strip().upper()
            listed = company_name_for(symbol)
            name = str(item.get("name") or listed or symbol)
            sector = str(item.get("sector") or sector_for(symbol) or "")
            if _blocked(symbol, name, sector) or _blocked(symbol, listed, sector):
                continue
            try:
                reading = evaluate_pre_spike(symbol, item.get("history"), item)
            except Exception:
                continue
            if reading is None or symbol in seen:
                continue
            seen.add(symbol)
            data.append({"symbol": symbol, "name": name, "sector": sector, **reading})
        data.sort(key=_row_rank)
        bar_dates = [str(row.get("bar_date") or "")[:10] for row in data if str(row.get("bar_date") or "")[:10]]
        status_counts = {
            STATUS_READY: 0,
            STATUS_WATCH: 0,
            STATUS_TRAP: 0,
            STATUS_BLOCKED: 0,
        }
        for row in data:
            status = str(row.get("status") or "")
            if status in status_counts:
                status_counts[status] += 1
        return {
            "success": True,
            "hint": hint,
            "scanned_at": scanned_at,
            "session_date": session_date,
            "session_phase": phase,
            "data_as_of": max(bar_dates) if bar_dates else None,
            "count": len(data),
            "status_counts": status_counts,
            "data": _scan_rows(data),
        }
    except Exception:
        return {
            "success": False,
            "hint": hint,
            "scanned_at": scanned_at,
            "session_date": session_date,
            "session_phase": phase,
            "count": 0,
            "data": [],
        }


def _snapshots(feed: Any) -> list[dict[str, Any]]:
    if feed is None:
        return []
    universe = getattr(feed, "_universe_symbols", None)
    quotes = getattr(feed, "_quotes", None)
    if not callable(universe) or quotes is None or not callable(getattr(quotes, "close_history", None)):
        return []
    rows: list[dict[str, Any]] = []
    get_fn = getattr(quotes, "get", None)
    daily_reader = getattr(feed, "daily_closes", None)
    for symbol in universe() or []:
        ticker = str(symbol or "").strip().upper()
        stored = get_fn(ticker) if callable(get_fn) else {}
        stored = stored if isinstance(stored, dict) else {}
        live = _tape(feed, ticker)
        daily_history: list[Any] = []
        if callable(daily_reader):
            try:
                loaded = daily_reader(ticker)
            except Exception:
                loaded = []
            if isinstance(loaded, list):
                daily_history = loaded
        close_history = quotes.close_history(ticker)
        history = daily_history if len(daily_history) >= MIN_BARS else close_history
        candle_close = None
        if history:
            last_bar = history[-1] if isinstance(history[-1], dict) else {}
            candle_close = last_bar.get("close")
        closed_like = _closed_like()
        rows.append(
            {
                "symbol": ticker,
                "name": company_name_for(ticker) or stored.get("name") or ticker,
                "sector": sector_for(ticker),
                "last_price": candle_close if closed_like and candle_close is not None else (live.get("last_price") or stored.get("last_price")),
                "open": live.get("open") or stored.get("open"),
                "high": live.get("high") or stored.get("high"),
                "low": live.get("low") or stored.get("low"),
                "volume": live.get("session_volume") or live.get("volume") or stored.get("volume"),
                "change_percent": live.get("change_percent") or stored.get("change_percent"),
                "prev_close": live.get("prev_close") or stored.get("prev_close"),
                "session_date": live.get("session_date") or stored.get("session_date"),
                "history": history,
                "daily_history": daily_history,
            }
        )
    return rows


def _tape(feed: Any, symbol: str) -> dict[str, Any]:
    tapes = getattr(feed, "_tapes", None)
    tape = tapes.get(symbol) if isinstance(tapes, dict) else None
    snap = getattr(tape, "snapshot", None)
    if not callable(snap):
        return {}
    try:
        payload = snap()
    except Exception:
        return {}
    return payload if isinstance(payload, dict) else {}
