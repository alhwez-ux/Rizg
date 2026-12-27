"""Intraday multi-swing scalps. A wave counts only after a real reversal.

The minimum amplitude is the larger of a 1.2% price move and 0.35× the ATR
baseline, rounded up to the 0.01 tick. Micro-oscillations never add a wave.
"""

from __future__ import annotations

import math
import threading
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import classified_status, company_name_for, is_prohibited, is_pure, sector_for, shariah_label
from app.services.tasi_clock import now_riyadh, phase_label, session_phase
from app.services.tick_grid import tick_floor

RANGE_WEIGHT = 0.35
VOLUME_WEIGHT = 0.30
WAVE_WEIGHT = 0.20
EXEC_WEIGHT = 0.15
MIN_SCORE = 58
SCAN_LIMIT = 24
EMA_FAST = 10
EMA_SLOW = 20
EXT_EMA10 = 0.05
EXT_EMA20 = 0.08
GAIN_CAUTION = 3.5
RR_FLOOR = 1.2
PCT_FLOOR = 0.012
ATR_FRACTION = 0.35
TICK = 0.01
SESSION_MINUTES = 300.0

OPEN_HINT = (
    "مضاربة لحظية أثناء الجلسة. الموجة تُحتسب بعد انعكاس لا يقل عن 1.2٪ من السعر أو 0.35 من متوسط المدى، أيهما أكبر."
)
CLOSED_HINT = "يظهر أثناء جلسة التداول فقط، من 10:00 إلى 15:00 بتوقيت الرياض."


@dataclass
class SwingState:
    session_date: str
    anchor: float
    extreme: float
    direction: int
    waves: int
    up_waves: int
    down_waves: int
    threshold: float


class SessionSwingBook:
    """Swing state since the open. The threshold only gets stricter within a session."""

    def __init__(self) -> None:
        self._guard = threading.Lock()
        self._states: dict[str, SwingState] = {}

    def observe(self, symbol: str, price: float, *, threshold: float, session_date: str) -> dict[str, Any]:
        ticker = str(symbol or "").strip().upper()
        with self._guard:
            state = step_swing(self._states.get(ticker), price, threshold, session_date)
            if ticker:
                self._states[ticker] = state
            return swing_view(state)

    def replay(self, symbol: str, prices: list[float], *, threshold: float, session_date: str) -> dict[str, Any]:
        ticker = str(symbol or "").strip().upper()
        with self._guard:
            if self._states.get(ticker) and self._states[ticker].session_date == session_date:
                return swing_view(self._states[ticker])
            state: SwingState | None = None
            for price in prices:
                state = step_swing(state, price, threshold, session_date)
            if state is None:
                state = step_swing(None, 0.0, threshold, session_date)
            if ticker:
                self._states[ticker] = state
            return swing_view(state)

    def snapshot(self, symbol: str, session_date: str) -> dict[str, Any] | None:
        ticker = str(symbol or "").strip().upper()
        with self._guard:
            state = self._states.get(ticker)
            if state is None or state.session_date != session_date:
                return None
            return swing_view(state)


def wave_threshold(price: float, atr: float | None) -> float:
    """Largest of 1.2% and 0.35× ATR, rounded up to the next 0.01 tick."""

    if price <= 0:
        return TICK
    raw = price * PCT_FLOOR
    if atr is not None and atr > 0:
        raw = max(raw, atr * ATR_FRACTION)
    steps = math.ceil((raw / TICK) - 1e-9)
    return max(TICK, round(steps * TICK, 2))


def step_swing(state: SwingState | None, price: float, threshold: float, session_date: str) -> SwingState:
    locked = wave_threshold(price, None) if threshold <= 0 else max(TICK, round(threshold, 2))
    if state is None or state.session_date != session_date or price <= 0:
        return SwingState(session_date, price if price > 0 else 0.0, price if price > 0 else 0.0, 0, 0, 0, 0, locked)
    locked = max(state.threshold, locked)
    state.threshold = locked
    if state.direction == 0:
        if price >= state.anchor + locked:
            state.direction = 1
            state.extreme = price
        elif price <= state.anchor - locked:
            state.direction = -1
            state.extreme = price
        return state
    if state.direction > 0:
        if price >= state.extreme:
            state.extreme = price
            return state
        leg = state.extreme - state.anchor
        if state.extreme - price >= locked and leg >= locked:
            state.up_waves += 1
            state.waves += 1
            state.anchor = state.extreme
            state.extreme = price
            state.direction = -1
        return state
    if price <= state.extreme:
        state.extreme = price
        return state
    leg = state.anchor - state.extreme
    if price - state.extreme >= locked and leg >= locked:
        state.down_waves += 1
        state.waves += 1
        state.anchor = state.extreme
        state.extreme = price
        state.direction = 1
    return state


