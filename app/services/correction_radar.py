"""Correction radar from measured closes and the live tape.

A close still counts when its volume was not stored. Volume, block, and
institutional-flow pillars stay silent until their own inputs exist. A missing
block print or institutional split falls back to the session net, and it is
never described as a block or as institutional flow. Two measured pillars are
required, and a symbol that qualifies for both alerts at once is left off.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, sector_for
from app.services.tasi_clock import now_riyadh, phase_label, session_phase

KIND_APPROACH = "approach"
KIND_REBOUND = "rebound"

SIGNAL_APPROACH = "⚠️ اقتراب تصحيحي (تصريف مؤسسي خفي)"
SIGNAL_REBOUND = "🟢 انتهاء التصحيح (منطقة تجميع مؤسسي / فرصة ارتداد)"

REASON_VOLUME = "حجم متناقص على 3 جلسات صاعدة"
REASON_FLOW = "صافي تدفق مؤسسي سلبي"
REASON_SESSION_FLOW = "صافي تدفق الجلسة سلبي"
REASON_SELL_BLOCKS = "كتل بيعية مؤكدة"
REASON_COOLING = "الزخم يبرد مع الاقتراب من القمة"
REASON_STRETCH = "المدى ممتد فوق متوسط الإغلاق مقارنة بـ ATR"
REASON_RESISTANCE = "السعر عند أعلى إغلاق يومي حديث"
REASON_MFI = "مؤشر السيولة المؤسسية ضعيف والسعر صاعد"
REASON_SUPPORT = "السعر عند أدنى إغلاق يومي حديث"
REASON_ATR = "ملامسة الحد السفلي لتذبذب الإغلاق"
REASON_VWAP = "ارتداد من متوسط الجلسة"
REASON_BUY_BLOCKS = "كتل شرائية عند مستويات منخفضة"
REASON_SESSION_BUY = "صافي تدفق الجلسة موجب عند الدعم"
REASON_STABILIZING = "الزخم يتماسك بعد اختبار الدعم"
REASON_SURGE = "حجم أعلى من متوسط 10 جلسات وإغلاق إيجابي"

HINT = (
    "يظهر السهم عند اجتماع شرطين مقاسين على الأقل: موقع السعر مع تباطؤ الزخم أو الامتداد، "
    "أو الحجم مع التدفق. إذا غابت الكتل أو التدفق المؤسسي يُستخدم صافي تدفق الجلسة دون افتراض كتلة. "
    "التنبيه قراءة استباقية وليس دخولاً مؤكداً."
)

_TOUCH = 0.015
_VWAP_RECLAIM = 0.012
_PULLBACK = 0.03
_SURGE = 1.5
_PRINT_VOLUME = 10_000.0
_PRINT_MEDIAN = 100_000.0
_RANGE_SESSIONS = 20
_MIN_RANGE = 8
_MFI_WEAK = 40.0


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


def _day_key(value: Any) -> str:
    if hasattr(value, "isoformat"):
        return str(value.isoformat())[:10]
    return str(value or "")[:10]


def _bars(history: Any) -> list[tuple[str, float, float | None]]:
    """Dated closes. A missing or print-sized volume is kept as unknown, not as a fake session."""

    raw: list[tuple[str, float, float | None]] = []
    if not isinstance(history, list):
        return []
    for item in history:
        if not isinstance(item, dict):
            continue
        close = _positive(item.get("close") or item.get("last_price"))
        if close is None:
            continue
        raw.append((_day_key(item.get("date")), close, _positive(item.get("volume"))))
    if not raw:
        return []
    raw.sort(key=lambda row: row[0])
    positive = [volume for _, _, volume in raw if volume is not None]
    cleaned: list[tuple[str, float, float | None]] = []
    for day, close, volume in raw:
        if volume is not None and _is_print_volume(volume, positive):
            volume = None
        cleaned.append((day, close, volume))
    merged: list[tuple[str, float, float | None]] = []
    for row in cleaned:
        if merged and row[0] and merged[-1][0] == row[0]:
            previous = merged[-1]
            volume = row[2] if row[2] is not None else previous[2]
            merged[-1] = (row[0], row[1], volume)
        else:
            merged.append(row)
    return merged


def _is_print_volume(volume: float, peers: list[float]) -> bool:
    if not peers:
        return False
    ordered = sorted(peers)
    median = ordered[len(ordered) // 2]
    return median >= _PRINT_MEDIAN and volume < _PRINT_VOLUME


def _day_gap(later: str, earlier: str) -> int | None:
    if len(later) < 10 or len(earlier) < 10:
        return None
    try:
        from datetime import date

        return (date.fromisoformat(later) - date.fromisoformat(earlier)).days
    except ValueError:
        return None


def _near(price: float, level: float, band: float = _TOUCH) -> bool:
    if price <= 0 or level <= 0:
        return False
    return abs(price - level) / level <= band


def _block(snapshot: dict[str, Any], side: str) -> bool:
    trades = int(_num(snapshot.get("block_trades")) or 0)
    volume = _positive(snapshot.get("block_volume") or snapshot.get("last_block_value"))
    if trades < 1 or volume is None:
        return False
    explicit = snapshot.get("block_side")
    if explicit in {"buy", "sell"}:
        return explicit == side
    net = _institutional_net(snapshot)
    if net is None:
        net = _session_net(snapshot)
    if net is None or net == 0:
        return False
    return side == ("sell" if net < 0 else "buy")


def _institutional_net(snapshot: dict[str, Any]) -> float | None:
    """Net institutional riyals from the tape. A stored quote net is not a substitute."""

    if "institutional_inflow" not in snapshot and "institutional_outflow" not in snapshot:
        return None
    inflow = _num(snapshot.get("institutional_inflow"))
    outflow = _num(snapshot.get("institutional_outflow"))
    if inflow is None or outflow is None:
        return None
    if inflow < 0 or outflow < 0 or inflow + outflow <= 0:
        return None
    return inflow - outflow


def _session_net(snapshot: dict[str, Any]) -> float | None:
    """Tape net used only when the institutional split itself is not measurable."""

    if _institutional_net(snapshot) is not None:
        return None
    net = _num(snapshot.get("net_flow"))
    if net is not None and net != 0:
        return net
    buy = _num(snapshot.get("buy_volume"))
    sell = _num(snapshot.get("sell_volume"))
    if buy is not None and sell is not None and buy >= 0 and sell >= 0 and buy + sell > 0:
        return buy - sell
    inflow = _num(snapshot.get("inflow"))
    outflow = _num(snapshot.get("outflow"))
    if inflow is not None and outflow is not None and inflow >= 0 and outflow >= 0 and inflow + outflow > 0:
        return inflow - outflow
    return None


def _measured_mfi(snapshot: dict[str, Any]) -> float | None:
    if snapshot.get("institutional_mfi") is None:
        return None
    mfi = _num(snapshot.get("institutional_mfi"))
    if mfi is None or mfi < 0 or mfi > 100:
        return None
    return mfi


def _close_atr_lower(closes: list[float]) -> float | None:
    if len(closes) < 11:
        return None
    window = closes[-11:]
    changes = [abs(window[index] - window[index - 1]) for index in range(1, len(window))]
    if len(changes) < 10 or sum(changes) <= 0:
        return None
    atr = sum(changes) / len(changes)
    if atr <= 0:
        return None
    mid = sum(window[-10:]) / 10.0
    lower = mid - atr
    return lower if lower > 0 else None


def _cooling(closes: list[float]) -> bool:
    if len(closes) < 4:
        return False
    first, second, third, last = closes[-4:]
    if not (second > first and third > second and last >= third):
        return False
    earlier = third - second
    latest = last - third
    return earlier > 0 and latest < earlier * 0.65


def _stretched(closes: list[float], price: float) -> bool:
    if len(closes) < 11:
        return False
    atr = _close_atr(closes)
    if atr is None or atr <= 0:
        return False
    baseline = sum(closes[-10:]) / 10.0
    prior = closes[:-1][-_RANGE_SESSIONS:]
    if len(prior) < _MIN_RANGE:
        return False
    resistance = max(prior)
    if not (price <= resistance * (1 + _TOUCH) and _near(price, resistance)):
        return False
    return price >= baseline and (price - baseline) >= 1.5 * atr


def _close_atr(closes: list[float]) -> float | None:
    if len(closes) < 11:
        return None
    window = closes[-11:]
    changes = [abs(window[index] - window[index - 1]) for index in range(1, len(window))]
    if len(changes) < 10 or sum(changes) <= 0:
        return None
    return sum(changes) / len(changes)


def _approach(snapshot: dict[str, Any], bars: list[tuple[str, float, float | None]], price: float) -> tuple[int, list[str]]:
    reasons: list[str] = []
    pillars = 0
    closes = [row[1] for row in bars]
    if len(bars) >= 4:
        window = bars[-4:]
        volumes = [row[2] for row in window[-3:]]
        rising = window[1][1] > window[0][1] and window[2][1] > window[1][1] and window[3][1] > window[2][1]
        fading = all(volume is not None for volume in volumes) and volumes[0] > volumes[1] > volumes[2]
        if rising and fading:
            pillars += 1
            reasons.append(REASON_VOLUME)

    flow_reasons: list[str] = []
    net = _institutional_net(snapshot)
    if net is not None and net < 0:
        flow_reasons.append(REASON_FLOW)
    else:
        session_net = _session_net(snapshot)
        if session_net is not None and session_net < 0:
            flow_reasons.append(REASON_SESSION_FLOW)
    if _block(snapshot, "sell"):
        flow_reasons.append(REASON_SELL_BLOCKS)
    if flow_reasons:
        pillars += 1
        reasons.extend(flow_reasons)

    location: list[str] = []
    prior = closes[:-1][-_RANGE_SESSIONS:]
    at_high = False
    if len(prior) >= _MIN_RANGE:
        resistance = max(prior)
        at_high = price <= resistance * (1 + _TOUCH) and _near(price, resistance)
        if at_high:
            location.append(REASON_RESISTANCE)
    mfi = _measured_mfi(snapshot)
    previous = bars[-2][1] if len(bars) >= 2 else None
    if mfi is not None and mfi <= _MFI_WEAK and previous is not None and price > previous:
        location.append(REASON_MFI)
    if location:
        pillars += 1
        reasons.extend(location)
    if at_high and _cooling(closes):
        pillars += 1
        reasons.append(REASON_COOLING)
    if _stretched(closes, price):
        pillars += 1
        reasons.append(REASON_STRETCH)
    return pillars, reasons


def _stabilizing(closes: list[float], price: float, low_zone: bool) -> bool:
    if not low_zone:
        return False
    series = list(closes)
    if not series or abs(series[-1] - price) > 0.000001:
        series.append(price)
    if len(series) < 3:
        return False
    older, previous, last = series[-3], series[-2], series[-1]
    return last >= previous and previous <= older


def _rebound(snapshot: dict[str, Any], bars: list[tuple[str, float, float | None]], price: float) -> tuple[int, list[str]]:
    reasons: list[str] = []
    pillars = 0
    prior = [row[1] for row in bars[:-1]][-_RANGE_SESSIONS:]
    at_support = False
    pullback = False
    if len(prior) >= _MIN_RANGE:
        support = min(prior)
        ceiling = max(prior)
        pullback = ceiling > 0 and (ceiling - support) / ceiling >= _PULLBACK
        at_support = pullback and price >= support * (1 - _TOUCH) and _near(price, support)
    closes = [row[1] for row in bars]
    lower = _close_atr_lower(closes)
    at_atr = (
        pullback
        and lower is not None
        and _near(price, lower)
        and price <= (sum(closes[-10:]) / 10.0)
    )
    vwap = _positive(snapshot.get("session_vwap") or snapshot.get("vwap"))
    session_low = _positive(snapshot.get("session_low"))
    at_vwap = False
    if vwap is not None and session_low is not None and session_low < vwap and price >= vwap:
        at_vwap = (price - vwap) / vwap <= _VWAP_RECLAIM
    location: list[str] = []
    if at_support:
        location.append(REASON_SUPPORT)
    if at_atr:
        location.append(REASON_ATR)
    if at_vwap:
        location.append(REASON_VWAP)
    if location:
        pillars += 1
        reasons.extend(location)

    low_zone = at_support or at_atr or (vwap is not None and price <= vwap)
    if not low_zone and len(prior) >= _MIN_RANGE:
        ordered = sorted(prior)
        low_zone = price <= ordered[max(0, len(ordered) // 4)]
    if _block(snapshot, "buy") and low_zone:
        pillars += 1
        reasons.append(REASON_BUY_BLOCKS)
    else:
        institutional = _institutional_net(snapshot)
        session_net = _session_net(snapshot)
        if low_zone and ((institutional is not None and institutional > 0) or (session_net is not None and session_net > 0)):
            pillars += 1
            reasons.append(REASON_SESSION_BUY)
    if _stabilizing(closes, price, bool(low_zone)):
        pillars += 1
        reasons.append(REASON_STABILIZING)

    if len(bars) >= 11:
        prior_volumes = [row[2] for row in bars[-11:-1]]
        today_volume = bars[-1][2]
        previous_close = bars[-2][1]
        if (
            today_volume is not None
            and len(prior_volumes) == 10
            and all(volume is not None and volume > 0 for volume in prior_volumes)
        ):
            average = sum(volume for volume in prior_volumes if volume is not None) / 10.0
            if average > 0 and today_volume >= average * _SURGE and price > previous_close:
                pillars += 1
                reasons.append(REASON_SURGE)
    return pillars, reasons


def rebound_support_pivot(closes: list[float]) -> float | None:
    """Support a rebound is holding, using the radar's own pullback window.

    The level is the lowest close in that window after a real pullback from the
    high. A flat tape has no pivot, and nothing outside the window is invented.
    """

    prior = [close for close in closes if close > 0][-_RANGE_SESSIONS:]
    if len(prior) < _MIN_RANGE:
        return None
    support = min(prior)
    ceiling = max(prior)
    if support <= 0 or ceiling <= 0:
        return None
    if (ceiling - support) / ceiling < _PULLBACK:
        return None
    return support


def classify_correction(snapshot: dict[str, Any]) -> dict[str, Any] | None:
    if not isinstance(snapshot, dict):
        return None
    symbol = str(snapshot.get("symbol") or "").strip().upper()
    name = str(snapshot.get("name") or "").strip() or company_name_for(symbol) or symbol
    if not is_tasi_main_symbol(symbol) or is_prohibited(symbol) or is_debt_instrument(symbol, name):
        return None
    price = _positive(snapshot.get("last_price") or snapshot.get("price"))
    if price is None:
        return None
    bars = _bars(snapshot.get("history"))
    session_day = _day_key(snapshot.get("session_date"))
    if price and bars and session_day and session_day != bars[-1][0] and not _near(price, bars[-1][1], 0.0005):
        gap = _day_gap(session_day, bars[-1][0])
        previous_close = _positive(snapshot.get("prev_close"))
        continuous = gap is not None and 0 < gap <= 5
        continues_book = previous_close is not None and _near(previous_close, bars[-1][1], 0.003)
        if continuous or continues_book:
            today_volume = _positive(snapshot.get("volume"))
            peers = [volume for _, _, volume in bars if volume is not None]
            if today_volume is not None and _is_print_volume(today_volume, peers):
                today_volume = None
            bars = [*bars, (session_day, price, today_volume)]
    approach_count, approach_reasons = _approach(snapshot, bars, price)
    rebound_count, rebound_reasons = _rebound(snapshot, bars, price)
    if approach_count >= 2 and rebound_count >= 2 and approach_count == rebound_count:
        return None
    if approach_count >= 2 and approach_count >= rebound_count:
        kind = KIND_APPROACH
        signal = SIGNAL_APPROACH
        reasons = approach_reasons
        pillars = approach_count
    elif rebound_count >= 2:
        kind = KIND_REBOUND
        signal = SIGNAL_REBOUND
        reasons = rebound_reasons
        pillars = rebound_count
    else:
        return None
    return {
        "symbol": symbol,
        "name": name,
        "sector": str(snapshot.get("sector") or sector_for(symbol) or ""),
        "last_price": round(price, 4),
        "signal": signal,
        "signal_kind": kind,
        "reasons": reasons,
        "pillars": pillars,
    }


def _tape_snapshot(feed: Any, symbol: str) -> dict[str, Any]:
    tapes = getattr(feed, "_tapes", None)
    if not isinstance(tapes, dict):
        return {}
    tape = tapes.get(symbol)
    if tape is None:
        return {}
    snap = getattr(tape, "snapshot", None)
    if not callable(snap):
        return {}
    try:
        payload = snap()
    except Exception:
        return {}
    return payload if isinstance(payload, dict) else {}


def _levels(feed: Any, symbol: str) -> Any:
    engine = getattr(feed, "_engine", None)
    levels_fn = getattr(engine, "levels_snapshot", None)
    if not callable(levels_fn):
        return None
    try:
        return levels_fn(symbol)
    except Exception:
        return None


def snapshots_from_feed(feed: Any) -> list[dict[str, Any]]:
    if feed is None:
        return []
    universe_fn = getattr(feed, "_universe_symbols", None)
    quotes = getattr(feed, "_quotes", None)
    if not callable(universe_fn) or quotes is None:
        return []
    history_fn = getattr(quotes, "close_history", None)
    price_fn = getattr(quotes, "display_price", None)
    get_fn = getattr(quotes, "get", None)
    if not callable(history_fn) or not callable(price_fn):
        return []
    today = now_riyadh().date().isoformat()
    rows: list[dict[str, Any]] = []
    for symbol in universe_fn() or []:
        ticker = str(symbol or "").strip().upper()
        if not is_tasi_main_symbol(ticker) or is_prohibited(ticker) or is_debt_instrument(ticker):
            continue
        stored = get_fn(ticker) if callable(get_fn) else None
        stored = stored if isinstance(stored, dict) else {}
        live = _tape_snapshot(feed, ticker)
        levels = _levels(feed, ticker)
        shown = getattr(feed, "_shown_price", None)
        if callable(shown):
            price = _positive(shown(ticker))
        else:
            price = _positive(live.get("last_price")) or _positive(price_fn(ticker)) or _positive(stored.get("last_price"))
        if price is None:
            continue
        vwap = _positive(getattr(levels, "vwap", None)) if levels is not None else None
        if vwap is None:
            turnover = _positive(live.get("session_value"))
            quantity = _positive(live.get("session_volume"))
            if turnover is not None and quantity is not None:
                vwap = turnover / quantity
        session_low = _positive(getattr(levels, "session_low", None)) if levels is not None else None
        if session_low is None:
            session_low = _positive(live.get("session_low"))
        volume = _positive(live.get("session_volume")) or _positive(stored.get("volume"))
        rows.append(
            {
                "symbol": ticker,
                "name": company_name_for(ticker) or stored.get("name") or ticker,
                "sector": sector_for(ticker),
                "last_price": price,
                "volume": volume,
                "session_date": today,
                "history": history_fn(ticker),
                "prev_close": stored.get("prev_close"),
                "net_flow": live.get("net_flow") if live.get("net_flow") is not None else stored.get("net_flow"),
                "inflow": live.get("inflow") if live.get("inflow") is not None else stored.get("inflow"),
                "outflow": live.get("outflow") if live.get("outflow") is not None else stored.get("outflow"),
                "buy_volume": live.get("buy_volume") if live.get("buy_volume") is not None else stored.get("buy_volume"),
                "sell_volume": live.get("sell_volume") if live.get("sell_volume") is not None else stored.get("sell_volume"),
                "institutional_inflow": live.get("institutional_inflow"),
                "institutional_outflow": live.get("institutional_outflow"),
                "institutional_mfi": live.get("institutional_mfi"),
                "block_trades": live.get("block_trades") or 0,
                "block_volume": live.get("block_volume"),
                "block_side": live.get("block_side"),
                "session_vwap": vwap,
                "session_low": session_low,
            }
        )
    return rows


def scan_correction_radar(
    feed: Any = None,
    *,
    snapshots: list[dict[str, Any]] | None = None,
    moment: Any = None,
    source: str = "TickChart",
) -> dict[str, Any]:
    current = now_riyadh(moment)
    phase = session_phase(current)
    raw = snapshots if snapshots is not None else snapshots_from_feed(feed)
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw or []:
        classified = classify_correction(item if isinstance(item, dict) else {})
        if classified is None or classified["symbol"] in seen:
            continue
        seen.add(classified["symbol"])
        rows.append(classified)
    rows.sort(key=lambda row: (-int(row["pillars"]), 0 if row["signal_kind"] == KIND_APPROACH else 1, row["symbol"]))
    scanned = current if isinstance(current, datetime) else now_riyadh()
    return {
        "success": True,
        "session_phase": phase,
        "session_label": phase_label(phase),
        "source": source,
        "count": len(rows),
        "approach_count": sum(1 for row in rows if row["signal_kind"] == KIND_APPROACH),
        "rebound_count": sum(1 for row in rows if row["signal_kind"] == KIND_REBOUND),
        "hint": HINT,
        "scanned_at": scanned.isoformat(),
        "data": rows,
    }
