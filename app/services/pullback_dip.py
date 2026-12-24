"""Smart pullback / dip-rebound scan for eligible TASI names.

A name qualifies only after a real dip that has stopped falling and shown
support, a liquidity sweep, a bullish fair-value gap, or a confirmed break
of structure. An unconfirmed free-fall stays silent.

This reading does not call the FVG, AMD, or BOS radars and does not change
their formulas, guidance, or scores.
"""

from __future__ import annotations

from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_unlisted_symbol, sector_for
from app.services.tasi_clock import now_riyadh
from app.services.tick_grid import tick_below, tick_floor

LOOKBACK = 40
MIN_BARS = 12
MIN_DIP = 0.04
MAX_DIP = 0.35
RECENT = 6
MAX_ROWS = 24
KIND_RANK = {"bos": 0, "sweep": 1, "fvg": 2, "support": 3}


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


def _free_fall(bars: list[dict[str, float]]) -> bool:
    """Three lower closes, still the low, and the last close sitting near its low."""

    if len(bars) < 4:
        return False
    last, prev, older = bars[-1], bars[-2], bars[-3]
    span = last["high"] - last["low"]
    if span <= 0:
        return False
    close_pos = (last["close"] - last["low"]) / span
    cascading = last["close"] < prev["close"] < older["close"]
    at_extreme = last["low"] <= min(bar["low"] for bar in bars[-5:])
    dumped = last["close"] < last["open"] and close_pos <= 0.35
    return cascading and at_extreme and dumped


def _context(bars: list[dict[str, float]]) -> tuple[float, int, float, int] | None:
    search_end = len(bars) - 3
    if search_end < 3:
        return None
    peak_at = max(range(search_end), key=lambda index: (bars[index]["high"], -index))
    if peak_at < 2:
        return None
    peak = bars[peak_at]["high"]
    after = bars[peak_at:]
    dip_offset = min(range(len(after)), key=lambda index: after[index]["low"])
    dip_at = peak_at + dip_offset
    dip = after[dip_offset]["low"]
    depth = (peak - dip) / peak
    if depth < MIN_DIP or depth > MAX_DIP:
        return None
    if bars[-1]["close"] >= peak:
        return None
    if len(bars) - 1 - dip_at > 10:
        return None
    return peak, peak_at, dip, dip_at


def _swing_lows(bars: list[dict[str, float]]) -> list[tuple[int, float]]:
    lows: list[tuple[int, float]] = []
    for index in range(1, len(bars) - 1):
        low = bars[index]["low"]
        if low <= bars[index - 1]["low"] and low <= bars[index + 1]["low"] and low < max(bars[index - 1]["low"], bars[index + 1]["low"]):
            lows.append((index, low))
    return lows


def _swing_highs(bars: list[dict[str, float]]) -> list[tuple[int, float]]:
    highs: list[tuple[int, float]] = []
    for index in range(1, len(bars) - 1):
        high = bars[index]["high"]
        if (
            high >= bars[index - 1]["high"]
            and high >= bars[index + 1]["high"]
            and high > min(bars[index - 1]["high"], bars[index + 1]["high"])
        ):
            highs.append((index, high))
    return highs


def _targets(bars: list[dict[str, float]], entry: float, stop: float, peak: float) -> tuple[float, float] | None:
    risk = entry - stop
    if risk <= 0:
        return None
    highs = [high for _, high in _swing_highs(bars) if high > entry]
    if peak > entry:
        highs.append(peak)
    levels: list[float] = []
    for value in sorted(highs):
        price = _px(value)
        if price <= entry:
            continue
        if not levels or abs(price - levels[-1]) / entry > 0.004:
            levels.append(price)
    if not levels:
        target1 = _px(entry + risk)
        target2 = _px(entry + risk * 2)
    elif len(levels) == 1:
        target1 = levels[0]
        target2 = _px(max(peak if peak > target1 else 0, target1 + risk, entry + risk * 2))
    else:
        target1 = levels[0]
        target2 = levels[-1] if levels[-1] > target1 else levels[1]
        if target2 <= target1:
            target2 = _px(target1 + risk)
    target1, target2 = tick_floor(target1), tick_floor(target2)
    if not (stop < entry < target1 < target2):
        return None
    return target1, target2


