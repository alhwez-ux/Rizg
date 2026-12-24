"""AMD radar for TASI daily sessions: accumulation, sweep, BMS, and FVG.

Each bar is one TASI session. This reading does not call the FVG radar or any
guidance, score, entry, or exit formula used elsewhere on the platform.
A bar missing open, high, or low stays silent instead of inventing a range.
"""

from __future__ import annotations

from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_unlisted_symbol, sector_for
from app.services.tasi_clock import now_riyadh
from app.services.tick_grid import tick_below, tick_floor

LOOKBACK = 48
MIN_BARS = 13
RANGE_BARS = 8
MIN_WIDTH = 0.015
MAX_WIDTH = 0.08
MAX_DRIFT = 0.55
MAX_SWEEP_DEPTH = 0.045
REJECTION = 0.55
BMS_SPAN = 6
FVG_SPAN = 2
ACTIVE_SPAN = 8
RR_MULTIPLE = 2.0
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


def _accumulation(window: list[dict[str, float]]) -> tuple[float, float] | None:
    if len(window) < RANGE_BARS:
        return None
    high = max(bar["high"] for bar in window)
    low = min(bar["low"] for bar in window)
    if high <= low:
        return None
    mid = (high + low) / 2
    width = (high - low) / mid
    if width < MIN_WIDTH or width > MAX_WIDTH:
        return None
    drift = abs(window[-1]["close"] - window[0]["close"]) / (high - low)
    if drift > MAX_DRIFT:
        return None
    band = (high - low) * 0.15
    if window[0]["close"] < low + band or window[0]["close"] > high - band:
        return None
    if window[-1]["close"] < low + band or window[-1]["close"] > high - band:
        return None
    return high, low


def _sweep(bar: dict[str, float], low: float, high: float) -> bool:
    if bar["low"] >= low or bar["close"] <= low or bar["close"] > high:
        return False
    depth = (low - bar["low"]) / low
    if depth <= 0 or depth > MAX_SWEEP_DEPTH:
        return False
    span = bar["high"] - bar["low"]
    if span <= 0:
        return False
    reclaimed = (bar["close"] - bar["low"]) / span >= REJECTION or bar["close"] > bar["open"]
    return reclaimed


def _bms_index(bars: list[dict[str, float]], sweep_at: int, range_high: float) -> int | None:
    end = min(len(bars), sweep_at + 1 + BMS_SPAN)
    for index in range(sweep_at + 1, end):
        if bars[index]["close"] > range_high:
            return index
    return None


def _impulse_fvg(bars: list[dict[str, float]], bms: int) -> dict[str, float | int] | None:
    last = min(len(bars) - 1, bms + FVG_SPAN)
    for index in range(max(bms, 2), last + 1):
        left = bars[index - 2]
        mid = bars[index - 1]
        right = bars[index]
        if mid["close"] <= mid["open"]:
            continue
        if right["low"] <= left["high"]:
            continue
        return {"index": index, "bottom": left["high"], "top": right["low"]}
    return None


def _overlaps(bar: dict[str, float], bottom: float, top: float) -> bool:
    return bar["low"] <= top and bar["high"] >= bottom and bar["close"] >= bottom


def _mitigated(bars: list[dict[str, float]], start: int, end: int, bottom: float) -> bool:
    for bar in bars[start:end]:
        if bar["low"] <= bottom:
            return True
    return False


def _engulfing(previous: dict[str, float], candle: dict[str, float]) -> bool:
    if previous["close"] >= previous["open"] or candle["close"] <= candle["open"]:
        return False
    if candle["open"] > previous["close"] or candle["close"] < previous["open"]:
        return False
    prev_body = previous["open"] - previous["close"]
    body = candle["close"] - candle["open"]
    span = candle["high"] - candle["low"]
    if prev_body <= 0 or body < prev_body or span <= 0:
        return False
    if body / span < 0.5:
        return False
    return (candle["close"] - candle["low"]) / span >= 0.6


def _swing_highs(bars: list[dict[str, float]], start: int, end: int) -> list[float]:
    highs: list[float] = []
    for index in range(max(start, 1), end):
        if index + 1 >= len(bars):
            break
        high = bars[index]["high"]
        if high >= bars[index - 1]["high"] and high >= bars[index + 1]["high"] and high > min(bars[index - 1]["high"], bars[index + 1]["high"]):
            highs.append(high)
    return highs


def _target(bars: list[dict[str, float]], setup: dict[str, float | int], above: float) -> tuple[float | None, str]:
    levels: list[tuple[float, str]] = []
    if float(setup["range_high"]) > above:
        levels.append((float(setup["range_high"]), "range"))
    for high in _swing_highs(bars, int(setup["sweep_at"]) + 1, len(bars) - 1):
        if high > above:
            levels.append((high, "liquidity"))
    if levels:
        price, kind = min(levels, key=lambda item: item[0])
        return price, kind
    risk = above - float(setup["stop"])
    if risk <= 0:
        return None, ""
    return above + RR_MULTIPLE * risk, "rr"


