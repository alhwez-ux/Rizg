"""Fast post-correction rebound candidates.

The score is new. It reads OHLC already on the tape and calls the existing
pullback, rebound-confirmation, support-pivot, and BOS detectors as inputs.
It does not change those formulas, guidance, or exit rules.
"""

from __future__ import annotations

from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.bos_quality import evaluate_bos
from app.services.correction_radar import rebound_support_pivot
from app.services.liquidity_hunt import evaluate_liquidity_hunt
from app.services.pullback_dip import evaluate_pullback
from app.services.rebound_confirmation import CONFIRM_BADGE, confirm_rebound_close
from app.services.shariah import (
    classified_status,
    company_name_for,
    is_debt_instrument,
    is_prohibited,
    is_unlisted_symbol,
    sector_for,
)
from app.services.tasi_clock import now_riyadh
from app.services.tick_grid import tick_below, tick_round

LOOKBACK = 60
MIN_BARS = 12
MIN_DIP = 0.03
MAX_DIP = 0.40
MAX_RECOVER_SESSIONS = 8
UNRECOVERED_SESSIONS = 10
MAX_ROWS = 36
STRONG_SCORE = 70

_GUIDANCE = {"دخول آمن", "دخول حذر", "مراقبة", "خروج حذر", "خروج كلي"}
_RANGE_LABELS = {
    "tight": "ضيق",
    "balanced": "متزن",
    "wide": "متذبذب",
    "chaotic": "مضطرب",
}
_ALIGNED_SETUPS = ("pullback:sweep", "pullback:bos", "pullback:support", "bos", "hunt", "rebound")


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
    """Read OHLC when the tape stored it. A close-only bar keeps the close path and does not invent a high or low."""

    rows: list[dict[str, Any]] = []
    if not isinstance(history, list):
        return rows
    previous: float | None = None
    for item in history:
        if not isinstance(item, dict):
            continue
        close = _positive(item.get("close") or item.get("last_price"))
        if close is None:
            continue
        open_ = _positive(item.get("open"))
        high = _positive(item.get("high"))
        low = _positive(item.get("low"))
        measured = high is not None and low is not None and high > low
        if open_ is None:
            open_ = previous if previous is not None else close
        if measured:
            high = max(high, open_, close)
            low = min(low, open_, close)
        else:
            high = max(open_, close)
            low = min(open_, close)
        if high < low:
            continue
        rows.append(
            {
                "open": open_,
                "high": high,
                "low": low,
                "close": close,
                "measured_range": measured,
            }
        )
        previous = close
    if len(rows) > LOOKBACK:
        return rows[-LOOKBACK:]
    return rows


def _recovery_events(bars: list[dict[str, float]]) -> list[dict[str, float | None]]:
    """Prior dips only. The open correction in the last three sessions is not an event."""

    events: list[dict[str, float | None]] = []
    index = 2
    last_historical = len(bars) - 3
    while index < last_historical:
        low = bars[index]["low"]
        left = bars[index - 1]["low"]
        right = bars[index + 1]["low"]
        if low > left or low > right or (low == left and low == right):
            index += 1
            continue
        window = bars[max(0, index - 10) : index]
        if len(window) < 3:
            index += 1
            continue
        peak = max(bar["high"] for bar in window)
        if peak <= low:
            index += 1
            continue
        depth = (peak - low) / peak
        if depth < MIN_DIP or depth > MAX_DIP:
            index += 1
            continue
        span = peak - low
        halfway = low + 0.5 * span
        sessions: float | None = None
        best = 0.0
        end = min(len(bars) - 1, index + MAX_RECOVER_SESSIONS)
        for step in range(index + 1, end + 1):
            gained = (bars[step]["close"] - low) / span
            if gained > best:
                best = gained
            if sessions is None and bars[step]["close"] >= halfway - 1e-9:
                sessions = float(step - index)
        events.append({"sessions": sessions, "recovered": best})
        index += max(int(sessions or 3), 2)
    return events


