"""Inducement, sweep, then a confirmed break of structure.

Each bar is one TASI session. A wick through the swing is not a break:
the confirming bar has to close beyond it. This reading does not call the
FVG radar, the AMD radar, or any guidance, score, entry, or exit formula.
"""

from __future__ import annotations

from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_unlisted_symbol, sector_for
from app.services.tasi_clock import now_riyadh

LOOKBACK = 48
MIN_BARS = 9
RECENT = 6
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


def _pivots(bars: list[dict[str, float]]) -> tuple[list[tuple[int, float]], list[tuple[int, float]]]:
    highs: list[tuple[int, float]] = []
    lows: list[tuple[int, float]] = []
    for index in range(1, len(bars) - 1):
        high = bars[index]["high"]
        low = bars[index]["low"]
        if high >= bars[index - 1]["high"] and high >= bars[index + 1]["high"] and high > min(bars[index - 1]["high"], bars[index + 1]["high"]):
            highs.append((index, high))
        if low <= bars[index - 1]["low"] and low <= bars[index + 1]["low"] and low < max(bars[index - 1]["low"], bars[index + 1]["low"]):
            lows.append((index, low))
    return highs, lows


def _sweep_below(bars: list[dict[str, float]], start: int, end: int, level: float) -> float | None:
    for index in range(start, end):
        if bars[index]["low"] < level and bars[index]["close"] > level:
            return bars[index]["low"]
    return None


def _sweep_above(bars: list[dict[str, float]], start: int, end: int, level: float) -> float | None:
    for index in range(start, end):
        if bars[index]["high"] > level and bars[index]["close"] < level:
            return bars[index]["high"]
    return None


def _bullish(bars: list[dict[str, float]], highs: list[tuple[int, float]], lows: list[tuple[int, float]]) -> dict[str, Any] | None:
    last = len(bars) - 1
    start = max(2, last - (RECENT - 1))
    for bos_at in range(last, start - 1, -1):
        close = bars[bos_at]["close"]
        for high_at, high in reversed(highs):
            if high_at >= bos_at - 1 or close <= high:
                continue
            if any(bars[index]["close"] > high for index in range(high_at + 1, bos_at)):
                continue
            if bars[last]["close"] <= high:
                continue
            for inducement_at, inducement in reversed(lows):
                if not high_at < inducement_at < bos_at - 1:
                    continue
                sweep = _sweep_below(bars, inducement_at + 1, bos_at, inducement)
                if sweep is None:
                    continue
                return {
                    "direction": "bullish",
                    "inducement": inducement,
                    "sweep": sweep,
                    "bos": high,
                    "bos_close": close,
                    "bos_at": bos_at,
                }
    return None


def _bearish(bars: list[dict[str, float]], highs: list[tuple[int, float]], lows: list[tuple[int, float]]) -> dict[str, Any] | None:
    last = len(bars) - 1
    start = max(2, last - (RECENT - 1))
    for bos_at in range(last, start - 1, -1):
        close = bars[bos_at]["close"]
        for low_at, low in reversed(lows):
            if low_at >= bos_at - 1 or close >= low:
                continue
            if any(bars[index]["close"] < low for index in range(low_at + 1, bos_at)):
                continue
            if bars[last]["close"] >= low:
                continue
            for inducement_at, inducement in reversed(highs):
                if not low_at < inducement_at < bos_at - 1:
                    continue
                sweep = _sweep_above(bars, inducement_at + 1, bos_at, inducement)
                if sweep is None:
                    continue
                return {
                    "direction": "bearish",
                    "inducement": inducement,
                    "sweep": sweep,
                    "bos": low,
                    "bos_close": close,
                    "bos_at": bos_at,
                }
    return None


def _choose(bull: dict[str, Any] | None, bear: dict[str, Any] | None) -> dict[str, Any] | None:
    if bull is None:
        return bear
    if bear is None:
        return bull
    return bull if int(bull["bos_at"]) >= int(bear["bos_at"]) else bear


def evaluate_bos(history: Any, *, live_price: float | None = None) -> dict[str, Any] | None:
    """One confirmed inducement-sweep-BOS sequence, or None."""

    bars = _ohlc_bars(history)
    price = _positive(live_price)
    if price is not None and bars:
        bars[-1]["close"] = price
        bars[-1]["high"] = max(bars[-1]["high"], price)
        bars[-1]["low"] = min(bars[-1]["low"], price)
    if len(bars) < MIN_BARS or bars[-1]["high"] <= bars[-1]["low"]:
        return None
    highs, lows = _pivots(bars)
    chosen = _choose(_bullish(bars, highs, lows), _bearish(bars, highs, lows))
    if chosen is None:
        return None
    return {
        "direction": chosen["direction"],
        "inducement": _px(float(chosen["inducement"])),
        "sweep": _px(float(chosen["sweep"])),
        "bos": _px(float(chosen["bos"])),
        "bos_close": _px(float(chosen["bos_close"])),
        "last_price": _px(bars[-1]["close"]),
    }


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


def scan_bos_quality(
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
        reading = evaluate_bos(_history_with_today(item.get("history"), item), live_price=_positive(item.get("last_price")))
        if reading is None or symbol in seen:
            continue
        seen.add(symbol)
        data.append({"symbol": symbol, "name": name, "sector": sector, **reading})
    data.sort(key=lambda row: (0 if row.get("direction") == "bullish" else 1, str(row.get("symbol") or "")))
    return {
        "success": True,
        "hint": (
            "إغراء سيولة ثم سحب لذلك المستوى، ثم إغلاق يكسر الهيكل في اتجاه الحركة. "
            "كسر الظل وحده لا يُعدّ تأكيداً، والإشارة لا تُخفي بقية التنبيهات."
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
