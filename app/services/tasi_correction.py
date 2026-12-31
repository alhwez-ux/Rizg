"""TASI index correction states from measured daily bars and leader tapes.

Missing volume, EMA history, institutional flow, or block prints stay silent.
The index is never marked safe until twenty measured closes exist.
An approach alert needs two independent signs at a developed swing high.
A confirmed correction needs price weakness plus a second down close or leader outflow.
"""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.services.tasi_index import current_tasi_index, quote_from_local_bridge

logger = logging.getLogger(__name__)

_DATA_ROOTS = (
    Path(__file__).resolve().parents[2] / "data",
    Path("data"),
)

STATE_SAFE = "safe"
STATE_APPROACH = "approach"
STATE_CONFIRMED = "confirmed"
STATE_ENDING = "ending"
STATE_REBOUND = "rebound"
STATE_UP = "continue_up"
STATE_DOWN = "continue_down"
STATE_RANGE = "range"

LABELS = {
    STATE_SAFE: "آمن",
    STATE_APPROACH: "اقتراب تصحيحي ⚠️",
    STATE_CONFIRMED: "تصحيح جارٍ 🔴",
    STATE_ENDING: "اقتراب انتهاء التصحيح",
    STATE_REBOUND: "ارتداد ونهاية تصحيح ✅",
    STATE_UP: "استمرار الصعود",
    STATE_DOWN: "استمرار الهبوط",
    STATE_RANGE: "استمرار التذبذب",
}

REASON_PEAKS = "قمم صاعدة بأحجام متناقصة"
REASON_EMA = "كسر متوسط 20"
REASON_VWAP = "كسر متوسط الجلسة"
REASON_SUPPORT = "كسر دعم الإغلاقات الأخيرة"
REASON_TWO_DOWN = "إغلاق جلستين متتاليتين بسالب"
REASON_OUTFLOW = "تدفق خارج من الأسهم القيادية"
REASON_NEAR = "اقتراب من دعم أو متوسط 50"
REASON_DRY = "جفاف في حجوم البيع"
REASON_CANDLE = "شمعة ارتداد إيجابية بحجم أعلى من المتوسط"
REASON_FLOW_IN = "سيولة مؤسسية داخلة في القياديات"
REASON_BLOCKS = "كتل شرائية عند القاع"
REASON_FORTNIGHT = "إغلاق أدنى من إغلاق قبل عشرة جلسات تداول"
REASON_HIGH = "اقتراب من قمة التأرجح"
REASON_STRETCH = "المدى ممتد فوق المتوسط مقارنة بـ ATR"
REASON_COOL = "الزخم يبرد مع الاقتراب من القمة"
REASON_STABLE = "الزخم يتماسك بعد اختبار الدعم"
REASON_BREADTH = "اتساع القياديات يتحسن"
REASON_UP = "السعر فوق متوسط الاتجاه والدعم"
REASON_DOWN = "السعر تحت المحور مع ضغط بيعي"
REASON_RANGE = "السعر داخل نطاق بلا اختراق"

LEADERS = ("2222", "1120", "1180", "7010", "2010", "1150")
_TOUCH = 0.015
_SURGE = 1.5
_STRONG = 0.004
_CACHE_SECONDS = 60.0
# A print must clear the latched level by this much, twice in a row, before the
# index alert may change. Smaller chops stay on the current state.
_BREAK_CUSHION = 0.0015
_BREAK_CONFIRMATIONS = 2
_RIYADH = timezone(timedelta(hours=3))
_bars_cache: tuple[float, list[tuple[str, float, float]]] | None = None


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


def _ema(values: list[float], period: int) -> float | None:
    if len(values) < period or period < 1:
        return None
    seed = sum(values[:period]) / period
    weight = 2.0 / (period + 1)
    current = seed
    for price in values[period:]:
        current = price * weight + current * (1.0 - weight)
    return current