def measure_prices(prices: list[float], *, threshold: float, session_date: str = "session") -> dict[str, Any]:
    state: SwingState | None = None
    for price in prices:
        state = step_swing(state, float(price), threshold, session_date)
    if state is None:
        state = step_swing(None, 0.0, threshold, session_date)
    return swing_view(state)


def swing_view(state: SwingState) -> dict[str, Any]:
    code, label = stage_for(state.waves)
    return {
        "wave_count": state.waves,
        "up_waves": state.up_waves,
        "down_waves": state.down_waves,
        "stage": code,
        "stage_label": label,
        "threshold": state.threshold,
    }


def stage_for(waves: int) -> tuple[str, str]:
    if waves <= 1:
        return "early", "بداية الموجات"
    if waves <= 4:
        return "active", "موجات نشطة"
    return "stretched", "تمدد مرتفع / حذر"


def score_snapshot(snapshot: dict[str, Any], *, moment: datetime | None = None, pure_only: bool = False) -> dict[str, Any] | None:
    symbol = str(snapshot.get("symbol") or "").strip().upper()
    if not symbol or not is_tasi_main_symbol(symbol) or is_prohibited(symbol):
        return None
    status = classified_status(symbol)
    if pure_only and not is_pure(symbol):
        return None
    price = _positive(snapshot.get("last_price") or snapshot.get("price"))
    high = _positive(snapshot.get("high") or snapshot.get("session_high"))
    low = _positive(snapshot.get("low") or snapshot.get("session_low"))
    atr = _positive(snapshot.get("atr") or snapshot.get("range_baseline"))
    if price is None or high is None or low is None or high < low:
        return None
    high = max(high, price)
    low = min(low, price)
    span = high - low
    if span <= 0 or atr is None:
        return None
    threshold = wave_threshold(price, atr)
    if snapshot.get("wave_count") is None and isinstance(snapshot.get("prices"), list):
        measured = measure_prices([float(item) for item in snapshot["prices"]], threshold=threshold)
    else:
        measured = {
            "wave_count": int(snapshot.get("wave_count") or 0),
            "up_waves": int(snapshot.get("up_waves") or 0),
            "down_waves": int(snapshot.get("down_waves") or 0),
        }
        code, label = stage_for(measured["wave_count"])
        measured["stage"] = snapshot.get("stage") or code
        measured["stage_label"] = snapshot.get("stage_label") or label
    volume = _positive(snapshot.get("volume") or snapshot.get("session_volume"))
    average = _positive(snapshot.get("average_volume") or snapshot.get("avg_volume"))
    if volume is None or average is None:
        return None
    fraction = _elapsed_fraction(moment)
    rvol = (volume / average) / fraction
    value = _positive(snapshot.get("value_traded") or snapshot.get("session_value"))
    if value is None:
        value = price * volume
    vwap = _positive(snapshot.get("vwap") or snapshot.get("session_vwap"))
    range_score = _unit(span / atr, 0.7, 2.0)
    if span / price < 0.008:
        range_score = 0.0
    volume_score = _unit(rvol, 0.8, 2.2)
    crossed = bool(vwap is not None and low < vwap < high)
    wave_score = _wave_score(int(measured["wave_count"]), crossed)
    exec_score = _exec_score(price, snapshot.get("bid"), snapshot.get("ask"), value)
    score = round(
        RANGE_WEIGHT * range_score
        + VOLUME_WEIGHT * volume_score
        + WAVE_WEIGHT * wave_score
        + EXEC_WEIGHT * exec_score
    )
    if score < MIN_SCORE:
        return None
    entry = _money(price)
    risk = threshold
    target = tick_floor(entry + risk * 1.3)
    stop = tick_floor(entry - risk)
    if not (target > entry > stop > 0):
        return None
    hist_pct = _positive(snapshot.get("hist_range_pct"))
    prev_close = _positive(snapshot.get("prev_close") or snapshot.get("previous_close"))
    change_pct = _number(snapshot.get("change_percent") or snapshot.get("change_pct"))
    if change_pct is None and prev_close:
        change_pct = (price - prev_close) / prev_close * 100.0
    inflow = _number(snapshot.get("inflow"))
    outflow = _number(snapshot.get("outflow"))
    if inflow is None or outflow is None:
        inst_in = _number(snapshot.get("institutional_inflow"))
        retail_in = _number(snapshot.get("retail_inflow"))
        inst_out = _number(snapshot.get("institutional_outflow"))
        retail_out = _number(snapshot.get("retail_outflow"))
        if inflow is None and (inst_in is not None or retail_in is not None):
            inflow = (inst_in or 0.0) + (retail_in or 0.0)
        if outflow is None and (inst_out is not None or retail_out is not None):
            outflow = (inst_out or 0.0) + (retail_out or 0.0)
    net_inflow = _number(snapshot.get("net_flow"))
    if net_inflow is None:
        net_inflow = _number(snapshot.get("net_inflow"))
    if net_inflow is None and inflow is not None and outflow is not None:
        net_inflow = inflow - outflow
    if net_inflow is None:
        flow_pct = _number(snapshot.get("liquidity_flow"))
        if flow_pct is not None and value:
            net_inflow = value * (flow_pct / 100.0)
    flow_known = (inflow or 0) > 0 or (outflow or 0) > 0 or (net_inflow not in (None, 0))
    if not flow_known and value and change_pct is not None:
        net_inflow = value if change_pct >= 0 else -value
    ema10, ema20 = _ema_pair(snapshot.get("closes"), price)
    ema_aligned = bool(ema10 is not None and ema20 is not None and price > ema10 and ema10 > ema20)
    reward = round((target - entry) / (entry - stop), 2) if entry > stop else None
    stretched = _extended(price, ema10, ema20, change_pct, reward, str(measured["stage"]))
    inflow_rank = _inflow_rank(net_inflow, rvol, ema_aligned, volume_score)
    return {
        "symbol": symbol,
        "name": company_name_for(symbol) or str(snapshot.get("name") or symbol),
        "sector": str(snapshot.get("sector") or sector_for(symbol) or ""),
        "last_price": entry,
        "score": int(score),
        "range_pct": round(span / price * 100, 2),
        "rvol": round(rvol, 2),
        "wave_count": int(measured["wave_count"]),
        "up_waves": int(measured["up_waves"]),
        "down_waves": int(measured["down_waves"]),
        "stage": measured["stage"],
        "stage_label": measured["stage_label"],
        "entry": entry,
        "target": target,
        "stop": stop,
        "threshold": threshold,
        "hist_vol_pct": round(hist_pct, 2) if hist_pct is not None else None,
        "hist_sessions": int(snapshot.get("hist_sessions") or 0),
        "range_score": round(range_score, 1),
        "volume_score": round(volume_score, 1),
        "wave_score": round(wave_score, 1),
        "exec_score": round(exec_score, 1),
        "range_weight": RANGE_WEIGHT,
        "volume_weight": VOLUME_WEIGHT,
        "wave_weight": WAVE_WEIGHT,
        "exec_weight": EXEC_WEIGHT,
        "reward_ratio": reward,
        "change_pct": None if change_pct is None else round(change_pct, 2),
        "net_inflow": None if net_inflow is None else round(net_inflow, 2),
        "inflow_rank": round(inflow_rank, 2),
        "ema10": None if ema10 is None else round(ema10, 4),
        "ema20": None if ema20 is None else round(ema20, 4),
        "ema_aligned": ema_aligned,
        "extended": stretched,
        "shariah_status": status,
        "shariah_label": shariah_label(symbol),
    }