def _pack(
    *,
    kind: str,
    status: str,
    entry: float,
    stop: float,
    target1: float,
    target2: float,
    price: float,
) -> dict[str, Any]:
    return {
        "status": status,
        "kind": kind,
        "entry": _px(entry),
        "stop": _px(stop),
        "target1": _px(target1),
        "target2": _px(target2),
        "last_price": _px(price),
    }


def _finish(bars: list[dict[str, float]], peak: float, plan: dict[str, Any] | None, price: float) -> dict[str, Any] | None:
    if plan is None:
        return None
    entry = float(plan["entry"])
    stop = float(plan["stop"])
    targets = _targets(bars, entry, stop, peak)
    if targets is None:
        return None
    target1, target2 = targets
    if price <= stop or price >= target2:
        return None
    return _pack(
        kind=str(plan["kind"]),
        status=str(plan["status"]),
        entry=entry,
        stop=stop,
        target1=target1,
        target2=target2,
        price=price,
    )


def _bos_plan(bars: list[dict[str, float]], peak: float, peak_at: int) -> dict[str, Any] | None:
    highs = _swing_highs(bars)
    last = len(bars) - 1
    start = max(peak_at + 2, last - (RECENT - 1))
    for bos_at in range(last, start - 1, -1):
        close = bars[bos_at]["close"]
        for high_at, high in reversed(highs):
            if high_at >= bos_at - 1 or high_at <= peak_at or high >= peak or close <= high:
                continue
            if any(bars[index]["close"] > high for index in range(high_at + 1, bos_at)):
                continue
            if bars[last]["close"] <= high:
                continue
            window = bars[peak_at:bos_at]
            if not window:
                continue
            local_dip = min(bar["low"] for bar in window)
            if (peak - local_dip) / peak < MIN_DIP or local_dip >= high:
                continue
            stop = tick_below(local_dip)
            if stop >= close:
                continue
            return {"kind": "bos", "status": "entry", "entry": close, "stop": stop}
    return None


def _sweep_plan(bars: list[dict[str, float]], peak: float, peak_at: int) -> dict[str, Any] | None:
    lows = _swing_lows(bars)
    last = len(bars) - 1
    start = max(peak_at + 1, last - (RECENT - 1))
    for sweep_at in range(last, start - 1, -1):
        bar = bars[sweep_at]
        for low_at, level in reversed(lows):
            if low_at >= sweep_at or low_at < peak_at:
                continue
            if not (bar["low"] < level and bar["close"] > level):
                continue
            if any(bars[index]["close"] < level for index in range(sweep_at + 1, len(bars))):
                continue
            if (peak - min(level, bar["low"])) / peak < MIN_DIP:
                continue
            stop = tick_below(bar["low"])
            if stop >= bar["close"]:
                continue
            return {"kind": "sweep", "status": "entry", "entry": bar["close"], "stop": stop}
    return None


def _fvg_plan(bars: list[dict[str, float]], peak_at: int, dip_at: int, dip: float) -> dict[str, Any] | None:
    chosen: tuple[int, float, float] | None = None
    for index in range(max(2, dip_at + 1), len(bars)):
        left, mid, right = bars[index - 2], bars[index - 1], bars[index]
        if mid["close"] <= mid["open"] or right["low"] <= left["high"]:
            continue
        bottom, top = left["high"], right["low"]
        if any(bar["close"] < bottom for bar in bars[index + 1 :]):
            continue
        chosen = (index, bottom, top)
    if chosen is None:
        return None
    index, bottom, top = chosen
    last = len(bars) - 1
    if last - index > 8 or index <= peak_at:
        return None
    candle = bars[-1]
    overlaps = candle["low"] <= top and candle["close"] >= bottom and candle["close"] > candle["open"]
    fresh = candle["close"] > top and (candle["close"] - top) / top <= 0.012 and last - index <= 3
    if overlaps:
        entry = candle["close"]
        status = "entry"
    elif fresh:
        entry = top
        status = "near"
    else:
        return None
    stop = tick_below(min(dip, candle["low"]))
    if stop >= entry:
        return None
    return {"kind": "fvg", "status": status, "entry": entry, "stop": stop}


