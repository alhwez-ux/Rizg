"""TASI pre-open market intelligence: order-book imbalance and opening auction bias.

Window: 09:30–10:00 Asia/Riyadh. Classifies names as تجميع مبكر or ضغط بيعي مبكر
from buy vs sell book volume, expected opening variation, and large block prints.
"""

from __future__ import annotations

import threading
from copy import deepcopy
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, sector_for
from app.services.tasi_clock import is_preopen_window, is_tasi_weekday, now_riyadh, phase_label, session_phase

SIGNAL_ACCUMULATION = "تجميع مبكر"
SIGNAL_DISTRIBUTION = "ضغط بيعي مبكر"
SIGNAL_BALANCED = "توازن مبكر"

KIND_ACCUMULATION = "accumulation"
KIND_DISTRIBUTION = "distribution"
KIND_BALANCED = "balanced"

LIQUIDITY_ACCUMULATION = "تجميع"
LIQUIDITY_DISTRIBUTION = "تصريف"
LIQUIDITY_BALANCED = "توازن"

WINDOW_START = "09:30"
WINDOW_END = "10:00"
TIMEZONE = "Asia/Riyadh"

_IMBALANCE_THRESHOLD = 0.12
_VARIATION_BOOST = 0.35
_BLOCK_BOOST = 0.18
_STABLE_READINGS = 3
_VOLUME_BAND = 0.20
_MIN_GAP = timedelta(seconds=2)

HINT_LIVE = "مزاد افتتاح تاسي مباشر (09:30–10:00). لا يُعتمد التجميع أو الضغط البيعي إلا إذا ثبتت الطلبات والكتلة لثلاث قراءات متتالية"
HINT_CLOSED = "المزاد مغلق خارج 09:30–10:00 بتوقيت الرياض. لا تُحدَّث قراءة ما قبل الافتتاح خارج هذه النافذة"
HINT_FROZEN = "المزاد مغلق. هذه آخر قراءة مستقرة من نافذة اليوم 09:30–10:00 ولن تُحدَّث حتى مزاد الجلسة التالية"
HINT_IDLE = HINT_CLOSED
HINT_POST = "بعد إغلاق تاسي. الملخص يقيس تغير الإغلاق مقابل متوسط الجلسة، ويفصل الإغلاق القوي عن الضعيف. ليست قراءة مزاد الافتتاح."
SIGNAL_CLOSE_STRONG = "إغلاق قوي"
SIGNAL_CLOSE_WEAK = "إغلاق ضعيف"
SIGNAL_CLOSE_BALANCED = "إغلاق متوازن"
POST_CLOSE_AT = time(15, 0)


