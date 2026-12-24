"""Bullish fair-value-gap radar: engulfing entry, stop, and next liquidity.

This reading is separate from platform guidance, scores, and the reversal radar.
A bar missing open, high, or low stays silent instead of inventing a gap.
"""

from __future__ import annotations

from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_unlisted_symbol, sector_for
from app.services.tasi_clock import now_riyadh
from app.services.tick_grid import tick_below

LOOKBACK = 40
MIN_BARS = 8
SWING = 1
BODY_MULT = 1.1
PREV_BODY_SHARE = 0.35
ENGULF_BODY_SHARE = 0.55
CLOSE_IN_RANGE = 0.62
POOL_BAND = 0.003
SAME_LEVEL = 0.0008
MAX_ROWS = 24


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


def _ohlc_bars(history: Any) -> list[dict[str, float]]:
    rows: list[dict[str, float]] = []
    if not isinstance(history, list):
        return rows
    for item in history:
        if not isinstance(item, dict):
            continue
        open_ = _positive(item.get("open"))
        high = _positive(item.get("high"))
        low = _positive(item.get("low"))
        close = _positive(item.get("close") or item.get("last_price"))
        if open_ is None or high is None or low is None or close is None:
            continue
        high = max(high, open_, close)
        low = min(low, open_, close)
        if high <= low:
            continue
        rows.append({"open": open_, "high": high, "low": low, "close": close})
    if len(rows) > LOOKBACK:
        return rows[-LOOKBACK:]
    return rows


def _bullish_gaps(bars: list[dict[str, float]]) -> list[dict[str, float | int]]:
    gaps: list[dict[str, float | int]] = []
    for index in range(2, len(bars)):
        left = bars[index - 2]
        mid = bars[index - 1]
        right = bars[index]
        if mid["close"] <= mid["open"]:
            continue
        if right["low"] <= left["high"]:
            continue
        gaps.append({"index": index, "bottom": left["high"], "top": right["low"]})
    return gaps


def _mitigated_before(bars: list[dict[str, float]], start: int, end: int, bottom: float) -> bool:
    for bar in bars[start:end]:
        if bar["low"] <= bottom:
            return True
    return False


def _in_gap(candle: dict[str, float], gap: dict[str, float | int]) -> bool:
    bottom = float(gap["bottom"])
    top = float(gap["top"])
    return candle["low"] <= top and candle["high"] >= bottom and candle["close"] >= bottom


def _matching_gap(
    bars: list[dict[str, float]],
    gaps: list[dict[str, float | int]],
    candle_index: int,
    candle: dict[str, float],
) -> dict[str, float | int] | None:
    chosen: dict[str, float | int] | None = None
    for gap in gaps:
        if int(gap["index"]) >= candle_index:
            continue
        if _mitigated_before(bars, int(gap["index"]) + 1, candle_index, float(gap["bottom"])):
            continue
        if _in_gap(candle, gap):
            chosen = gap
    return chosen


def strong_bullish_engulfing(previous: dict[str, float], candle: dict[str, float]) -> bool:
    """A real bearish body fully covered by a larger bullish close near its high."""

    if previous["close"] >= previous["open"] or candle["close"] <= candle["open"]:
        return False
    if candle["open"] > previous["close"] or candle["close"] < previous["open"]:
        return False
    prev_body = previous["open"] - previous["close"]
    body = candle["close"] - candle["open"]
    prev_span = previous["high"] - previous["low"]
    span = candle["high"] - candle["low"]
    if prev_body <= 0 or body <= 0 or prev_span <= 0 or span <= 0:
        return False
    if prev_body / prev_span < PREV_BODY_SHARE:
        return False
    if body < prev_body * BODY_MULT:
        return False
    if body / span < ENGULF_BODY_SHARE:
        return False
    return (candle["close"] - candle["low"]) / span >= CLOSE_IN_RANGE


def _distinct(values: list[float], anchor: float) -> list[float]:
    kept: list[float] = []
    for value in sorted(values):
        if not kept or abs(value - kept[-1]) / anchor > SAME_LEVEL:
            kept.append(value)
    return kept


def _target_kind(nearest: float, swings: list[float], session: float | None) -> str:
    band = [value for value in swings if abs(value - nearest) / nearest <= POOL_BAND]
    if session is not None and abs(session - nearest) / nearest <= POOL_BAND:
        band.append(session)
    if len(_distinct(band, nearest)) >= 2:
        return "pool"
    if session is not None and abs(session - nearest) / nearest <= SAME_LEVEL:
        return "session"
    return "prior_high"


def next_liquidity(bars: list[dict[str, float]], anchor: int, above: float) -> tuple[float | None, str]:
    """Nearest unswept high above the setup candle: prior swing, equal highs, or the prior session."""

    if anchor <= 0 or anchor >= len(bars):
        return None, ""
    floor = _px(above)
    swings: list[float] = []
    for index in range(SWING, anchor):
        if index + 1 >= len(bars):
            break
        high = _px(bars[index]["high"])
        left = _px(bars[index - 1]["high"])
        right = _px(bars[index + 1]["high"])
        if high >= left and high >= right and high > min(left, right) and high > floor:
            swings.append(high)
    session_raw = _px(bars[anchor - 1]["high"])
    session = session_raw if session_raw > floor else None
    candidates = list(swings)
    if session is not None:
        candidates.append(session)
    if not candidates:
        return None, ""
    nearest = min(candidates)
    return nearest, _target_kind(nearest, swings, session)