def _nearest(price: float, levels: list[float | None], *, prefer_under: bool) -> float | None:
    """Pick the structural print closest to the index, on the side the state is reading."""

    pool = [level for level in levels if level is not None and level > 0]
    if not pool or price <= 0:
        return None
    if prefer_under:
        sided = [level for level in pool if level <= price * (1 + _TOUCH)]
    else:
        sided = [level for level in pool if level >= price * (1 - _TOUCH)]
    chosen = sided or pool
    return min(chosen, key=lambda level: abs(level - price))


def _near(price: float, level: float | None) -> bool:
    if level is None or price <= 0 or level <= 0:
        return False
    return abs(price - level) / level <= _TOUCH


def _bars(history: Any) -> list[tuple[str, float, float]]:
    rows: list[tuple[str, float, float]] = []
    if not isinstance(history, list):
        return []
    for item in history:
        if not isinstance(item, dict):
            continue
        close = _positive(item.get("close") or item.get("last_price"))
        volume = _positive(item.get("volume"))
        if close is None or volume is None:
            continue
        day = str(item.get("date") or "")[:10]
        rows.append((day, close, volume))
    rows.sort(key=lambda row: row[0])
    return rows


def _leader_stats(leaders: Any, index_near_low: bool) -> dict[str, int]:
    measured = negative = positive = blocks = 0
    if not isinstance(leaders, list):
        return {"measured": 0, "negative": 0, "positive": 0, "blocks": 0}
    for item in leaders:
        if not isinstance(item, dict):
            continue
        symbol = str(item.get("symbol") or "").strip().upper()
        if symbol not in LEADERS:
            continue
        inflow = _num(item.get("institutional_inflow")) if "institutional_inflow" in item else None
        outflow = _num(item.get("institutional_outflow")) if "institutional_outflow" in item else None
        if inflow is not None and outflow is not None and inflow >= 0 and outflow >= 0 and inflow + outflow > 0:
            measured += 1
            net = inflow - outflow
            if net < 0:
                negative += 1
            elif net > 0:
                positive += 1
        trades = int(_num(item.get("block_trades")) or 0)
        block_volume = _positive(item.get("block_volume") or item.get("last_block_value"))
        if index_near_low and trades >= 1 and block_volume is not None and item.get("block_side") == "buy":
            blocks += 1
    return {"measured": measured, "negative": negative, "positive": positive, "blocks": blocks}


def _close_atr(closes: list[float]) -> float | None:
    if len(closes) < 11:
        return None
    window = closes[-11:]
    changes = [abs(window[index] - window[index - 1]) for index in range(1, len(window))]
    if len(changes) < 10 or sum(changes) <= 0:
        return None
    return sum(changes) / len(changes)


def _baseline_vwap(closes: list[float], volumes: list[float]) -> float | None:
    if len(closes) < 20 or len(volumes) < 20:
        return None
    window_closes = closes[-20:]
    window_volumes = volumes[-20:]
    total = sum(window_volumes)
    if total <= 0:
        return None
    return sum(close * volume for close, volume in zip(window_closes, window_volumes)) / total


def _meaningful_peaks(closes: list[float], volumes: list[float]) -> bool:
    """Three rising closes on fading volume, and a climb large enough to be a swing."""

    if len(closes) < 4 or len(volumes) < 4:
        return False
    if not (closes[-1] > closes[-2] > closes[-3] and volumes[-1] < volumes[-2] < volumes[-3]):
        return False
    base = closes[-4]
    if base <= 0:
        return False
    return (closes[-1] - base) / base >= _STRONG


def _index_cooling(closes: list[float]) -> bool:
    if len(closes) < 4:
        return False
    first, second, third, last = closes[-4:]
    if not (second > first and third > second and last >= third):
        return False
    earlier = third - second
    return earlier > 0 and (last - third) < earlier * 0.65


def _index_stabilizing(closes: list[float]) -> bool:
    if len(closes) < 3:
        return False
    older, previous, last = closes[-3], closes[-2], closes[-1]
    if last >= previous and previous <= older:
        return True
    if last < previous and older > previous:
        drop_now = previous - last
        drop_before = older - previous
        return drop_before > 0 and drop_now > 0 and drop_now < drop_before * 0.7
    return False


