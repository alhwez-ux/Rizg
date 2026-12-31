"""Support liquidity sweep, bullish reclaim, then a close through structure.

Each bar is one TASI session. A wick under support is a sweep only when the
same bar closes back above that support. The structure break is a later close
beyond the high that stood between the support and the sweep, not a wick.
This reading does not call the reversal radar, the BOS radar, or any
guidance, score, entry, or exit formula.
"""

from __future__ import annotations

from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_unlisted_symbol, sector_for
from app.services.tasi_clock import now_riyadh
from app.services.tick_grid import tick_below, tick_floor

LOOKBACK = 48
MIN_BARS = 9
PIVOT = 2
RECENT = 8
MAX_SWEEP = 0.045
REJECTION = 0.45
CUSHION = 0.0015
RR_MULTIPLE = 2.0
MIN_REWARD_R = 0.10
MAX_ROWS = 24
# Main-market daily limit is ±10%. A larger close-to-close step is a rebase/split.
REBASE_RATIO = 1.25
# Mid-series pockets (split then recovery) sit >3x away from the latest close.
POCKET_RATIO = 3.0
# Live/reference vs last close, and price vs the setup envelope.
ALIGN_RATIO = 1.15
SETUP_SLACK = 0.15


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
        bar: dict[str, Any] = {"open": open_, "high": high, "low": low, "close": close}
        day = str(item.get("date") or item.get("session_date") or "")[:10]
        if len(day) >= 10:
            bar["date"] = day
        rows.append(bar)
    return rows


def _off_basis(price: float, basis: float, limit: float) -> bool:
    if price <= 0 or basis <= 0:
        return True
    ratio = price / basis
    return ratio >= limit or ratio <= 1 / limit