def _number(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number else None


def _positive(value: Any) -> float:
    number = _number(value)
    if number is None or number < 0:
        return 0.0
    return number


def _wall_quantity(wall: Any) -> float:
    if isinstance(wall, dict):
        return _positive(wall.get("quantity") or wall.get("size") or wall.get("volume"))
    return _positive(wall)


def expected_opening_price(
    *,
    bid: float | None,
    ask: float | None,
    last: float | None,
    buy_volume: float,
    sell_volume: float,
) -> float | None:
    """Indicative open: auction last if inside the spread, else pressure-weighted mid.

    Buy-heavy books pull the theoretical open toward the offer; sell-heavy books
    pull it toward the bid.
    """

    total = buy_volume + sell_volume
    if bid and ask and bid > 0 and ask > 0 and total > 0:
        weighted = (ask * buy_volume + bid * sell_volume) / total
        if last and bid <= last <= ask:
            return round(float(last), 4)
        return round(float(weighted), 4)
    if last and last > 0:
        return round(float(last), 4)
    if bid and ask and bid > 0 and ask > 0:
        return round((bid + ask) / 2.0, 4)
    if bid and bid > 0:
        return round(float(bid), 4)
    if ask and ask > 0:
        return round(float(ask), 4)
    return None


def classify_preopen(snapshot: dict[str, Any]) -> dict[str, Any] | None:
    """Turn one order-book snapshot into a pre-open momentum row."""

    symbol = str(snapshot.get("symbol") or "").strip().upper()
    name = str(snapshot.get("name") or company_name_for(symbol) or symbol)
    if not is_tasi_main_symbol(symbol) or is_prohibited(symbol) or is_debt_instrument(symbol, name):
        return None

    bid = _number(snapshot.get("bid"))
    ask = _number(snapshot.get("ask"))
    last = _number(snapshot.get("last_price") or snapshot.get("indicative_open") or snapshot.get("expected_open"))
    prev_close = _number(snapshot.get("prev_close"))
    extra_bid = _wall_quantity(snapshot.get("bid_wall"))
    extra_ask = _wall_quantity(snapshot.get("ask_wall"))
    buy_book = max(_positive(snapshot.get("bid_size")), extra_bid)
    sell_book = max(_positive(snapshot.get("ask_size")), extra_ask)
    buy_prints = _positive(snapshot.get("buy_volume"))
    sell_prints = _positive(snapshot.get("sell_volume"))
    if buy_book > 0 or sell_book > 0:
        buy_volume, sell_volume = buy_book, sell_book
    else:
        buy_volume, sell_volume = buy_prints, sell_prints

    block_trades = int(_positive(snapshot.get("block_trades")))
    last_block_value = _number(snapshot.get("last_block_value"))
    inst_in = _positive(snapshot.get("institutional_inflow"))
    inst_out = _positive(snapshot.get("institutional_outflow"))

    if buy_volume <= 0 and sell_volume <= 0 and last is None and bid is None and ask is None:
        return None

    expected = expected_opening_price(
        bid=bid,
        ask=ask,
        last=last,
        buy_volume=buy_volume,
        sell_volume=sell_volume,
    )
    variation = None
    if expected is not None and prev_close and prev_close > 0:
        variation = round(((expected - prev_close) / prev_close) * 100.0, 3)

    book_total = buy_volume + sell_volume
    buy_share = (buy_volume / book_total) if book_total > 0 else None
    imbalance = ((buy_volume - sell_volume) / book_total) if book_total > 0 else None

    block_bias = 0.0
    large_block_side = None
    if inst_in > 0 or inst_out > 0 or block_trades > 0 or extra_bid > 0 or extra_ask > 0:
        if inst_in > inst_out * 1.15:
            block_bias = _BLOCK_BOOST
            large_block_side = "buy"
        elif inst_out > inst_in * 1.15:
            block_bias = -_BLOCK_BOOST
            large_block_side = "sell"
        elif extra_bid > extra_ask * 1.5 and extra_bid > 0:
            block_bias = _BLOCK_BOOST
            large_block_side = "buy"
        elif extra_ask > extra_bid * 1.5 and extra_ask > 0:
            block_bias = -_BLOCK_BOOST
            large_block_side = "sell"
        elif block_trades > 0:
            large_block_side = "mixed"

    variation_bias = 0.0
    if variation is not None:
        variation_bias = max(-1.0, min(1.0, variation / 2.0)) * _VARIATION_BOOST

    book_bias = (imbalance or 0.0) * 0.55
    score = round(book_bias + variation_bias + block_bias, 4)

    if score >= _IMBALANCE_THRESHOLD:
        signal, kind, state = SIGNAL_ACCUMULATION, KIND_ACCUMULATION, LIQUIDITY_ACCUMULATION
    elif score <= -_IMBALANCE_THRESHOLD:
        signal, kind, state = SIGNAL_DISTRIBUTION, KIND_DISTRIBUTION, LIQUIDITY_DISTRIBUTION
    else:
        signal, kind, state = SIGNAL_BALANCED, KIND_BALANCED, LIQUIDITY_BALANCED

    return {
        "symbol": symbol,
        "name": name,
        "sector": str(snapshot.get("sector") or sector_for(symbol) or ""),
        "expected_open": expected,
        "prev_close": prev_close,
        "open_variation_pct": variation,
        "buy_volume": round(buy_volume, 2),
        "sell_volume": round(sell_volume, 2),
        "book_imbalance": round(imbalance, 4) if imbalance is not None else None,
        "buy_share": round(buy_share, 4) if buy_share is not None else None,
        "block_trades": block_trades,
        "last_block_value": last_block_value,
        "large_block_side": large_block_side,
        "signal": signal,
        "signal_kind": kind,
        "liquidity_state": state,
        "score": score,
    }


def snapshots_from_feed(feed: Any) -> list[dict[str, Any]]:
    if feed is None:
        return []
    custom = getattr(feed, "preopen_snapshots", None)
    if callable(custom):
        try:
            rows = custom()
        except Exception:
            rows = []
        if isinstance(rows, list) and rows:
            return rows
    reports: list[dict[str, Any]] = []
    universe_fn = getattr(feed, "_universe_symbols", None)
    report_fn = getattr(feed, "radar_report", None)
    if not callable(universe_fn) or not callable(report_fn):
        return reports
    for symbol in universe_fn() or []:
        ticker = str(symbol or "").strip().upper()
        if not is_tasi_main_symbol(ticker) or is_prohibited(ticker):
            continue
        try:
            report = report_fn(ticker)
        except Exception:
            continue
        if isinstance(report, dict):
            reports.append(report)
    return reports


@dataclass
class _Sample:
    at: datetime
    streak: int
    buy: float
    sell: float
    kind: str
    block_side: str | None
    block_trades: int


_LOCK = threading.Lock()
_tracks: dict[str, _Sample] = {}
_frozen: dict[str, Any] | None = None
_frozen_day: date | None = None


def reset_preopen_memory() -> None:
    """Drop auction streaks and the frozen reading. Tests start from a clean book."""

    global _frozen, _frozen_day
    with _LOCK:
        _tracks.clear()
        _frozen = None
        _frozen_day = None


def _same_level(left: float, right: float) -> bool:
    peak = max(abs(left), abs(right))
    if peak <= 0:
        return True
    return abs(left - right) / peak <= _VOLUME_BAND


def _matches(sample: _Sample, row: dict[str, Any]) -> bool:
    return (
        sample.kind == row["signal_kind"]
        and sample.block_side == row["large_block_side"]
        and sample.block_trades == int(row["block_trades"])
        and _same_level(sample.buy, float(row["buy_volume"]))
        and _same_level(sample.sell, float(row["sell_volume"]))
    )


def _remember(row: dict[str, Any], moment: datetime) -> int:
    symbol = str(row["symbol"])
    previous = _tracks.get(symbol)
    same = previous is not None and _matches(previous, row)
    if previous is not None and moment - previous.at < _MIN_GAP:
        streak = previous.streak if same else 1
    elif same and previous is not None:
        streak = previous.streak + 1
    else:
        streak = 1
    _tracks[symbol] = _Sample(
        at=moment,
        streak=streak,
        buy=float(row["buy_volume"]),
        sell=float(row["sell_volume"]),
        kind=str(row["signal_kind"]),
        block_side=row.get("large_block_side"),
        block_trades=int(row["block_trades"]),
    )
    return streak


def _withhold(row: dict[str, Any]) -> dict[str, Any]:
    quiet = dict(row)
    quiet["signal"] = SIGNAL_BALANCED
    quiet["signal_kind"] = KIND_BALANCED
    quiet["liquidity_state"] = LIQUIDITY_BALANCED
    quiet["large_block_side"] = None
    quiet["score"] = 0.0
    return quiet


def _publish(row: dict[str, Any], moment: datetime) -> dict[str, Any]:
    streak = _remember(row, moment)
    directional = row["signal_kind"] in {KIND_ACCUMULATION, KIND_DISTRIBUTION}
    if directional and streak < _STABLE_READINGS:
        return _withhold(row)
    return row


def _roll_day(day: date) -> None:
    global _frozen, _frozen_day
    if _frozen_day is not None and _frozen_day != day:
        _tracks.clear()
        _frozen = None
        _frozen_day = None


def _after_close(moment: datetime) -> bool:
    """True once the cash session has reached the close, including the weekend after it."""

    current = now_riyadh(moment)
    if not is_tasi_weekday(current):
        return True
    clock = current.time().replace(microsecond=0)
    return clock >= POST_CLOSE_AT


def classify_postclose(snapshot: dict[str, Any]) -> dict[str, Any] | None:
    """Summarize one completed print. A missing close or change stays out."""

    symbol = str(snapshot.get("symbol") or "").strip().upper()
    name = str(snapshot.get("name") or company_name_for(symbol) or symbol)
    if not is_tasi_main_symbol(symbol) or is_prohibited(symbol) or is_debt_instrument(symbol, name):
        return None
    last = _number(snapshot.get("last_price") or snapshot.get("close") or snapshot.get("close_price"))
    previous = _number(snapshot.get("prev_close"))
    change = _number(snapshot.get("change_percent") or snapshot.get("price_change_pct"))
    if change is None and last and previous and previous > 0:
        change = ((last - previous) / previous) * 100.0
    if last is None or last <= 0 or change is None:
        return None
    vwap = _number(snapshot.get("session_vwap") or snapshot.get("vwap"))
    above_value = vwap is None or last >= vwap
    if change >= 0.8 and above_value:
        signal, kind, state = SIGNAL_CLOSE_STRONG, KIND_ACCUMULATION, LIQUIDITY_ACCUMULATION
    elif change <= -0.8:
        signal, kind, state = SIGNAL_CLOSE_WEAK, KIND_DISTRIBUTION, LIQUIDITY_DISTRIBUTION
    else:
        signal, kind, state = SIGNAL_CLOSE_BALANCED, KIND_BALANCED, LIQUIDITY_BALANCED
    buy = _positive(snapshot.get("institutional_inflow") or snapshot.get("inflow") or snapshot.get("buy_volume"))
    sell = _positive(snapshot.get("institutional_outflow") or snapshot.get("outflow") or snapshot.get("sell_volume"))
    return {
        "symbol": symbol,
        "name": name,
        "sector": str(snapshot.get("sector") or sector_for(symbol) or ""),
        "expected_open": round(last, 4),
        "prev_close": previous,
        "open_variation_pct": round(change, 3),
        "buy_volume": round(buy, 2),
        "sell_volume": round(sell, 2),
        "book_imbalance": None,
        "buy_share": None,
        "block_trades": int(_positive(snapshot.get("block_trades"))),
        "last_block_value": _number(snapshot.get("last_block_value")),
        "large_block_side": None,
        "signal": signal,
        "signal_kind": kind,
        "liquidity_state": state,
        "score": round(change, 4),
    }


def _pack(
    current: datetime,
    phase: str,
    rows: list[dict[str, Any]],
    *,
    in_window: bool,
    hint: str,
    source: str,
    scanned_at: str | None = None,
    reading: str = "preopen",
    window_start: str = WINDOW_START,
    window_end: str = WINDOW_END,
) -> dict[str, Any]:
    ordered = sorted(rows, key=lambda row: abs(float(row.get("score") or 0)), reverse=True)
    return {
        "success": True,
        "session_phase": phase,
        "session_label": phase_label(phase),
        "reading": reading,
        "in_window": in_window,
        "window_start": window_start,
        "window_end": window_end,
        "timezone": TIMEZONE,
        "source": source,
        "count": len(ordered),
        "accumulation_count": sum(1 for row in ordered if row["signal_kind"] == KIND_ACCUMULATION),
        "distribution_count": sum(1 for row in ordered if row["signal_kind"] == KIND_DISTRIBUTION),
        "hint": hint,
        "scanned_at": scanned_at or current.isoformat(),
        "data": ordered,
    }


def _outside_payload(current: datetime, phase: str, source: str) -> dict[str, Any]:
    if _frozen is not None and _frozen_day == current.date():
        held = deepcopy(_frozen)
        held["session_phase"] = phase
        held["session_label"] = phase_label(phase)
        held["in_window"] = False
        held["hint"] = HINT_FROZEN
        return held
    return _pack(current, phase, [], in_window=False, hint=HINT_CLOSED, source=source)


def _postclose_payload(current: datetime, phase: str, raw: list[Any], source: str) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        classified = classify_postclose(item if isinstance(item, dict) else {})
        if classified is None or classified["symbol"] in seen:
            continue
        seen.add(classified["symbol"])
        rows.append(classified)
    return _pack(
        current,
        phase,
        rows,
        in_window=False,
        hint=HINT_POST,
        source=source,
        reading="postclose",
        window_start="15:00",
        window_end="15:30",
    )


def scan_preopen(
    feed: Any = None,
    *,
    snapshots: list[dict[str, Any]] | None = None,
    moment: Any = None,
    source: str = "TickChart",
) -> dict[str, Any]:
    current = now_riyadh(moment)
    phase = session_phase(current)
    in_window = is_preopen_window(current)
    with _LOCK:
        _roll_day(current.date())
        if not in_window:
            if _after_close(current):
                raw = snapshots if snapshots is not None else snapshots_from_feed(feed)
                return _postclose_payload(current, phase, raw or [], source)
            return _outside_payload(current, phase, source)

    raw = snapshots if snapshots is not None else snapshots_from_feed(feed)
    classified_rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw or []:
        classified = classify_preopen(item if isinstance(item, dict) else {})
        if classified is None or classified["symbol"] in seen:
            continue
        seen.add(classified["symbol"])
        classified_rows.append(classified)

    with _LOCK:
        _roll_day(current.date())
        if not is_preopen_window(current):
            return _outside_payload(current, phase, source)
        for symbol in [key for key in _tracks if key not in seen]:
            del _tracks[symbol]
        published = [_publish(row, current) for row in classified_rows]
        payload = _pack(current, phase, published, in_window=True, hint=HINT_LIVE, source=source)
        global _frozen, _frozen_day
        _frozen = deepcopy(payload)
        _frozen_day = current.date()
        return payload