def _breadth_improving(leaders: Any) -> bool:
    up = down = 0
    if not isinstance(leaders, list):
        return False
    for item in leaders:
        if not isinstance(item, dict):
            continue
        symbol = str(item.get("symbol") or "").strip().upper()
        if symbol not in LEADERS:
            continue
        series = _bars(item.get("history"))
        if len(series) < 2:
            continue
        if series[-1][1] > series[-2][1]:
            up += 1
        elif series[-1][1] < series[-2][1]:
            down += 1
    return up >= 2 and up > down


def _continuation(
    closes: list[float],
    *,
    last: float,
    previous: float,
    ema_now: float | None,
    vwap: float | None,
    vwap20: float | None,
    weekly: float | None,
    prior_high: float | None,
    heavy_out: bool,
) -> tuple[str, float, float | None, str] | None:
    """Trend continuation or a bounded range, only after correction states decline."""

    if len(closes) < 20 or last <= 0 or previous <= 0:
        return None
    window = closes[-21:-1]
    if len(window) < 10:
        return None
    band_high = max(window)
    band_low = min(window)
    if band_high <= 0 or band_low <= 0:
        return None
    width = (band_high - band_low) / last
    above_mean = ema_now is not None and last > ema_now
    below_mean = ema_now is not None and last < ema_now
    rising = last > previous and last > closes[-5]
    falling = last < previous and last < closes[-5]
    held_vwap = vwap is None or last >= vwap
    lost_vwap = vwap is not None and last < vwap
    floor = _nearest(last, [ema_now, vwap, vwap20, weekly, band_low], prefer_under=True)
    ceiling = _nearest(last, [ema_now, vwap, prior_high, band_high], prefer_under=False)
    if above_mean and rising and held_vwap and floor is not None and last >= floor:
        return STATE_UP, floor, None, REASON_UP
    mid = (band_low + band_high) / 2
    under_pivot = lost_vwap or heavy_out or last < mid
    if below_mean and falling and under_pivot and ceiling is not None and last <= ceiling:
        return STATE_DOWN, ceiling, None, REASON_DOWN
    inside = band_low * 1.001 < last < band_high * 0.999
    if inside and 0.004 <= width <= 0.045 and not rising and not falling:
        return STATE_RANGE, band_low, band_high, REASON_RANGE
    return None


