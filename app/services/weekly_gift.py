"""Post-close pick for the next TASI session.

The reference is the latest completed Sunday–Thursday close (15:30 Asia/Riyadh).
Each eligible name is scored across six existing engines. A pick is published only
when the configurable quasi-consensus floor is met. When none pass, the board
shows لا يوجد إجماع اليوم and the closest watchlist name — never a forced weak gift.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any, Mapping

from app.models.screener import is_tasi_main_symbol
from app.services.alert_quality_gate import QuoteFacts, block_reason
from app.services.bos_quality import evaluate_bos
from app.services.ichimoku import ichimoku_reading
from app.services.shariah import (
    classified_status,
    company_name_for,
    is_debt_instrument,
    is_prohibited,
    is_pure,
    shariah_label,
)
from app.services.tasi_clock import latest_completed_session, next_tasi_session_date, now_riyadh, phase_label, session_phase

MIN_BARS = 16
RVOL_MIN = 1.2
CLV_MIN = 0.55
MAX_EXTENSION = 0.06
STOP_CAP = 0.06
TARGET_CAPS = (0.04, 0.07, 0.10)
CONSENSUS_TOTAL = 6
CONSENSUS_MIN = 4
KELL_MIN_BARS = 30
KELL_EMA_FAST = 10
KELL_EMA_SLOW = 20
KELL_EXT_EMA10 = 0.05
KELL_EXT_EMA20 = 0.08
RV3_MIN_BARS = 28
RSI_PERIOD = 14
RSI_LOW = 45.0
RSI_HIGH = 70.0

EMPTY_MESSAGE = "لا تتوفر بيانات إغلاق كافية لهدية منصة رزق."
NO_CONSENSUS_MESSAGE = "لا يوجد إجماع اليوم"
HINT = "تُختار هدية منصة رزق بعد إغلاق الجلسة بتوقيت الرياض للجلسة التالية، وتبقى حتى الإغلاق التالي."
DISCLAIMER = "البيانات المعروضة للاستشراف والتحليل فقط، وليست توصية مالية معتمدة للشراء أو البيع."
CHECK_LABELS = {
    "breakout": "اختراق / BOS",
    "accumulation": "تجميع / سيولة",
    "structure": "هيكل 3RV / قاع أعلى",
    "kell": "Oliver Kell EMA 10/20",
    "ichimoku_rsi": "إيشيموكو / RSI",
    "alert_gate": "alert_quality_gate",
}


def reference_session(moment: datetime | None = None) -> date:
    """Latest Sun–Thu session whose 15:30 close is already final."""

    return latest_completed_session(moment)


def scan_weekly_gift(
    feed: Any = None,
    *,
    snapshots: list[Mapping[str, Any]] | None = None,
    pure_only: bool = False,
    moment: datetime | None = None,
    consensus_min: int = CONSENSUS_MIN,
) -> dict[str, Any]:
    current = now_riyadh(moment)
    session = reference_session(current)
    phase = session_phase(current)
    floor = _consensus_floor(consensus_min)
    trading = phase in {"open", "auction", "preopen"}
    scored: list[dict[str, Any]] = []
    seen: dict[str, dict[str, Any]] = {}
    source = snapshots if snapshots is not None else _snapshots_from_feed(feed, session)
    for item in source:
        if not isinstance(item, Mapping):
            continue
        row = _score_snapshot(item, session, pure_only=pure_only, feed=feed, trading=trading, consensus_min=floor)
        if row is None:
            continue
        previous = seen.get(row["symbol"])
        if previous is None or float(row["score"]) > float(previous["score"]):
            seen[row["symbol"]] = row
    scored = list(seen.values())
    full = [row for row in scored if row["qualified"]]
    full.sort(key=lambda row: (-float(row["score"]), str(row["symbol"])))
    watch_row = None
    if full:
        chosen = full
        message = ""
    elif scored:
        scored.sort(key=lambda row: (-int(row["consensus_met"]), -float(row["score"]), str(row["symbol"])))
        chosen = []
        watch_row = scored[0]
        message = NO_CONSENSUS_MESSAGE
    else:
        chosen = []
        message = EMPTY_MESSAGE
    picks = [_public_pick(row) for row in chosen]
    watch = _public_pick(watch_row) if watch_row is not None else None
    return {
        "success": True,
        "active": True,
        "session_phase": phase,
        "session_label": phase_label(phase),
        "session_date": session.isoformat(),
        "next_session_date": next_tasi_session_date(session + timedelta(days=1)).isoformat(),
        "hint": HINT,
        "message": message,
        "disclaimer": DISCLAIMER,
        "scanned_at": current.isoformat(),
        "consensus_min": floor,
        "consensus_total": CONSENSUS_TOTAL,
        "picks": picks,
        "pick": picks[0] if picks else None,
        "watch": watch,
    }


def _public_pick(row: Mapping[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in row.items() if key != "score"}


def _consensus_floor(value: Any) -> int:
    try:
        floor = int(value)
    except (TypeError, ValueError):
        return CONSENSUS_MIN
    return max(3, min(CONSENSUS_TOTAL, floor))


def _score_snapshot(
    snapshot: Mapping[str, Any],
    session: date,
    *,
    pure_only: bool,
    feed: Any = None,
    trading: bool = False,
    consensus_min: int = CONSENSUS_MIN,
) -> dict[str, Any] | None:
    symbol = str(snapshot.get("symbol") or "").strip().upper()
    name = str(snapshot.get("name") or company_name_for(symbol) or symbol)
    if (
        not symbol
        or not is_tasi_main_symbol(symbol)
        or is_prohibited(symbol)
        or is_debt_instrument(symbol, name)
        or (pure_only and not is_pure(symbol))
    ):
        return None
    listed = company_name_for(symbol)
    if listed and listed != symbol:
        name = listed
    bars = _bars_through(snapshot.get("bars") or snapshot.get("history") or [], session)
    if len(bars) < MIN_BARS:
        return None
    today = bars[-1]
    if str(today.get("date") or "")[:10] != session.isoformat():
        return None
    close = _positive(today.get("close"))
    high = _positive(today.get("high"))
    low = _positive(today.get("low"))
    volume = _positive(today.get("volume"))
    if close is None or high is None or low is None or volume is None or high < low:
        return None
    prior = bars[:-1]
    rvol = _relative_volume(volume, prior)
    obv_rising, close_up, flow = _flow_flags(bars)
    clv = (close - low) / (high - low) if high > low else 0.0
    higher_low = _higher_low(prior)
    resistance = _resistance(prior)
    pivot = _pivot(prior)
    extension = ((close - resistance) / resistance) if resistance else None
    accumulation_met = bool(
        rvol is not None and rvol >= RVOL_MIN and (obv_rising or close_up) and clv >= CLV_MIN
    )
    rebound_met = higher_low is not None and close > higher_low
    breakout_met = bool(
        resistance is not None and extension is not None and 0 < extension <= MAX_EXTENSION
    )
    bos = evaluate_bos(bars)
    bos_met = bool(bos and bos.get("direction") == "bullish")
    breakout_bos_met = breakout_met or bos_met
    rv3 = _rising_valleys(bars)
    structure_met = bool((rv3 and close > float(rv3["l3"])) or rebound_met)
    kell = _kell_reading(bars)
    kell_met = bool(kell["aligned"] and not kell["crossback"] and not kell["overextended"])
    ichimoku = ichimoku_reading(bars)
    rsi_value = _rsi([bar["close"] for bar in bars])
    ichimoku_source = _ichimoku_source(bars)
    context_met = _context_met(ichimoku, rsi_value)
    gate_reason = _alert_gate_reason(
        feed,
        snapshot,
        symbol,
        bars,
        close=close,
        rvol=rvol,
        flow=flow,
        trading=trading,
    )
    gate_met = gate_reason is None
    checks = [
        _check("breakout", breakout_bos_met, _breakout_bos_text(breakout_met, bos_met, resistance, close, bos)),
        _check("accumulation", accumulation_met, _accumulation_text(accumulation_met, rvol, obv_rising, close_up, clv)),
        _check("structure", structure_met, _structure_text(structure_met, rv3, rebound_met, higher_low)),
        _check("kell", kell_met, _kell_text(kell)),
        _check("ichimoku_rsi", context_met, _context_text(ichimoku, rsi_value), tooltip=ichimoku_source),
        _check("alert_gate", gate_met, _gate_text(gate_reason)),
    ]
    consensus_met = sum(1 for item in checks if item["met"])
    support = _recent_support(prior, close)
    anchor = resistance if resistance is not None and resistance < close else None
    swing = higher_low if higher_low is not None and higher_low < close else None
    stop, targets = _plan(close, anchor, swing, None if anchor or swing else support)
    if stop is None or targets is None:
        stop, targets = _capped_plan(close)
    if stop is None or targets is None:
        return None
    target_1, target_2, target_3 = targets
    level = resistance if resistance is not None else pivot if pivot is not None else close
    qualified = consensus_met >= consensus_min
    return {
        "score": _score(
            rvol=rvol,
            flow=flow,
            extension=extension,
            clv=clv,
            obv_rising=obv_rising,
            close_up=close_up,
            accumulation_met=accumulation_met,
            rebound_met=rebound_met,
            breakout_met=breakout_bos_met,
            above_support=support is not None and close > support,
            above_pivot=pivot is not None and close > pivot,
            consensus_met=consensus_met,
            kell_penalty=kell["crossback"] or kell["overextended"],
        ),
        "symbol": symbol,
        "name": name,
        "close_price": round(close, 2),
        "breakout_price": f"{level:.2f}",
        "target_1": f"{target_1:.2f}",
        "target_2": f"{target_2:.2f}",
        "target_3": f"{target_3:.2f}",
        "stop_loss": f"{stop:.2f}",
        "accumulation": _accumulation_text(accumulation_met, rvol, obv_rising, close_up, clv),
        "rebound": _structure_text(structure_met, rv3, rebound_met, higher_low),
        "breakout": _breakout_bos_text(breakout_met, bos_met, resistance, close, bos),
        "accumulation_met": accumulation_met,
        "rebound_met": structure_met,
        "breakout_met": breakout_bos_met,
        "qualified": qualified,
        "consensus_met": consensus_met,
        "consensus_total": CONSENSUS_TOTAL,
        "consensus_label": f"{consensus_met}/{CONSENSUS_TOTAL}",
        "checks": checks,
        "ichimoku_source": ichimoku_source,
        "rsi": None if rsi_value is None else round(rsi_value, 1),
        "shariah_status": classified_status(symbol),
        "shariah_label": shariah_label(symbol),
    }


def _score(
    *,
    rvol: float | None,
    flow: float | None,
    extension: float | None,
    clv: float,
    obv_rising: bool,
    close_up: bool,
    accumulation_met: bool,
    rebound_met: bool,
    breakout_met: bool,
    above_support: bool,
    above_pivot: bool,
    consensus_met: int = 0,
    kell_penalty: bool = False,
) -> float:
    score = 0.0
    if accumulation_met:
        score += 40.0 + (rvol or 0.0) * 10.0
    elif rvol is not None:
        score += min(rvol, RVOL_MIN) * 8.0
    if obv_rising:
        score += 6.0
    if close_up:
        score += 4.0
    if clv >= CLV_MIN:
        score += 3.0
    if rebound_met:
        score += 30.0
    elif above_support:
        score += 8.0
    if breakout_met:
        score += 30.0 - (extension or 0.0) * 20.0
    elif above_pivot:
        score += 8.0
    if flow is not None and flow > 0:
        score += min(flow / 1_000_000.0, 5.0)
    score += consensus_met * 18.0
    if kell_penalty:
        score -= 16.0
    return score


def _accumulation_text(
    met: bool,
    rvol: float | None,
    obv_rising: bool,
    close_up: bool,
    clv: float,
) -> str:
    if met and rvol is not None:
        if obv_rising and close_up:
            return f"تدفق صاعد مع سيولة {rvol:.1f}× دون تصريف"
        if obv_rising:
            return f"تدفق تراكمي صاعد مع سيولة {rvol:.1f}× دون تصريف"
        return f"سيولة {rvol:.1f}× مع إغلاق صاعد دون تصريف"
    if rvol is None:
        return "لم يتحقق: لا توجد سيولة كافية لقياس التجميع"
    if rvol < RVOL_MIN:
        return f"لم يتحقق: السيولة {rvol:.1f}× دون عتبة التجميع"
    if clv < CLV_MIN:
        return "لم يتحقق: السيولة موجودة مع إغلاق في نطاق التصريف"
    return "لم يتحقق: لا يوجد تدفق صاعد أو إغلاق إيجابي"


def _rebound_text(met: bool, higher_low: float | None) -> str:
    if met and higher_low is not None:
        return f"قاع أعلى عند {higher_low:.2f} والسعر فوقه"
    return "لم يتحقق: لا يوجد ارتداد مؤكد من قاع أعلى"


def _breakout_text(met: bool, resistance: float | None, close: float) -> str:
    if met and resistance is not None:
        return f"إغلاق فوق المقاومة {resistance:.2f}"
    if resistance is None:
        return "لم يتحقق: لا توجد مقاومة واضحة للاختراق"
    if close <= resistance:
        return f"لم يتحقق: الإغلاق دون المقاومة {resistance:.2f}"
    return f"لم يتحقق: الابتعاد عن المقاومة {resistance:.2f} تجاوز الحد المسموح"


def _check(ident: str, met: bool, text: str, tooltip: str = "") -> dict[str, Any]:
    return {
        "id": ident,
        "label": CHECK_LABELS[ident],
        "met": met,
        "text": text,
        "tooltip": tooltip,
    }


def _breakout_bos_text(
    breakout_met: bool,
    bos_met: bool,
    resistance: float | None,
    close: float,
    bos: Mapping[str, Any] | None,
) -> str:
    if bos_met and bos is not None:
        return f"تأكيد BOS صاعد فوق {float(bos.get('bos') or 0):.2f}"
    return _breakout_text(breakout_met, resistance, close)


def _structure_text(
    met: bool,
    rv3: Mapping[str, Any] | None,
    rebound_met: bool,
    higher_low: float | None,
) -> str:
    if rv3 is not None:
        state = "اختراق مؤكد" if rv3.get("state") == "confirmed" else "تهيؤ"
        return f"3RV {state} · قاع ثالث {float(rv3['l3']):.2f}"
    return _rebound_text(rebound_met and met, higher_low)


def _kell_reading(bars: list[dict[str, Any]]) -> dict[str, Any]:
    empty = {"aligned": False, "crossback": False, "overextended": False, "ema10": None, "ema20": None, "ready": False}
    if len(bars) < KELL_MIN_BARS:
        return empty
    closes = [bar["close"] for bar in bars]
    ema10 = _ema(closes, KELL_EMA_FAST)
    ema20 = _ema(closes, KELL_EMA_SLOW)
    fast = ema10[-1]
    slow = ema20[-1]
    if fast is None or slow is None or fast <= 0 or slow <= 0:
        return empty
    close = closes[-1]
    aligned = close > fast and close > slow and fast > slow
    overextended = aligned and (
        (close - fast) / fast >= KELL_EXT_EMA10 or (close - slow) / slow >= KELL_EXT_EMA20
    )
    crossback = False
    if close < fast:
        start = max(KELL_EMA_SLOW, len(closes) - 6)
        for index in range(start, len(closes) - 1):
            prior_fast = ema10[index]
            prior_slow = ema20[index]
            if prior_fast is None or prior_slow is None:
                continue
            if closes[index] > prior_fast and closes[index] > prior_slow and prior_fast > prior_slow:
                crossback = True
                break
    return {
        "aligned": aligned,
        "crossback": crossback,
        "overextended": overextended,
        "ema10": fast,
        "ema20": slow,
        "ready": True,
    }


def _kell_text(kell: Mapping[str, Any]) -> str:
    if not kell.get("ready"):
        return "لم يتحقق: بيانات EMA 10/20 غير كافية"
    if kell.get("crossback"):
        return "لم يتحقق: EMA Crossback تحت متوسط 10"
    if kell.get("overextended"):
        return "لم يتحقق: امتداد سعري بعيد عن EMA 10/20"
    if kell.get("aligned"):
        return f"توافق صاعد · EMA10 {float(kell['ema10']):.2f} فوق EMA20 {float(kell['ema20']):.2f}"
    return "لم يتحقق: لا يوجد توافق صاعد لـ EMA 10/20"


def _ema(closes: list[float], period: int) -> list[float | None]:
    out: list[float | None] = [None] * len(closes)
    if len(closes) < period or period < 1:
        return out
    prev = sum(closes[:period]) / period
    out[period - 1] = prev
    weight = 2 / (period + 1)
    for index in range(period, len(closes)):
        prev = closes[index] * weight + prev * (1 - weight)
        out[index] = prev
    return out


def _rising_valleys(bars: list[dict[str, Any]]) -> dict[str, Any] | None:
    if len(bars) < RV3_MIN_BARS:
        return None
    lows: list[int] = []
    span = 2
    for index in range(span, len(bars) - span):
        low = bars[index]["low"]
        neighbors = [bars[cursor]["low"] for cursor in range(index - span, index + span + 1) if cursor != index]
        if neighbors and all(low < neighbor for neighbor in neighbors):
            lows.append(index)
    if len(lows) < 3:
        return None
    last = len(bars) - 1
    close = bars[last]["close"]
    found: dict[str, Any] | None = None
    for a in range(len(lows) - 2):
        for b in range(a + 1, len(lows) - 1):
            for c in range(b + 1, len(lows)):
                i1, i2, i3 = lows[a], lows[b], lows[c]
                l1, l2, l3 = bars[i1]["low"], bars[i2]["low"], bars[i3]["low"]
                if not (l1 < l2 < l3) or last - i3 > 22:
                    continue
                if close < l3 * 0.995:
                    continue
                neck = max(bar["high"] for bar in bars[i1 : i3 + 1])
                if neck <= l3:
                    continue
                rvol = _relative_volume(bars[last]["volume"], bars[:-1])
                confirmed = close > neck * 1.0015 and rvol is not None and rvol >= RVOL_MIN
                found = {"l1": l1, "l2": l2, "l3": l3, "neckline": neck, "state": "confirmed" if confirmed else "setup"}
    return found


def _rsi(closes: list[float], period: int = RSI_PERIOD) -> float | None:
    prices = [price for price in closes if price > 0]
    if len(prices) < period + 1:
        return None
    gain = 0.0
    loss = 0.0
    for index in range(1, period + 1):
        diff = prices[index] - prices[index - 1]
        if diff >= 0:
            gain += diff
        else:
            loss -= diff
    avg_gain = gain / period
    avg_loss = loss / period
    for index in range(period + 1, len(prices)):
        diff = prices[index] - prices[index - 1]
        avg_gain = (avg_gain * (period - 1) + (diff if diff > 0 else 0.0)) / period
        avg_loss = (avg_loss * (period - 1) + (-diff if diff < 0 else 0.0)) / period
    if avg_loss == 0:
        return 50.0 if avg_gain == 0 else 100.0
    value = 100 - 100 / (1 + avg_gain / avg_loss)
    return value if value == value else None


def _context_met(ichimoku: Mapping[str, Any] | None, rsi_value: float | None) -> bool:
    rsi_ok = rsi_value is not None and RSI_LOW <= rsi_value <= RSI_HIGH
    if not rsi_ok:
        return False
    if ichimoku is None:
        return rsi_value is not None and rsi_value >= 50
    trend = ichimoku.get("trend")
    position = ichimoku.get("position")
    return trend == "up" or position == "above"


def _context_text(ichimoku: Mapping[str, Any] | None, rsi_value: float | None) -> str:
    rsi_bit = "RSI غير متاح" if rsi_value is None else f"RSI {rsi_value:.1f}"
    if ichimoku is None:
        cloud = "سحابة غير مكتملة"
    elif ichimoku.get("trend") == "up" or ichimoku.get("position") == "above":
        cloud = "إيشيموكو فوق السحابة"
    elif ichimoku.get("position") == "inside":
        cloud = "إيشيموكو داخل السحابة"
    else:
        cloud = "إيشيموكو تحت السحابة"
    met = _context_met(ichimoku, rsi_value)
    prefix = "" if met else "لم يتحقق: "
    return f"{prefix}{cloud} · {rsi_bit}"


def _ichimoku_source(bars: list[dict[str, Any]]) -> str:
    tags = {str(bar.get("source") or "").strip().lower() for bar in bars}
    yahoo = "yahoo" in tags
    tick = "tickerchart" in tags or "tickchart" in tags
    if yahoo and tick:
        return "المصدر: تكرتشارت مع احتياطي ياهو"
    if yahoo:
        return "المصدر: ياهو الاحتياطي"
    return "المصدر: تكرتشارت"


def _alert_gate_reason(
    feed: Any,
    snapshot: Mapping[str, Any],
    symbol: str,
    bars: list[dict[str, Any]],
    *,
    close: float,
    rvol: float | None,
    flow: float | None,
    trading: bool,
) -> str | None:
    prev_close = bars[-2]["close"] if len(bars) >= 2 else None
    stale = snapshot.get("is_stale_snapshot") is True
    age = 0.0
    price = close
    if feed is not None:
        book = getattr(feed, "_quotes", None)
        getter = getattr(book, "get", None)
        loaded = None
        if callable(getter):
            try:
                loaded = getter(symbol)
            except Exception:
                loaded = None
        if isinstance(loaded, dict):
            stale = stale or loaded.get("is_stale_snapshot") is True
            quoted = _positive(loaded.get("last_price") or loaded.get("close"))
            if quoted is not None and not trading:
                price = close
            previous = _positive(loaded.get("prev_close") or loaded.get("previous_close"))
            if previous is not None:
                prev_close = previous
            try:
                age = float(loaded.get("age_sec")) if loaded.get("age_sec") is not None else 0.0
            except (TypeError, ValueError):
                age = 0.0
    facts = QuoteFacts(
        price_source="tickerchart",
        price=price,
        prev_close=prev_close,
        age_sec=age if trading else 0.0,
        is_stale_snapshot=stale,
        net_flow=flow,
        volume_ratio=rvol,
    )
    notice = {
        "symbol": symbol,
        "kind": "opportunity",
        "id": f"entry-{symbol}",
        "net_flow": flow,
        "volume_ratio": rvol,
    }
    return block_reason(notice, facts, trading=trading)


def _gate_text(reason: str | None) -> str:
    if reason is None:
        return "alert_quality_gate يسمح بالقراءة على إغلاق الجلسة"
    return f"لم يتحقق: alert_quality_gate · {reason}"


def _bars_through(rows: Any, session: date) -> list[dict[str, Any]]:
    cutoff = session.isoformat()
    found: list[dict[str, Any]] = []
    if not isinstance(rows, list):
        return found
    for item in rows:
        if not isinstance(item, Mapping):
            continue
        day = str(item.get("date") or "")[:10]
        close = _positive(item.get("close"))
        if len(day) < 10 or day > cutoff or close is None:
            continue
        found.append(
            {
                "date": day,
                "open": _positive(item.get("open")) or close,
                "high": _positive(item.get("high")) or close,
                "low": _positive(item.get("low")) or close,
                "close": close,
                "volume": _positive(item.get("volume")) or 0.0,
                "source": str(item.get("source") or "").strip().lower(),
            }
        )
    found.sort(key=lambda row: row["date"])
    collapsed: dict[str, dict[str, Any]] = {}
    for row in found:
        collapsed[str(row["date"])] = row
    return [collapsed[day] for day in sorted(collapsed)]


def _relative_volume(volume: float, prior: list[dict[str, Any]]) -> float | None:
    sample = [bar["volume"] for bar in prior[-20:] if bar["volume"] > 0]
    if len(sample) < 8:
        return None
    average = sum(sample) / len(sample)
    if average <= 0:
        return None
    return volume / average


def _flow_flags(bars: list[dict[str, Any]]) -> tuple[bool, bool, float | None]:
    """Rising OBV and/or an up close. The delta is only a ranking input."""

    series = _obv(bars)
    close_up = len(bars) >= 2 and bars[-1]["close"] > bars[-2]["close"]
    if len(series) < 6:
        return False, close_up, None
    delta = series[-1] - series[-5]
    return series[-1] > series[-5], close_up, delta


def _obv(bars: list[dict[str, Any]]) -> list[float]:
    total = 0.0
    previous: float | None = None
    series: list[float] = []
    for bar in bars:
        close = bar["close"]
        if previous is not None:
            if close > previous:
                total += bar["volume"]
            elif close < previous:
                total -= bar["volume"]
        series.append(total)
        previous = close
    return series


def _higher_low(prior: list[dict[str, Any]]) -> float | None:
    lows: list[float] = []
    wing = 2
    for index in range(wing, len(prior) - wing):
        low = prior[index]["low"]
        neighbors = [prior[cursor]["low"] for cursor in range(index - wing, index + wing + 1) if cursor != index]
        if neighbors and all(low < neighbor for neighbor in neighbors):
            lows.append(low)
    if len(lows) < 2 or lows[-1] <= lows[-2]:
        return None
    return lows[-1]


def _resistance(prior: list[dict[str, Any]]) -> float | None:
    highs = [bar["high"] for bar in prior[-15:] if bar["high"] > 0]
    if len(highs) < 8:
        return None
    return max(highs)


def _pivot(prior: list[dict[str, Any]]) -> float | None:
    if not prior:
        return None
    bar = prior[-1]
    high = _positive(bar.get("high"))
    low = _positive(bar.get("low"))
    close = _positive(bar.get("close"))
    if high is None or low is None or close is None or high < low:
        return None
    return (high + low + close) / 3.0


def _recent_support(prior: list[dict[str, Any]], close: float) -> float | None:
    lows = [bar["low"] for bar in prior[-6:] if 0 < bar["low"] < close]
    if not lows:
        return None
    return min(lows)


def _plan(
    close: float,
    breakout: float | None,
    higher_low: float | None,
    support: float | None,
) -> tuple[float | None, tuple[float, float, float] | None]:
    structural = [
        level
        for level in (
            breakout * 0.997 if breakout else None,
            higher_low * 0.995 if higher_low else None,
            support * 0.995 if support else None,
        )
        if level is not None and 0 < level < close
    ]
    if not structural:
        return _capped_plan(close)
    stop = max(structural)
    if close - stop > close * STOP_CAP:
        stop = close * (1 - STOP_CAP)
    if stop >= close:
        stop = close * (1 - STOP_CAP)
    return _targets_from_stop(close, stop)


def _capped_plan(close: float) -> tuple[float | None, tuple[float, float, float] | None]:
    if close <= 0:
        return None, None
    return _targets_from_stop(close, close * (1 - STOP_CAP))


def _targets_from_stop(close: float, stop: float) -> tuple[float | None, tuple[float, float, float] | None]:
    if stop >= close:
        stop = close * (1 - STOP_CAP)
    risk = close - stop
    if risk <= 0:
        return None, None
    targets: list[float] = []
    for step, cap in zip((1.0, 1.7, 2.4), TARGET_CAPS, strict=True):
        raw = close + risk * step
        ceiling = close * (1 + cap)
        price = min(max(raw, close * (1 + cap * 0.65)), ceiling)
        if targets and price <= targets[-1]:
            price = min(ceiling, targets[-1] + close * 0.012)
        if price <= close:
            price = ceiling
        if price <= close:
            return None, None
        targets.append(round(price, 2))
    if not (targets[0] < targets[1] < targets[2]):
        return None, None
    rounded_stop = round(stop, 2)
    if rounded_stop >= close:
        rounded_stop = round(close * (1 - STOP_CAP), 2)
    if rounded_stop >= close:
        return None, None
    return rounded_stop, (targets[0], targets[1], targets[2])


def _snapshots_from_feed(feed: Any, session: date) -> list[dict[str, Any]]:
    if feed is None:
        return []
    rows: list[dict[str, Any]] = []
    for symbol in _symbols(feed):
        bars = _feed_bars(feed, symbol, session)
        if bars:
            rows.append({"symbol": symbol, "bars": bars})
    return rows


def _symbols(feed: Any) -> list[str]:
    loader = getattr(feed, "_universe_symbols", None)
    if not callable(loader):
        return []
    try:
        found = loader()
    except Exception:
        return []
    if not isinstance(found, list):
        return []
    return [str(item).strip().upper() for item in found if str(item).strip()]


def _feed_bars(feed: Any, symbol: str, session: date) -> list[dict[str, Any]]:
    """History through the completed session. A later print never replaces that close."""

    rows: list[Any] = []
    reader = getattr(feed, "daily_closes", None)
    if callable(reader):
        try:
            loaded = reader(symbol)
        except Exception:
            loaded = []
        if isinstance(loaded, list):
            rows.extend(loaded)
    book = getattr(feed, "_quotes", None)
    if not rows:
        history = getattr(book, "close_history", None)
        if callable(history):
            try:
                loaded = history(symbol)
            except Exception:
                loaded = []
            if isinstance(loaded, list):
                rows.extend(loaded)
    cutoff = session.isoformat()
    official = _official_session_bar(book, symbol, cutoff)
    completed: list[Any] = []
    seen = False
    for row in rows:
        if isinstance(row, Mapping) and str(row.get("date") or "")[:10] == cutoff:
            seen = True
            completed.append(_fill_missing_range(row, official))
        else:
            completed.append(row)
    if not seen and official is not None:
        completed.append(official)
    return completed


def _official_session_bar(book: Any, symbol: str, cutoff: str) -> dict[str, Any] | None:
    """The quote-book close for the reference session. A later session is ignored."""

    getter = getattr(book, "get", None)
    if not callable(getter):
        return None
    try:
        loaded = getter(symbol)
    except Exception:
        return None
    if not isinstance(loaded, dict) or str(loaded.get("session_date") or "")[:10] != cutoff:
        return None
    close = _positive(loaded.get("last_price") or loaded.get("close"))
    if close is None:
        return None
    return {
        "date": cutoff,
        "open": loaded.get("open") or loaded.get("session_open") or close,
        "high": loaded.get("high") or loaded.get("session_high") or close,
        "low": loaded.get("low") or loaded.get("session_low") or close,
        "close": close,
        "volume": loaded.get("volume") or loaded.get("session_volume") or 0,
    }


def _fill_missing_range(row: Mapping[str, Any], official: dict[str, Any] | None) -> dict[str, Any]:
    """Keep a stored close. Fill only a missing open, high, low, or volume from that session's quote."""

    completed = dict(row)
    if official is None:
        return completed
    for key in ("open", "high", "low", "volume"):
        if _positive(completed.get(key)) is None and _positive(official.get(key)) is not None:
            completed[key] = official[key]
    if _positive(completed.get("close")) is None:
        completed["close"] = official["close"]
    return completed


def _positive(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number <= 0 or abs(number) == float("inf"):
        return None
    return number