def scan_intraday_scalps(
    feed: Any = None,
    *,
    snapshots: list[dict[str, Any]] | None = None,
    moment: datetime | None = None,
    pure_only: bool = False,
) -> dict[str, Any]:
    current = now_riyadh(moment)
    phase = session_phase(current)
    payload = {
        "success": True,
        "session_phase": phase,
        "session_label": phase_label(phase),
        "source": "TickChart",
        "count": 0,
        "hint": CLOSED_HINT,
        "scanned_at": current.isoformat(),
        "data": [],
    }
    if phase != "open":
        return payload
    if snapshots is None:
        builder = getattr(feed, "scalp_snapshots", None)
        raw = builder() if callable(builder) else []
    else:
        raw = snapshots
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw or []:
        if not isinstance(item, dict):
            continue
        scored = score_snapshot(item, moment=current, pure_only=pure_only)
        if scored is None or scored["symbol"] in seen:
            continue
        seen.add(scored["symbol"])
        rows.append(scored)
    rows.sort(
        key=lambda row: (
            row.get("inflow_rank") or 0.0,
            row.get("net_inflow") or 0.0,
            row.get("change_pct") or 0.0,
            row["hist_vol_pct"] or -1.0,
            row["score"],
        ),
        reverse=True,
    )
    picked = rows[:SCAN_LIMIT]
    seen_picked = {row["symbol"] for row in picked}
    for row in rows[SCAN_LIMIT:]:
        gain = row.get("change_pct")
        if gain is not None and gain >= GAIN_CAUTION and row["symbol"] not in seen_picked:
            picked.append(row)
            seen_picked.add(row["symbol"])
    payload["data"] = picked
    payload["count"] = len(payload["data"])
    payload["hint"] = OPEN_HINT
    return payload