def classify_tasi_index(snapshot: dict[str, Any]) -> dict[str, Any] | None:
    """Return one index state, or None when the daily series is too short to judge."""

    if not isinstance(snapshot, dict):
        return None
    series = _bars(snapshot.get("history"))
    closes = [row[1] for row in series]
    volumes = [row[2] for row in series]
    if len(closes) < 4:
        return None
    last = closes[-1]
    previous = closes[-2]
    change = ((last - previous) / previous) * 100.0 if previous else None
    reasons: list[str] = []

    peaks = _meaningful_peaks(closes, volumes)
    prior_high = max(closes[-21:-1]) if len(closes) >= 4 else None
    at_swing_high = prior_high is not None and last >= prior_high * (1 - _TOUCH) and last <= prior_high * (1 + _TOUCH)
    atr = _close_atr(closes)
    baseline = sum(closes[-20:]) / 20.0 if len(closes) >= 20 else (sum(closes[-10:]) / 10.0 if len(closes) >= 10 else None)
    stretched = (
        at_swing_high
        and atr is not None
        and baseline is not None
        and last >= baseline
        and (last - baseline) >= 1.5 * atr
    )
    cooling = at_swing_high and _index_cooling(closes)
    ema_now = _ema(closes, 20)
    ema_prev = _ema(closes[:-1], 20)
    ema_break = (
        ema_now is not None
        and ema_prev is not None
        and closes[-2] >= ema_prev
        and last < ema_now
    )
    vwap = _positive(snapshot.get("session_vwap"))
    vwap_break = vwap is not None and closes[-2] >= vwap and last < vwap

    prior = closes[:-2]
    support = min(prior[-20:]) if len(prior) >= 15 else None
    support_break = support is not None and last < support
    two_down = closes[-1] < closes[-2] < closes[-3]

    ema50 = _ema(closes, 50)
    weekly = min(closes[-6:-1]) if len(closes) >= 6 else None
    monthly = min(closes[-21:-1]) if len(closes) >= 21 else None
    near_support = _near(last, ema50) or _near(last, weekly) or _near(last, monthly)
    drying = volumes[-1] < volumes[-2] < volumes[-3] and last < closes[-4]
    below_fast = ema_now is not None and last < ema_now

    prior_volumes = volumes[-11:-1]
    average = sum(prior_volumes) / len(prior_volumes) if len(prior_volumes) == 10 else None
    strong = (
        last > previous
        and previous > 0
        and (last - previous) / previous >= _STRONG
        and average is not None
        and volumes[-1] >= average * _SURGE
    )

    leaders = _leader_stats(snapshot.get("leaders"), near_support or at_swing_high)
    heavy_out = leaders["measured"] >= 2 and leaders["negative"] >= 2 and leaders["negative"] * 2 >= leaders["measured"]
    heavy_in = leaders["measured"] >= 2 and leaders["positive"] >= 2 and leaders["positive"] * 2 >= leaders["measured"]
    breadth = _breadth_improving(snapshot.get("leaders"))
    improving = heavy_in or leaders["blocks"] >= 1 or breadth
    fortnight_down = len(closes) >= 11 and last < closes[-11]
    lookback = closes[-60:] if len(closes) >= 20 else closes
    peak = max(lookback[:-1]) if len(lookback) > 2 else None
    trough = min(lookback[:-1]) if len(lookback) > 2 else None
    left_the_high = peak is not None and trough is not None and peak > 0 and trough <= peak * (1 - 0.02)
    vwap20 = _baseline_vwap(closes, volumes)
    tested_zone = left_the_high and (
        (trough is not None and _near(last, trough))
        or _near(last, ema50)
        or _near(last, vwap20)
        or (vwap is not None and last >= vwap * (1 - _TOUCH) and _near(last, vwap))
    )
    late = False
    if left_the_high and peak is not None and trough is not None and peak > trough:
        recovered = (last - trough) / (peak - trough)
        late = recovered > 0.62 and not _near(last, trough) and not _near(last, vwap20) and not _near(last, vwap)
    stabilizing = _index_stabilizing(closes)
    recent_peak = max(closes[-20:]) if closes else last
    drawdown = (recent_peak - last) / recent_peak if recent_peak else 0.0
    structural = fortnight_down and drawdown >= 0.03 and ema_now is not None and last < ema_now

    state: str | None = None
    approach_signs = sum(1 for flag in (peaks, cooling, stretched) if flag)
    confirmed_break = support_break and two_down and heavy_out
    confirmed_structure = structural and (two_down or heavy_out)
    if strong and tested_zone and improving and not late and not fortnight_down:
        state = STATE_REBOUND
        reasons.append(REASON_CANDLE)
        if heavy_in:
            reasons.append(REASON_FLOW_IN)
        if leaders["blocks"] >= 1:
            reasons.append(REASON_BLOCKS)
        if breadth:
            reasons.append(REASON_BREADTH)
    elif tested_zone and stabilizing and improving and not late and not strong:
        state = STATE_ENDING
        reasons.append(REASON_NEAR)
        reasons.append(REASON_STABLE)
        if heavy_in:
            reasons.append(REASON_FLOW_IN)
        if breadth:
            reasons.append(REASON_BREADTH)
        if leaders["blocks"] >= 1:
            reasons.append(REASON_BLOCKS)
    elif confirmed_break or confirmed_structure:
        state = STATE_CONFIRMED
        if confirmed_break:
            reasons.extend([REASON_SUPPORT, REASON_TWO_DOWN, REASON_OUTFLOW])
        if structural:
            reasons.append(REASON_FORTNIGHT)
            if two_down and not confirmed_break:
                reasons.append(REASON_TWO_DOWN)
            if heavy_out and not confirmed_break:
                reasons.append(REASON_OUTFLOW)
    elif len(closes) >= 20 and at_swing_high and approach_signs >= 2:
        state = STATE_APPROACH
        reasons.append(REASON_HIGH)
        if peaks:
            reasons.append(REASON_PEAKS)
        if cooling:
            reasons.append(REASON_COOL)
        if stretched:
            reasons.append(REASON_STRETCH)
        if ema_break:
            reasons.append(REASON_EMA)
        if vwap_break:
            reasons.append(REASON_VWAP)
    else:
        follow = _continuation(
            closes,
            last=last,
            previous=previous,
            ema_now=ema_now,
            vwap=vwap,
            vwap20=vwap20,
            weekly=weekly,
            prior_high=prior_high,
            heavy_out=heavy_out,
        )
        if follow is not None:
            state, level, level_high = follow[0], follow[1], follow[2]
            reasons.append(follow[3])
        elif len(closes) >= 20:
            state = STATE_SAFE
        else:
            return None

    extension = baseline + 1.5 * atr if baseline is not None and atr is not None else None
    if state == STATE_APPROACH:
        level = _nearest(last, [prior_high, extension], prefer_under=False)
        level_high = None
    elif state == STATE_REBOUND:
        level = _nearest(last, [trough, ema50, weekly, monthly, vwap20, vwap], prefer_under=True)
        level_high = None
    elif state == STATE_ENDING:
        level = _nearest(last, [trough, ema50, weekly, monthly, vwap20, vwap], prefer_under=True)
        level_high = None
    elif state == STATE_CONFIRMED:
        level = _nearest(last, [support, ema_now, trough], prefer_under=False)
        level_high = None
    elif state not in {STATE_UP, STATE_DOWN, STATE_RANGE}:
        level = None
        level_high = None

    return {
        "symbol": "TASI",
        "state": state,
        "label": LABELS[state],
        "alert": state in {STATE_APPROACH, STATE_CONFIRMED},
        "value": round(last, 2),
        "change_percent": None if change is None else round(change, 4),
        "reasons": reasons,
        "level": None if level is None else round(level, 2),
        "level_high": None if level_high is None else round(level_high, 2),
        "ema20": None if ema_now is None else round(ema_now, 2),
        "ema50": None if ema50 is None else round(ema50, 2),
    }