def _support_plan(bars: list[dict[str, float]], peak: float, peak_at: int) -> dict[str, Any] | None:
    last = bars[-1]
    if last["close"] <= last["open"]:
        return None
    span = last["high"] - last["low"]
    if span <= 0 or (last["close"] - last["low"]) / span < 0.55:
        return None
    for low_at, level in reversed(_swing_lows(bars)):
        if low_at >= len(bars) - 2 or low_at < peak_at:
            continue
        if (peak - level) / peak < MIN_DIP:
            continue
        tagged = level * 0.992 <= last["low"] <= level * 1.008 and last["close"] > level
        if not tagged:
            continue
        stop = tick_below(min(last["low"], level))
        if stop >= last["close"]:
            continue
        return {"kind": "support", "status": "entry", "entry": last["close"], "stop": stop}
    return None


def evaluate_pullback(history: Any, *, live_price: float | None = None) -> dict[str, Any] | None:
    """One disciplined dip-rebound, or None when the bars are a free-fall or too shallow."""

    bars = _ohlc_bars(history)
    if len(bars) < MIN_BARS or _free_fall(bars):
        return None
    context = _context(bars)
    if context is None:
        return None
    peak, peak_at, dip, dip_at = context
    price = _positive(live_price) or bars[-1]["close"]
    plan = (
        _bos_plan(bars, peak, peak_at)
        or _sweep_plan(bars, peak, peak_at)
        or _fvg_plan(bars, peak_at, dip_at, dip)
        or _support_plan(bars, peak, peak_at)
    )
    return _finish(bars, peak, plan, price)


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


def _row_rank(row: dict[str, Any]) -> tuple[int, int, str]:
    status = 0 if row.get("status") == "entry" else 1
    kind = KIND_RANK.get(str(row.get("kind") or ""), 9)
    return status, kind, str(row.get("symbol") or "")


def scan_pullback_dip(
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
        reading = evaluate_pullback(_history_with_today(item.get("history"), item), live_price=_positive(item.get("last_price")))
        if reading is None or symbol in seen:
            continue
        shown = _shown_session_price(feed, symbol)
        if shown is not None:
            reading = {**reading, "last_price": _px(shown)}
        seen.add(symbol)
        data.append({"symbol": symbol, "name": name, "sector": sector, **reading})
    data.sort(key=_row_rank)
    return {
        "success": True,
        "hint": (
            "اقتناص الهبوط الذكي: هبوط منظم إلى دعم أو سحب سيولة أو فجوة أو كسر هيكل، وليس سقوطاً حراً بلا تأكيد. "
            "الدخول عند تأكيد الارتداد، والوقف تحت ذيل الهبوط، والهدف الأول أقرب سيولة، والهدف الثاني قمة الهبوط."
        ),
        "scanned_at": now_riyadh().isoformat(timespec="seconds"),
        "count": len(data),
        "data": data[:MAX_ROWS],
    }


def _shown_session_price(feed: Any, symbol: str) -> float | None:
    """Display quote only. Same session price the rest of the board shows. Levels stay put."""

    if feed is None:
        return None
    show = getattr(feed, "_shown_price", None)
    if not callable(show):
        return None
    try:
        return _positive(show(symbol))
    except Exception:
        return None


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