def _stop_under(low: float) -> float:
    return tick_below(low)


def _reading(
    *,
    status: str,
    gap: dict[str, float | int],
    entry: float | None,
    stop: float | None,
    target: float | None,
    kind: str,
    price: float,
) -> dict[str, Any]:
    return {
        "status": status,
        "fvg_low": _px(float(gap["bottom"])),
        "fvg_high": _px(float(gap["top"])),
        "entry": entry,
        "stop": stop,
        "target": target,
        "target_kind": kind,
        "last_price": _px(price),
    }


def _entry_setup(
    bars: list[dict[str, float]],
    gaps: list[dict[str, float | int]],
    price: float,
) -> tuple[dict[str, Any] | None, bool]:
    last = len(bars) - 1
    for engulf_at in (last, last - 1):
        if engulf_at < 1:
            continue
        candle = bars[engulf_at]
        if not strong_bullish_engulfing(bars[engulf_at - 1], candle):
            continue
        gap = _matching_gap(bars, gaps, engulf_at, candle)
        if gap is None:
            continue
        entry = _px(candle["close"])
        stop = _stop_under(candle["low"])
        if stop >= entry:
            return None, True
        breached = price < stop or any(bar["low"] <= stop for bar in bars[engulf_at + 1 :])
        target, kind = next_liquidity(bars, engulf_at, candle["high"])
        reached = target is not None and (price >= target or any(bar["close"] >= target for bar in bars[engulf_at + 1 :]))
        if breached or target is None or reached:
            return None, True
        return (
            _reading(status="entry", gap=gap, entry=entry, stop=stop, target=target, kind=kind, price=price),
            False,
        )
    return None, False


def _watch_setup(
    bars: list[dict[str, float]],
    gaps: list[dict[str, float | int]],
    price: float,
) -> dict[str, Any] | None:
    last = len(bars) - 1
    gap = _matching_gap(bars, gaps, last, bars[last])
    if gap is None:
        return None
    target, kind = next_liquidity(bars, last, bars[last]["high"])
    if target is not None and price >= target:
        return None
    return _reading(status="watch", gap=gap, entry=None, stop=None, target=target, kind=kind, price=price)


def evaluate_fvg(history: Any, *, live_price: float | None = None) -> dict[str, Any] | None:
    """One bullish FVG setup, or None when the candles cannot support it."""

    bars = _ohlc_bars(history)
    if len(bars) < MIN_BARS:
        return None
    gaps = _bullish_gaps(bars)
    if not gaps:
        return None
    price = _positive(live_price) or bars[-1]["close"]
    entry, suppress_watch = _entry_setup(bars, gaps, price)
    if entry is not None:
        return entry
    if suppress_watch:
        return None
    return _watch_setup(bars, gaps, price)


def _today_bar(item: dict[str, Any]) -> dict[str, Any] | None:
    open_ = _positive(item.get("open"))
    high = _positive(item.get("high"))
    low = _positive(item.get("low"))
    close = _positive(item.get("last_price") or item.get("close"))
    day = str(item.get("session_date") or "")[:10]
    if open_ is None or high is None or low is None or close is None or len(day) < 10:
        return None
    return {"date": day, "open": open_, "high": high, "low": low, "close": close}


def _history_with_today(history: Any, item: dict[str, Any]) -> list[Any]:
    bars = [dict(row) for row in history if isinstance(row, dict)] if isinstance(history, list) else []
    today = _today_bar(item)
    if today is None:
        return bars
    if bars and str(bars[-1].get("date") or "")[:10] == today["date"]:
        merged = dict(bars[-1])
        merged.update(today)
        return [*bars[:-1], merged]
    return [*bars, today]


def _row_rank(row: dict[str, Any]) -> tuple[int, str]:
    return (0 if row.get("status") == "entry" else 1, str(row.get("symbol") or ""))


def scan_fvg_radar(
    feed: Any = None,
    *,
    snapshots: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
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
        reading = evaluate_fvg(_history_with_today(item.get("history"), item), live_price=_positive(item.get("last_price")))
        if reading is None or symbol in seen:
            continue
        seen.add(symbol)
        data.append({"symbol": symbol, "name": name, "sector": sector, **reading})
    data.sort(key=_row_rank)
    return {
        "success": True,
        "hint": (
            "رادار FVG والسيولة: فجوة قيمة عادلة صاعدة، يعود السعر إليها وتؤكد شمعة ابتلاع صاعدة قوية الدخول. "
            "وقف الخسارة تحت ذيل شمعة الابتلاع مباشرة، والهدف أقرب مستوى سيولة أعلاه."
        ),
        "scanned_at": now_riyadh().isoformat(timespec="seconds"),
        "count": len(data),
        "data": data[:MAX_ROWS],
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
    for symbol in universe() or []:
        ticker = str(symbol or "").strip().upper()
        stored = get_fn(ticker) if callable(get_fn) else {}
        stored = stored if isinstance(stored, dict) else {}
        live = _tape(feed, ticker)
        rows.append(
            {
                "symbol": ticker,
                "name": company_name_for(ticker) or stored.get("name") or ticker,
                "sector": sector_for(ticker),
                "last_price": live.get("last_price") or stored.get("last_price"),
                "open": live.get("open") or stored.get("open"),
                "high": live.get("high") or stored.get("high"),
                "low": live.get("low") or stored.get("low"),
                "session_date": live.get("session_date") or stored.get("session_date"),
                "history": quotes.close_history(ticker),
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