def parse_tasi_chart(payload: dict[str, Any]) -> list[tuple[str, float, float]]:
    """Collapse Yahoo candles into one Riyadh session: last close and summed volume.

    The daily chart for this index returns a single bar, so the caller asks for hourly
    candles and this function folds them into sessions.
    """

    result = ((payload.get("chart") or {}).get("result") or [None])[0] or {}
    stamps = result.get("timestamp") if isinstance(result, dict) else None
    quote = ((result.get("indicators") or {}).get("quote") or [None])[0] if isinstance(result, dict) else None
    closes = quote.get("close") if isinstance(quote, dict) else None
    volumes = quote.get("volume") if isinstance(quote, dict) else None
    if not isinstance(stamps, list) or not isinstance(closes, list):
        return []
    folded: dict[str, tuple[float, float]] = {}
    for index, stamp in enumerate(stamps):
        close = _positive(closes[index] if index < len(closes) else None)
        if close is None:
            continue
        raw_volume = volumes[index] if isinstance(volumes, list) and index < len(volumes) else None
        volume = _num(raw_volume)
        if volume is None or volume < 0:
            volume = 0.0
        try:
            day = datetime.fromtimestamp(float(stamp), tz=_RIYADH).date().isoformat()
        except (TypeError, ValueError, OSError):
            continue
        previous = folded.get(day)
        if previous is None:
            folded[day] = (close, volume)
        else:
            folded[day] = (close, previous[1] + volume)
    rows = [(day, close, volume) for day, (close, volume) in folded.items() if volume > 0]
    rows.sort(key=lambda row: row[0])
    return rows