def _rebase_cut(bars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Keep only the latest price basis after a split/rebase step in close_history."""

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
    """Drop a mid-series split pocket and keep the tail that matches the latest close.

    A last-jump cut is not enough when the lookback window still opens inside a
    recovered pocket such as 3008 on 2026-10-07..2026-10-20 (1.04-1.19) inside a
    12-13 / 8.14 series. Walk back from the latest close and stop at the first
    >3x discontinuity or print that is off that latest basis.
    """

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


def _setup_aligned(
    price: float,
    *,
    last_close: float,
    support: float,
    sweep: float,
    structure: float,
    stop: float,
    target: float,
    entry: float | None,
) -> bool:
    if not _ratio_aligned(price, last_close):
        return False
    anchors = [value for value in (support, sweep, structure, stop, target, entry) if value is not None and value > 0]
    if not anchors:
        return False
    floor = min(anchors) * (1 - SETUP_SLACK)
    ceiling = max(anchors) * (1 + SETUP_SLACK)
    return floor <= price <= ceiling


def _session_aligned(bars: list[dict[str, Any]], session_date: str | None) -> bool:
    wanted = str(session_date or "")[:10]
    if len(wanted) < 10:
        return True
    last_day = str(bars[-1].get("date") or "")[:10] if bars else ""
    if len(last_day) < 10:
        return True
    return last_day == wanted


def _swing_lows(bars: list[dict[str, Any]]) -> list[tuple[int, float]]:
    found: list[tuple[int, float]] = []
    for index in range(PIVOT, len(bars) - PIVOT):
        window = bars[index - PIVOT : index + PIVOT + 1]
        low = bars[index]["low"]
        if low <= min(bar["low"] for bar in window) and low < max(bar["low"] for bar in window):
            found.append((index, low))
    return found


def _reclaimed(bar: dict[str, Any], support: float) -> bool:
    if bar["low"] >= support or bar["close"] <= support:
        return False
    depth = (support - bar["low"]) / support
    if depth <= 0 or depth > MAX_SWEEP:
        return False
    span = bar["high"] - bar["low"]
    if span <= 0:
        return False
    rejection = (bar["close"] - bar["low"]) / span
    return bar["close"] > bar["open"] or rejection >= REJECTION


def _lost(price: float, level: float) -> bool:
    return price < level * (1 - CUSHION)


def _structure_high(bars: list[dict[str, Any]], support_at: int, sweep_at: int) -> float | None:
    window = bars[support_at + 1 : sweep_at + 1]
    if not window:
        return None
    return max(bar["high"] for bar in window)


def _bos_index(bars: list[dict[str, Any]], sweep_at: int, structure: float) -> int | None:
    for index in range(sweep_at + 1, len(bars)):
        if bars[index]["close"] > structure:
            return index
    return None


def _target(
    bars: list[dict[str, Any]],
    *,
    anchor: float,
    stop: float,
    structure: float,
    confirmed: bool,
    bos_at: int | None,
) -> tuple[float, str]:
    if not confirmed and structure > anchor:
        return structure, "structure"
    start = bos_at if bos_at is not None else 0
    highs = [bar["high"] for bar in bars[start:] if _separate_target(bar["high"], anchor, stop)]
    if highs:
        return min(highs), "liquidity"
    risk = anchor - stop
    return anchor + RR_MULTIPLE * max(risk, 0.0), "rr"


def _separate_target(high: float, anchor: float, stop: float) -> bool:
    """A next target has to clear the entry on the tape and versus the stop.

    The entry bar's own wick often sits a tick above its close. That print is
    not a later liquidity pool, so the existing 2R path stays in force.
    """

    if _px(high) <= _px(anchor):
        return False
    reward = high - anchor
    risk = anchor - stop
    if reward <= 0:
        return False
    if risk > 0 and reward < risk * MIN_REWARD_R:
        return False
    return True


def evaluate_liquidity_hunt(
    history: Any,
    *,
    live_price: float | None = None,
    session_date: str | None = None,
) -> dict[str, Any] | None:
    """One bullish liquidity hunt, or None when the sessions cannot support it."""

    bars = _current_basis_bars(history)
    if len(bars) < MIN_BARS:
        return None
    last = len(bars) - 1
    chosen: dict[str, Any] | None = None
    for support_at, support in _swing_lows(bars):
        for sweep_at in range(support_at + PIVOT, len(bars)):
            if not _reclaimed(bars[sweep_at], support):
                continue
            structure = _structure_high(bars, support_at, sweep_at)
            if structure is None or structure <= support * (1 + CUSHION):
                continue
            bos_at = _bos_index(bars, sweep_at, structure)
            recent = sweep_at >= last - RECENT or (bos_at is not None and bos_at >= last - RECENT)
            if not recent:
                continue
            if chosen is None or sweep_at >= int(chosen["sweep_at"]):
                chosen = {
                    "support_at": support_at,
                    "support": support,
                    "sweep_at": sweep_at,
                    "sweep": bars[sweep_at]["low"],
                    "structure": structure,
                    "bos_at": bos_at,
                }
    if chosen is None:
        return None
    support = float(chosen["support"])
    sweep = float(chosen["sweep"])
    structure = float(chosen["structure"])
    bos_at = chosen["bos_at"]
    price = _positive(live_price) or bars[-1]["close"]
    stop = tick_below(sweep)
    held = bos_at is not None and not _lost(bars[-1]["close"], structure)
    status = "entry" if held else "watch"
    anchor = bars[int(bos_at)]["close"] if held and bos_at is not None else price
    if stop >= anchor:
        return None
    target, kind = _target(
        bars,
        anchor=anchor,
        stop=stop,
        structure=structure,
        confirmed=held,
        bos_at=int(bos_at) if bos_at is not None else None,
    )
    target = tick_floor(target)
    if target <= anchor and not (price >= target):
        return None
    aligned = _session_aligned(bars, session_date) and _setup_aligned(
        price,
        last_close=bars[-1]["close"],
        support=support,
        sweep=sweep,
        structure=structure,
        stop=stop,
        target=target,
        entry=_px(bars[int(bos_at)]["close"]) if held and bos_at is not None else None,
    )
    stop_hit = bool(aligned and price <= stop)
    target_hit = bool(aligned and price >= target)
    prior = bars[-2]["close"] if len(bars) >= 2 else bars[-1]["close"]
    confirmed_hold = (
        held
        and bos_at is not None
        and int(bos_at) <= last - 1
        and bars[-1]["close"] > structure * (1 + CUSHION)
        and prior > structure * (1 + CUSHION)
    )
    safe_entry = bool(aligned and confirmed_hold and not stop_hit and not target_hit and not _lost(price, structure))
    return {
        "status": status,
        "support": _px(support),
        "sweep": _px(sweep),
        "structure": _px(structure),
        "entry": _px(bars[int(bos_at)]["close"]) if held and bos_at is not None else None,
        "stop": stop,
        "target": target,
        "target_kind": kind,
        "target_hit": target_hit,
        "stop_hit": stop_hit,
        "safe_entry": safe_entry,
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


def scan_liquidity_hunt(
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
        reading = evaluate_liquidity_hunt(
            _history_with_today(item.get("history"), item),
            live_price=_positive(item.get("last_price")),
            session_date=str(item.get("session_date") or "")[:10] or None,
        )
        if reading is None or symbol in seen:
            continue
        seen.add(symbol)
        data.append({"symbol": symbol, "name": name, "sector": sector, **reading})
    data.sort(key=_row_rank)
    return {
        "success": True,
        "hint": (
            "صيد السيولة: سحب تحت دعم ثم إغلاق يعود فوقه، ثم إغلاق يكسر الهيكل للأعلى. "
            "الدخول المؤكد بعد كسر الهيكل. الوقف تحت ذيل السحب، والهدف أقرب سيولة أعلاه. "
            "دخول آمن تأكيد داعم فقط عندما يثبت السعر فوق المقاومة المكسورة وهو في طريقه إلى الهدف."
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