def recovery_points(events: list[dict[str, Any]]) -> tuple[int, float] | None:
    """Higher when prior dips regained half the drop in fewer sessions."""

    if not events:
        return None
    speeds: list[float] = []
    recovered: list[float] = []
    for event in events:
        raw = event.get("sessions")
        speeds.append(float(raw) if isinstance(raw, (int, float)) and float(raw) > 0 else float(UNRECOVERED_SESSIONS))
        gained = event.get("recovered")
        fraction = float(gained) if isinstance(gained, (int, float)) else 0.0
        recovered.append(min(1.0, max(0.0, fraction)))
    ordered = sorted(speeds)
    median = ordered[len(ordered) // 2]
    speed = max(8.0, 100.0 - (median - 1.0) * 16.0)
    early = (sum(recovered) / len(recovered)) * 100.0
    score = 0.75 * speed + 0.25 * early
    if len(events) == 1:
        score = min(score, 85.0)
    return max(0, min(100, int(round(score)))), median


def range_points(median_pct: float, last_pct: float) -> tuple[int, str]:
    """Volatile tape ranks above a quiet one. A blow-off bar stays chaotic. This screen only."""

    if last_pct > max(10.0, median_pct * 2.5) and last_pct > 8.0:
        return 15, "chaotic"
    if median_pct < 0.8:
        return 15, "tight"
    if median_pct < 1.5:
        return 35, "tight"
    if median_pct <= 3.0:
        return 70, "balanced"
    if median_pct <= 8.0:
        return 100, "wide"
    return 15, "chaotic"


def qualifies_fast_rebound(range_key: str, state: str, setup: str) -> bool:
    """Volatile names only, and only once a sweep, BOS, or rebound is already published."""

    if range_key != "wide" or state not in {"confirmed", "near"}:
        return False
    return setup in _ALIGNED_SETUPS or setup.startswith(_ALIGNED_SETUPS)


def _range_reading(bars: list[dict[str, Any]]) -> tuple[int, str, float] | None:
    """Intraday range when high and low were stored. Otherwise the close-to-close swing already on the tape."""

    sample = bars[-20:]
    measured: list[float] = []
    swings: list[float] = []
    previous: float | None = None
    for bar in sample:
        close = float(bar["close"])
        if close <= 0:
            previous = close if close > 0 else previous
            continue
        if bar.get("measured_range") and float(bar["high"]) > float(bar["low"]):
            measured.append((float(bar["high"]) - float(bar["low"])) / close * 100.0)
        if previous is not None and previous > 0:
            swings.append(abs(close - previous) / previous * 100.0)
        previous = close
    series = measured if len(measured) >= 8 else swings
    if len(series) < 8:
        return None
    ordered = sorted(series)
    median = ordered[len(ordered) // 2]
    last = measured[-1] if measured else series[-1]
    if measured and swings and len(measured) < 8:
        median = (median + measured[-1]) / 2.0
        last = measured[-1]
    score, label = range_points(median, last)
    return score, label, median


def _call(fn: Any, *args: Any, **kwargs: Any) -> Any:
    try:
        return fn(*args, **kwargs)
    except Exception:
        return None


def _readiness(
    history: Any,
    bars: list[dict[str, float]],
    *,
    symbol: str,
    name: str,
    live_price: float,
) -> dict[str, Any]:
    state = "waiting"
    score = 20
    label = "بانتظار الاستقرار"
    entry = stop = target = None
    setup = "none"

    pivot = _call(rebound_support_pivot, [bar["close"] for bar in bars])
    price = bars[-1]["close"]
    cascading = len(bars) >= 3 and bars[-1]["close"] < bars[-2]["close"] < bars[-3]["close"]
    if isinstance(pivot, (int, float)) and pivot > 0 and price > 0 and not cascading:
        dist = (price - float(pivot)) / price
        if 0 <= dist <= 0.025 and bars[-1]["close"] >= bars[-2]["close"]:
            state, score, label = "stable", 58, "استقرار عند الدعم"

    plan = _call(evaluate_pullback, history, live_price=live_price)
    if isinstance(plan, dict) and plan.get("status") in {"entry", "near"}:
        kind = str(plan.get("kind") or "")
        if kind == "sweep":
            state, score, label = "confirmed", 94, "سحب سيولة"
        elif kind == "bos":
            state, score, label = "confirmed", 92, "كسر الهيكل"
        elif kind == "support" and plan.get("status") == "entry":
            state, score, label = "confirmed", 90, "تأكيد الارتداد"
        elif plan.get("status") == "near":
            state, score, label = "near", 74, "اقتراب من الدعم"
        else:
            state, score, label = "confirmed", 90, "تأكيد الارتداد"
        entry = _positive(plan.get("entry"))
        stop = _positive(plan.get("stop"))
        target = _positive(plan.get("target1"))
        setup = f"pullback:{kind}" if kind else "pullback"

    bos = _call(evaluate_bos, history, live_price=live_price)
    if isinstance(bos, dict) and bos.get("direction") == "bullish":
        if state != "confirmed":
            state, score, label = "confirmed", 88, "تأكيد كسر الهيكل"
        if entry is None:
            entry = _positive(bos.get("bos_close"))
            setup = "bos"

    hunt = _call(evaluate_liquidity_hunt, history, live_price=live_price)
    if isinstance(hunt, dict) and hunt.get("status") == "entry" and not hunt.get("stop_hit") and not hunt.get("target_hit"):
        if setup not in {"pullback:sweep", "pullback:bos", "bos"}:
            state, score, label = "confirmed", 92, "سحب سيولة ثم كسر"
            setup = "hunt"
            if entry is None:
                entry = _positive(hunt.get("entry"))
                stop = _positive(hunt.get("stop"))
                target = _positive(hunt.get("target"))

    confirmed = _call(
        confirm_rebound_close,
        {
            "symbol": symbol,
            "name": name,
            "history": history if isinstance(history, list) else [],
            "last_price": live_price,
            "close": live_price,
        },
    )
    if isinstance(confirmed, dict):
        cascading = len(bars) >= 3 and bars[-1]["close"] < bars[-2]["close"] < bars[-3]["close"]
        if setup != "none" or not cascading:
            state, score, label = "confirmed", 100, str(confirmed.get("badge") or CONFIRM_BADGE)
            if setup == "none":
                setup = "rebound"

    if state == "confirmed" and entry is None and price > 0:
        entry = tick_round(price)
        if stop is None and isinstance(pivot, (int, float)) and 0 < float(pivot) < entry:
            stop = tick_below(float(pivot))

    return {
        "state": state,
        "score": score,
        "label": label,
        "entry": None if entry is None else float(entry),
        "stop": None if stop is None else float(stop),
        "target": None if target is None else float(target),
        "setup": setup,
    }


def evaluate_fast_rebound(
    history: Any,
    *,
    symbol: str,
    name: str | None = None,
    sector: str | None = None,
    live_price: float | None = None,
    guidance: str | None = None,
) -> dict[str, Any] | None:
    ticker = str(symbol or "").strip().upper()
    listed = company_name_for(ticker)
    label = str(name or listed or ticker)
    sector_name = str(sector or sector_for(ticker) or "")
    if _blocked(ticker, label, sector_name) or _blocked(ticker, listed, sector_name):
        return None
    price = _positive(live_price)
    taped = _with_live_close(history, price)
    bars = _ohlc_bars(taped)
    if len(bars) < MIN_BARS:
        return None
    recovered = recovery_points(_recovery_events(bars))
    ranged = _range_reading(bars)
    if recovered is None or ranged is None:
        return None
    recovery, sessions = recovered
    range_score, range_key, range_pct = ranged
    # Qualifying names are wide. Skip the existing detectors for every other range.
    if range_key != "wide":
        return None
    ready = _readiness(taped, bars, symbol=ticker, name=label, live_price=price or bars[-1]["close"])
    if not qualifies_fast_rebound(range_key, str(ready["state"]), str(ready["setup"])):
        return None
    score = int(round(0.45 * recovery + 0.25 * range_score + 0.30 * ready["score"]))
    score = max(0, min(100, score))
    status = classified_status(ticker)
    guide = guidance if isinstance(guidance, str) and guidance in _GUIDANCE else None
    return {
        "symbol": ticker,
        "name": label,
        "sector": sector_name,
        "shariah_status": status if status in {"PURE", "MIXED"} else None,
        "score": score,
        "recovery": recovery,
        "recovery_sessions": round(float(sessions), 2),
        "range_pct": round(float(range_pct), 2),
        "range_label": _RANGE_LABELS.get(range_key, range_key),
        "range_key": range_key,
        "readiness": ready["state"],
        "readiness_label": ready["label"],
        "guidance": guide,
        "entry": ready["entry"],
        "stop": ready["stop"],
        "target": ready["target"],
        "setup_key": f"{ticker}:{ready['setup']}",
        "last_price": _px(bars[-1]["close"]),
        "session_open": _px(bars[-1]["open"]),
    }


def _with_live_close(history: Any, price: float | None) -> list[Any]:
    """Same bars the detectors already read, with the displayed close on the last session."""

    rows = [dict(row) for row in history if isinstance(row, dict)] if isinstance(history, list) else []
    if price is None:
        return rows
    if not rows:
        return [{"close": price}]
    last = dict(rows[-1])
    last["close"] = price
    high = _positive(last.get("high"))
    low = _positive(last.get("low"))
    if high is not None:
        last["high"] = max(high, price)
    if low is not None:
        last["low"] = min(low, price)
    return [*rows[:-1], last]


def _history_with_today(history: Any, item: dict[str, Any]) -> list[Any]:
    bars = [dict(row) for row in history if isinstance(row, dict)] if isinstance(history, list) else []
    open_ = _positive(item.get("open"))
    high = _positive(item.get("high"))
    low = _positive(item.get("low"))
    close = _positive(item.get("last_price") or item.get("close"))
    day = str(item.get("session_date") or "")[:10]
    if open_ is None or high is None or low is None or close is None or len(day) < 10:
        return bars
    today = {"date": day, "open": open_, "high": high, "low": low, "close": close}
    if bars and str(bars[-1].get("date") or "")[:10] == day:
        merged = dict(bars[-1])
        merged.update(today)
        return [*bars[:-1], merged]
    return [*bars, today]


def scan_fast_rebound(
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
        history = _history_with_today(item.get("history"), item)
        guide = item.get("guidance")
        reading = evaluate_fast_rebound(
            history,
            symbol=symbol,
            name=name,
            sector=sector,
            live_price=_positive(item.get("last_price")),
            guidance=guide if isinstance(guide, str) else None,
        )
        if reading is None or symbol in seen:
            continue
        shown = _shown_session_price(feed, symbol)
        if shown is not None:
            reading = {**reading, "last_price": _px(shown)}
        seen.add(symbol)
        data.append(reading)
    data.sort(key=lambda row: (-int(row["score"]), -int(row["recovery"]), str(row["symbol"])))
    return {
        "success": True,
        "hint": (
            "أسهم متذبذبة اعتادت الارتداد السريع بعد التصحيح، وتظهر فقط عند سحب سيولة أو كسر هيكل أو تأكيد ارتداد. "
            "الاسم الذي ما زال يهبط بلا تأكيد لا يُعرض."
        ),
        "scanned_at": now_riyadh().isoformat(timespec="seconds"),
        "count": len(data),
        "data": data[:MAX_ROWS],
    }


def _shown_session_price(feed: Any, symbol: str) -> float | None:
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
                "guidance": stored.get("guidance") if isinstance(stored.get("guidance"), str) else None,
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