def completed_sessions(
    bars: list[tuple[str, float, float]],
    now: datetime | None = None,
) -> list[tuple[str, float, float]]:
    """Drop today's candle before 16:00 Riyadh so a partial session cannot fake fading volume."""

    if not bars:
        return []
    clock = now.astimezone(_RIYADH) if now is not None else datetime.now(_RIYADH)
    if bars[-1][0] != clock.date().isoformat():
        return list(bars)
    if clock.weekday() in (4, 5):
        return list(bars)
    if clock.hour >= 16:
        return list(bars)
    return list(bars[:-1])


def cached_tasi_bars(*, fetcher: Any = None) -> list[tuple[str, float, float]]:
    global _bars_cache
    now = time.monotonic()
    if fetcher is None and _bars_cache and now - _bars_cache[0] < _CACHE_SECONDS:
        return list(_bars_cache[1])
    load = fetcher or _local_tasi_bars
    try:
        bars = list(load() or [])
    except Exception:
        logger.warning("TASI correction history unavailable", exc_info=True)
        return list(_bars_cache[1]) if _bars_cache else []
    if bars and fetcher is None:
        _bars_cache = (now, bars)
    return bars


def _download_tasi_bars() -> list[tuple[str, float, float]]:
    """Yahoo hourly download stays off. Correction reads TickChart daily TASI bars."""

    return _local_tasi_bars()


def _local_tasi_bars() -> list[tuple[str, float, float]]:
    rows: list[tuple[str, float, float]] = []
    for bar in _local_tasi_daily_bars():
        day = str(bar.get("date") or "")[:10]
        close = _positive(bar.get("close"))
        volume = _positive(bar.get("volume"))
        if len(day) < 10 or close is None or volume is None:
            continue
        rows.append((day, close, volume))
    rows.sort(key=lambda row: row[0])
    return rows