def _latest_setup(bars: list[dict[str, float]]) -> dict[str, float | int] | None:
    last = len(bars) - 1
    earliest = RANGE_BARS
    for sweep_at in range(last - 1, earliest - 1, -1):
        box = _accumulation(bars[sweep_at - RANGE_BARS : sweep_at])
        if box is None:
            continue
        range_high, range_low = box
        if not _sweep(bars[sweep_at], range_low, range_high):
            continue
        bms = _bms_index(bars, sweep_at, range_high)
        if bms is None:
            continue
        gap = _impulse_fvg(bars, bms)
        if gap is None or int(gap["index"]) >= last:
            continue
        if _mitigated(bars, int(gap["index"]) + 1, last, float(gap["bottom"])):
            continue
        return {
            "range_high": range_high,
            "range_low": range_low,
            "sweep": bars[sweep_at]["low"],
            "sweep_at": sweep_at,
            "bms": bars[bms]["close"],
            "fvg_index": int(gap["index"]),
            "fvg_low": float(gap["bottom"]),
            "fvg_high": float(gap["top"]),
        }
    return None


def _confirmed(bars: list[dict[str, float]], gap_index: int, bottom: float, top: float) -> tuple[int, dict[str, float]] | None:
    last = len(bars) - 1
    for index in (last, last - 1):
        if index <= gap_index or index < 1:
            continue
        candle = bars[index]
        if not _engulfing(bars[index - 1], candle):
            continue
        if not _overlaps(candle, bottom, top):
            continue
        return index, candle
    return None


def evaluate_amd(history: Any, *, live_price: float | None = None) -> dict[str, Any] | None:
    """One bullish AMD setup, or None when the sessions cannot support it."""

    bars = _ohlc_bars(history)
    if len(bars) < MIN_BARS:
        return None
    setup = _latest_setup(bars)
    if setup is None:
        return None
    price = _positive(live_price) or bars[-1]["close"]
    bottom = float(setup["fvg_low"])
    top = float(setup["fvg_high"])
    gap_index = int(setup["fvg_index"])
    confirmed = _confirmed(bars, gap_index, bottom, top)
    reversal_low = confirmed[1]["low"] if confirmed else bars[-1]["low"]
    stop = tick_below(min(float(setup["sweep"]), reversal_low))
    anchor = _px(confirmed[1]["close"]) if confirmed else price
    if stop >= anchor:
        return None
    target, kind = _target(bars, {**setup, "stop": stop}, anchor)
    target = None if target is None else tick_floor(target)
    if target is None or target <= anchor:
        return None
    last = bars[-1]
    fresh = len(bars) - 1 - gap_index <= ACTIVE_SPAN
    inside = _overlaps(last, bottom, top)
    achieved = price >= target
    breached = price <= stop
    if not fresh or not (inside or achieved or breached):
        return None
    risk = anchor - stop
    reward = target - anchor
    rr = round(reward / risk, 2) if risk > 0 and reward > 0 else None
    status = "entry" if confirmed and not breached else "watch"
    return {
        "status": status,
        "range_low": _px(float(setup["range_low"])),
        "range_high": _px(float(setup["range_high"])),
        "sweep": _px(float(setup["sweep"])),
        "bms": _px(float(setup["bms"])),
        "fvg_low": _px(bottom),
        "fvg_high": _px(top),
        "entry": _px(confirmed[1]["close"]) if confirmed and not breached else None,
        "stop": stop,
        "target": target,
        "target_kind": kind,
        "rr": rr,
        "last_price": _px(price),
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


def _row_rank(row: dict[str, Any]) -> tuple[int, str]:
    return (0 if row.get("status") == "entry" else 1, str(row.get("symbol") or ""))


def scan_amd_radar(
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
        reading = evaluate_amd(_history_with_today(item.get("history"), item), live_price=_positive(item.get("last_price")))
        if reading is None or symbol in seen:
            continue
        seen.add(symbol)
        data.append({"symbol": symbol, "name": name, "sector": sector, **reading})
    data.sort(key=_row_rank)
    return {
        "success": True,
        "hint": (
            "نموذج AMD: تجميع في نطاق، ثم سحب سيولة تحت حدّه مع عودة سريعة، ثم كسر الهيكل واندفاع يترك فجوة. "
            "الدخول عند عودة السعر إلى الفجوة مع ابتلاع صاعد. الوقف تحت ذيل السحب، والهدف طرف النطاق أو السيولة التالية."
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