def record_feed_print(feed: Any, symbol: str, price: Any, timestamp: datetime | None) -> None:
    ticker = str(symbol or "").strip().upper()
    last = _positive(price)
    if not ticker or last is None or is_prohibited(ticker):
        return
    moment = now_riyadh(timestamp)
    if session_phase(moment) != "open":
        return
    atr = _feed_atr(feed, ticker)
    book = _feed_book(feed)
    book.observe(ticker, last, threshold=wave_threshold(last, atr), session_date=moment.date().isoformat())


def _feed_book(feed: Any) -> SessionSwingBook:
    book = getattr(feed, "_scalp_swings", None)
    if isinstance(book, SessionSwingBook):
        return book
    book = SessionSwingBook()
    setattr(feed, "_scalp_swings", book)
    return book


def _feed_atr(feed: Any, symbol: str) -> float | None:
    engine = getattr(feed, "_engine", None)
    if engine is None or not hasattr(engine, "levels_snapshot"):
        return None
    try:
        levels = engine.levels_snapshot(symbol)
    except Exception:
        return None
    return _positive(getattr(levels, "atr", None))


def _elapsed_fraction(moment: datetime | None) -> float:
    current = now_riyadh(moment)
    start = current.replace(hour=10, minute=0, second=0, microsecond=0)
    elapsed = (current - start).total_seconds() / 60.0
    elapsed = min(SESSION_MINUTES, max(20.0, elapsed))
    return elapsed / SESSION_MINUTES


def _wave_score(waves: int, crossed_vwap: bool) -> float:
    if waves <= 0:
        base = 8.0
    elif waves == 1:
        base = 48.0
    elif waves <= 4:
        base = 100.0
    else:
        base = 72.0
    return min(100.0, base * 0.8 + (20.0 if crossed_vwap else 0.0))


def _exec_score(price: float, bid: Any, ask: Any, value: float) -> float:
    bid_px = _positive(bid)
    ask_px = _positive(ask)
    spread_score = None
    if bid_px is not None and ask_px is not None and ask_px >= bid_px and price > 0:
        spread_pct = (ask_px - bid_px) / price * 100
        spread_score = _unit(0.6 - spread_pct, 0.0, 0.6)
    if value >= 20_000_000:
        liquidity = 100.0
    elif value <= 1_000_000:
        liquidity = 25.0
    else:
        liquidity = _unit(math.log10(value), 6.0, 7.3)
    if spread_score is None:
        return liquidity * 0.65
    return spread_score * 0.6 + liquidity * 0.4


def _unit(value: float, low: float, high: float) -> float:
    if high <= low:
        return 0.0
    return max(0.0, min(100.0, (value - low) / (high - low) * 100.0))


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number:
        return None
    return number


def _ema_pair(closes: Any, price: float) -> tuple[float | None, float | None]:
    series: list[float] = []
    if isinstance(closes, list):
        for item in closes:
            value = _positive(item)
            if value is not None:
                series.append(value)
    if not series or series[-1] != price:
        series.append(price)
    return _ema_last(series, EMA_FAST), _ema_last(series, EMA_SLOW)


def _ema_last(closes: list[float], period: int) -> float | None:
    if len(closes) < period or period < 1:
        return None
    prev = sum(closes[:period]) / period
    weight = 2 / (period + 1)
    for close in closes[period:]:
        prev = close * weight + prev * (1 - weight)
    return prev


def _extended(
    price: float,
    ema10: float | None,
    ema20: float | None,
    change_pct: float | None,
    reward: float | None,
    stage: str,
) -> bool:
    if stage == "stretched":
        return True
    if change_pct is not None and change_pct >= GAIN_CAUTION:
        return True
    if reward is not None and reward < RR_FLOOR:
        return True
    if ema10 is not None and ema10 > 0 and (price - ema10) / ema10 >= EXT_EMA10:
        return True
    if ema20 is not None and ema20 > 0 and (price - ema20) / ema20 >= EXT_EMA20:
        return True
    return False


def _inflow_rank(net_inflow: float | None, rvol: float, ema_aligned: bool, volume_score: float) -> float:
    inflow = max(0.0, net_inflow or 0.0)
    inflow_score = 0.0 if inflow <= 0 else min(100.0, math.log10(inflow + 1.0) * 12.5)
    trend = 100.0 if ema_aligned else 35.0
    volume = min(100.0, max(0.0, rvol) / 2.2 * 100.0)
    return inflow_score * 0.50 + min(100.0, rvol * 40.0) * 0.20 + trend * 0.20 + max(volume, volume_score) * 0.10


def _positive(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number <= 0:
        return None
    return number


def _money(value: float) -> float:
    return float(Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