def _local_tasi_daily_bars() -> list[dict[str, Any]]:
    for root in _DATA_ROOTS:
        cache_path = root / "ohlc_cache" / "TASI.json"
        try:
            payload = json.loads(cache_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            payload = None
        bars = payload.get("bars") if isinstance(payload, dict) else None
        if isinstance(bars, list) and bars:
            return [dict(row) for row in bars if isinstance(row, dict)]
        daily_path = root / "tickchart_daily.json"
        try:
            daily = json.loads(daily_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        book = daily.get("bars") if isinstance(daily, dict) else None
        bars = book.get("TASI") if isinstance(book, dict) else None
        if isinstance(bars, list) and bars:
            return [dict(row) for row in bars if isinstance(row, dict)]
    return []


def _leader_rows(feed: Any) -> list[dict[str, Any]]:
    if feed is None:
        return []
    quotes = getattr(feed, "_quotes", None)
    tapes = getattr(feed, "_tapes", None)
    tapes = tapes if isinstance(tapes, dict) else {}
    rows: list[dict[str, Any]] = []
    for symbol in LEADERS:
        tape = tapes.get(symbol)
        snap = getattr(tape, "snapshot", None)
        live: dict[str, Any] = {}
        if callable(snap):
            try:
                payload = snap()
                if isinstance(payload, dict):
                    live = payload
            except Exception:
                live = {}
        history = []
        if quotes is not None and callable(getattr(quotes, "close_history", None)):
            try:
                history = quotes.close_history(symbol)
            except Exception:
                history = []
        rows.append(
            {
                "symbol": symbol,
                "history": history,
                "institutional_inflow": live.get("institutional_inflow"),
                "institutional_outflow": live.get("institutional_outflow"),
                "block_trades": live.get("block_trades") or 0,
                "block_volume": live.get("block_volume"),
                "block_side": live.get("block_side"),
            }
        )
    return rows


class IndexAlertHold:
    """The last index alert the lamp is allowed to show, plus the band that releases it."""

    def __init__(
        self,
        published: dict[str, Any],
        support: float | None,
        resistance: float | None,
        arm: str | None = None,
        votes: int = 0,
    ) -> None:
        self.published = published
        self.support = support
        self.resistance = resistance
        self.arm = arm
        self.votes = votes


def strong_index_levels(
    closes: list[float],
    live: float | None = None,
) -> tuple[float | None, float | None]:
    """Nearest swing support under the print and swing resistance above it.

    These pivots are not the twenty-session band the alert latch uses.
    """

    pivot = 3
    if len(closes) < pivot * 2 + 3:
        return None, None
    anchor = live if live is not None and live > 0 else closes[-1]
    if anchor <= 0:
        return None, None
    lows: list[float] = []
    highs: list[float] = []
    for index in range(pivot, len(closes) - pivot):
        price = closes[index]
        left = closes[index - pivot : index]
        right = closes[index + 1 : index + 1 + pivot]
        if price < min(left) and price < min(right):
            lows.append(price)
        if price > max(left) and price > max(right):
            highs.append(price)
    under = [level for level in lows[-8:] if level < anchor]
    over = [level for level in highs[-8:] if level > anchor]
    support = max(under) if under else None
    resistance = min(over) if over else None
    return support, resistance


def index_band(closes: list[float]) -> tuple[float | None, float | None]:
    """Twenty-session floor and ceiling. The latest close is inside this band."""

    if len(closes) < 6:
        return None, None
    window = closes[-20:]
    low = min(window)
    high = max(window)
    if low <= 0 or high <= low:
        return None, None
    return low, high


def _quiet_copy(held: dict[str, Any], fresh: dict[str, Any]) -> dict[str, Any]:
    """Keep the latched alert and let only the latest index print move."""

    published = dict(held)
    published["value"] = fresh.get("value")
    published["change_percent"] = fresh.get("change_percent")
    return published


def _band_after_break(
    side: str,
    price: float,
    old_support: float | None,
    old_resistance: float | None,
    measured_support: float | None,
    measured_resistance: float | None,
) -> tuple[float | None, float | None]:
    """The broken level becomes the other side, so the new state stays put."""

    if side == "resistance":
        ceiling = measured_resistance if measured_resistance is not None and measured_resistance > price else None
        return old_resistance, ceiling
    floor = measured_support if measured_support is not None and measured_support < price else None
    return floor, old_support


def _recovery_lost(published: dict[str, Any], price: float | None, change: float | None) -> bool:
    """A recovery phrase cannot cite a level the live index has already lost on a down day."""

    if published.get("state") not in {STATE_ENDING, STATE_REBOUND}:
        return False
    level = _positive(published.get("level"))
    if level is None or price is None or price <= 0:
        return False
    if price >= level * (1.0 - _BREAK_CUSHION):
        return False
    return change is not None and change < 0


def _as_support_break(published: dict[str, Any]) -> dict[str, Any]:
    broken = dict(published)
    broken["state"] = STATE_CONFIRMED
    broken["label"] = LABELS[STATE_CONFIRMED]
    broken["alert"] = True
    reasons = [item for item in (broken.get("reasons") or []) if isinstance(item, str)]
    if REASON_SUPPORT not in reasons:
        reasons.append(REASON_SUPPORT)
    broken["reasons"] = reasons
    return broken


def _keep_or_mark_lost_support(
    held: IndexAlertHold,
    fresh: dict[str, Any],
    price: float | None,
    change: float | None,
) -> IndexAlertHold:
    """Stay on the latched alert unless the cited recovery level has broken, twice."""

    published = _quiet_copy(held.published, fresh)
    if not _recovery_lost(published, price, change):
        return IndexAlertHold(published, held.support, held.resistance)
    votes = held.votes + 1 if held.arm == "lost-support" else 1
    if votes < _BREAK_CONFIRMATIONS:
        return IndexAlertHold(published, held.support, held.resistance, "lost-support", votes)
    return IndexAlertHold(_as_support_break(published), held.support, held.resistance)


def hold_index_alert(
    held: IndexAlertHold | None,
    fresh: dict[str, Any],
    *,
    price: float | None,
    support: float | None,
    resistance: float | None,
    session_change: float | None = None,
) -> IndexAlertHold:
    """Publish a new index alert only after a confirmed support or resistance break.

    Inside the latched band the fresh classification is ignored, so leader ticks
    and small swings cannot change the lamp. A recovery reading is the exception
    when the live index is already through the level it cites, on a down day.
    Stock guidance is not consulted.
    """

    change = session_change if session_change is not None else _num(fresh.get("change_percent"))
    if fresh.get("state") is None:
        if held is None:
            return IndexAlertHold(dict(fresh), support, resistance)
        return held
    if held is None or held.published.get("state") is None:
        opened = IndexAlertHold(dict(fresh), support, resistance)
        if _recovery_lost(opened.published, price, change):
            return _keep_or_mark_lost_support(opened, fresh, price, change)
        return opened
    if price is None or price <= 0 or (held.support is None and held.resistance is None):
        if price is not None and price > 0:
            return _keep_or_mark_lost_support(held, fresh, price, change)
        return IndexAlertHold(_quiet_copy(held.published, fresh), held.support, held.resistance)

    broke_support = held.support is not None and price < held.support * (1 - _BREAK_CUSHION)
    broke_resistance = held.resistance is not None and price > held.resistance * (1 + _BREAK_CUSHION)
    if broke_support == broke_resistance:
        return _keep_or_mark_lost_support(held, fresh, price, change)

    side = "support" if broke_support else "resistance"
    votes = held.votes + 1 if held.arm == side else 1
    if votes < _BREAK_CONFIRMATIONS:
        return IndexAlertHold(_quiet_copy(held.published, fresh), held.support, held.resistance, side, votes)

    next_support, next_resistance = _band_after_break(
        side, price, held.support, held.resistance, support, resistance
    )
    return IndexAlertHold(dict(fresh), next_support, next_resistance)


_index_hold: IndexAlertHold | None = None


def reset_index_hold() -> None:
    global _index_hold
    _index_hold = None


def build_tasi_correction(
    feed: Any = None,
    *,
    bars: list[tuple[str, float, float]] | None = None,
    live_price: float | None = None,
    hold: list[IndexAlertHold | None] | None = None,
) -> dict[str, Any]:
    series = completed_sessions(bars if bars is not None else cached_tasi_bars())
    history = [{"date": day, "close": close, "volume": volume} for day, close, volume in series]
    classified = classify_tasi_index({"history": history, "leaders": _leader_rows(feed)})
    if classified is None:
        closes = [close for _day, close, _volume in series]
        return _with_strong_levels(
            {
                "success": True,
                "symbol": "TASI",
                "state": None,
                "label": "",
                "alert": False,
                "value": None,
                "change_percent": None,
                "reasons": [],
                "level": None,
                "level_high": None,
                "ema20": None,
                "ema50": None,
            },
            closes,
            live_price,
        )
    closes = [close for _day, close, _volume in series]
    support, resistance = index_band(closes)
    quote = current_tasi_index() or quote_from_local_bridge()
    session_change = _num(quote.get("change_percent")) if isinstance(quote, dict) else None
    if live_price is None or live_price <= 0:
        live_price = _positive(quote.get("value")) if isinstance(quote, dict) else None
    price = live_price if live_price is not None and live_price > 0 else None
    global _index_hold
    slot = hold if hold is not None else None
    current = slot[0] if slot is not None else _index_hold
    updated = hold_index_alert(
        current,
        classified,
        price=price,
        support=support,
        resistance=resistance,
        session_change=session_change,
    )
    if slot is not None:
        slot[0] = updated
    else:
        _index_hold = updated
    payload = _with_strong_levels({"success": True, **updated.published}, closes, price)
    if price is None:
        payload["value"] = None
        payload["change_percent"] = None
    return payload


def _with_strong_levels(payload: dict[str, Any], closes: list[float], live: float | None) -> dict[str, Any]:
    support, resistance = strong_index_levels(closes, live)
    payload["strong_support"] = None if support is None else round(support, 2)
    payload["strong_resistance"] = None if resistance is None else round(resistance, 2)
    return payload
