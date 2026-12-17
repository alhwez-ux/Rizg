"""Immediate intraday alert at the onset of a breakout, not after the move has stretched.

The print must be a fresh break above the opening price, or above VWAP when the
open is missing. Only the extension off that reference is capped, so a gap in the
day-change figure cannot veto the first push through the open. A session whose
high has already traveled past a full daily range is not an onset. The print has to be a real lift off the open
that is still holding the session high and still has a target above it. A down or choppy cloud only qualifies
when that follow-through is intact. A fade off the high, a dip back through the
open, or a distributing tape is not an onset. When a volume or flow reading is
present it must be genuinely strong; a missing reading does not block the alert.
A one-tick wiggle is ignored.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import classified_status, company_name_for, is_debt_instrument, is_prohibited, shariah_label
from app.services.tasi_clock import TASI_TZ

# Ignores a one-tick wiggle. It is not the line that separates the session's real lifts.
MICRO_PUSH = 0.35
# A print still holding the high inside a normal daily range is still the launch.
# Past this, the move is no longer the onset.
STRETCHED_RANGE = 10.0
# Share of the open-to-high lift given back. Past this the print is no longer at the strength.
HOLD_GIVEBACK = 0.22
# A down or choppy cloud must still be sitting on that strength.
WEAK_FOLLOW_GIVEBACK = 0.12
WICK_REJECT_SHARE = 0.50
DISTRIBUTION_SHARE = 0.46
# Present liquidity must clear this. A blank volume or flow field stays out of the decision.
STRONG_VOLUME = 1.5
STRONG_FLOW_SHARE = 0.60
_UP_TRENDS = {"up", "صاعد", "bullish"}
_DOWN_TRENDS = {"down", "هابط", "bearish"}
_CHOP_TRENDS = {"range", "تذبذب", "chop", "mixed"}
COOLDOWN_SECONDS = 15 * 60
# A print this far under the fired price is a real pullback, not a one-tick wiggle.
RETRACE_CUSHION = 0.0015
RETRACE_NOTE = "تراجع دون سعر الإشارة"

SURGE_TITLE = "انطلاقة لحظية"


def alert_classification_note(title: str, detail: str = "") -> str:
    """Short history note for a notice the existing rules already accepted."""

    label = str(title or "")
    if "بعد اختبار" in label:
        head = "اختراق بعد اختبار · السيولة غير تصريفية والهدف فوق الإغلاق"
    elif "انطلاقة" in label:
        head = "انطلاقة مبكرة · زخم فوق الافتتاح والهدف محاذٍ"
    elif "مراقبة" in label:
        head = "مراقبة · فحص الحجم والزخم اللحظي"
    elif "اختراق" in label:
        head = "اختراق لحظي · الحجم والسيولة يدعمان الحركة"
    else:
        return ""
    extra = " ".join(str(detail or "").split())
    if not extra or extra in head:
        return head
    note = f"{head} — {extra}"
    return note[:220]


def _surge_basis(state: str) -> str:
    liquidity = "سيولة قوية" if state == "strong" else "السيولة غير متوفرة في القراءة"
    return f"انطلاقة مبكرة · {liquidity} · الهدف محاذٍ للحركة"


def classify_intraday_surge(row: dict[str, Any] | None) -> dict[str, Any] | None:
    """Return one alert payload, or None when the print does not qualify."""

    if not isinstance(row, dict):
        return None
    symbol = str(row.get("symbol") or "").strip().upper()
    raw_name = str(row.get("name") or "")
    sector = str(row.get("sector") or "")
    if (
        not symbol
        or not is_tasi_main_symbol(symbol)
        or is_prohibited(symbol)
        or is_debt_instrument(symbol, raw_name, sector)
    ):
        return None
    price = _positive(row.get("last_price") if row.get("last_price") not in (None, "") else row.get("price"))
    if price is None or "صندوق" in raw_name or "صندوق" in sector:
        return None
    change = _onset_extension(row, price)
    if change is None or _failed_breakout(row, price) or _thin_liquidity(row):
        return None
    target = _upside_target(row, price)
    if target is None:
        return None
    multiple = _relative_volume(row)
    state = _liquidity_state(row)
    kind = "momentum"
    name = _listed_name(symbol, raw_name)
    if not name or name == symbol or "صندوق" in name:
        return None
    gain = f"+{change:.2f}%"
    liquidity = "سيولة قوية" if state == "strong" else "السيولة غير متوفرة"
    basis = _surge_basis(state)
    return {
        "kind": "surge",
        "symbol": symbol,
        "name": name,
        "title": SURGE_TITLE,
        "message": f"{name} ({symbol}) — السعر {price:.2f} · {gain} · زخم فوق الافتتاح · الهدف {target:.2f} · {liquidity}",
        "reason": basis,
        "last_price": round(price, 2),
        "alert_price": round(price, 2),
        "change_percent": round(change, 2),
        "target_price": round(target, 2),
        "liquidity_multiple": None if multiple is None else round(multiple, 2),
        "liquidity_state": state,
        "liquidity_kind": kind,
        "shariah_status": classified_status(symbol),
        "shariah_label": shariah_label(symbol),
    }


class SurgeCooldown:
    """One surge alert per symbol for the Riyadh session.

    The first qualifying print is only armed. The alert publishes when the next
    print is still holding that price, so a spike that fades immediately never
    fires. The same id stays afterwards. A later rise does not open a second
    alert, and a clear drop under the fired price keeps that id with a retrace note.
    """

    def __init__(self, seconds: int = COOLDOWN_SECONDS) -> None:
        self.seconds = seconds
        self._slots: dict[str, tuple[datetime, str, bool, float, str, float | None, str]] = {}
        self._armed: dict[str, tuple[datetime, float]] = {}

    def release(self, symbol: str) -> None:
        ticker = str(symbol or "").strip().upper()
        slot = self._slots.get(ticker)
        if slot is None:
            return
        fired, notice_id, _active, price, name, target, state = slot
        self._slots[ticker] = (fired, notice_id, False, price, name, target, state)

    def disarm(self, symbol: str) -> None:
        self._armed.pop(str(symbol or "").strip().upper(), None)

    def consider(self, decision: dict[str, Any], moment: datetime) -> dict[str, Any] | None:
        """Publish only after a second print is still holding the armed price."""

        symbol = str(decision.get("symbol") or "").strip().upper()
        price = _positive(decision.get("last_price"))
        if not symbol or price is None:
            return None
        when = moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)
        session_day = when.astimezone(TASI_TZ).date()
        slot = self._slots.get(symbol)
        if slot is not None and _session_day(slot[0]) == session_day:
            return self.admit(decision, moment)
        armed = self._armed.get(symbol)
        if armed is None or _session_day(armed[0]) != session_day or price < armed[1] * (1 - RETRACE_CUSHION):
            self._armed[symbol] = (when, price)
            return None
        self._armed.pop(symbol, None)
        return self.admit(decision, moment)

    def admit(self, decision: dict[str, Any], moment: datetime) -> dict[str, Any] | None:
        symbol = str(decision.get("symbol") or "").strip().upper()
        if not symbol:
            return None
        when = moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)
        session_day = when.astimezone(TASI_TZ).date()
        price = _positive(decision.get("last_price")) or 0.0
        name = str(decision.get("name") or symbol)
        slot = self._slots.get(symbol)
        if slot is not None:
            fired, notice_id, active, fire_price, fired_name, target, state = slot
            if _session_day(fired) == session_day:
                if active:
                    return {**decision, "id": notice_id, "alert_price": fire_price, "name": fired_name or name}
                return None
        notice_id = f"surge-{symbol}-{int(when.timestamp())}"
        target = _positive(decision.get("target_price"))
        state = str(decision.get("liquidity_state") or "absent")
        self._slots[symbol] = (when, notice_id, True, price, name, target, state)
        return {**decision, "id": notice_id, "alert_price": price}

    def retrace(self, symbol: str, price: float | None, moment: datetime) -> dict[str, Any] | None:
        """Same session id when price is clearly under the price that fired the alert."""

        ticker = str(symbol or "").strip().upper()
        live = _positive(price)
        slot = self._slots.get(ticker)
        if not ticker or live is None or slot is None:
            return None
        when = moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)
        fired, notice_id, _active, fire_price, name, target, state = slot
        if _session_day(fired) != when.astimezone(TASI_TZ).date() or fire_price <= 0:
            return None
        if live >= fire_price * (1 - RETRACE_CUSHION):
            return None
        self._slots[ticker] = (fired, notice_id, False, fire_price, name, target, state)
        return {
            "id": notice_id,
            "kind": "surge",
            "symbol": ticker,
            "name": name,
            "title": SURGE_TITLE,
            "message": f"{RETRACE_NOTE} {fire_price:.2f} — {name} ({ticker}) — السعر {live:.2f}",
            "reason": "تراجع دون سعر الإشارة بعد الانطلاقة اللحظية",
            "last_price": round(live, 2),
            "alert_price": round(fire_price, 2),
            "target_price": None if target is None else round(target, 2),
            "liquidity_state": state or "absent",
            "retrace": True,
            "change_percent": 0.0,
            "liquidity_multiple": None,
            "liquidity_kind": "momentum",
        }


def _session_day(moment: datetime):
    fired_at = moment if moment.tzinfo is not None else moment.replace(tzinfo=TASI_TZ)
    return fired_at.astimezone(TASI_TZ).date()


def _onset_extension(row: dict[str, Any], price: float) -> float | None:
    """Percent gained since the opening or intraday reference, while the move is still young."""

    reference = _break_reference(row, price)
    if reference is None or price <= reference:
        return None
    extension = (price - reference) / reference * 100.0
    if extension < MICRO_PUSH:
        return None
    high = _session_high(row)
    if high is None or high + 1e-9 < price:
        return None
    if (high - reference) / reference * 100.0 >= STRETCHED_RANGE:
        return None
    return extension


def _break_reference(row: dict[str, Any], price: float) -> float | None:
    for key in ("session_open", "open"):
        opened = _positive(row.get(key))
        if opened is not None:
            return opened
    for key in ("session_vwap", "vwap"):
        anchor = _positive(row.get(key))
        if anchor is not None:
            return anchor
    change = _number(row.get("change_percent") if row.get("change_percent") not in (None, "") else row.get("intraday_change_percent"))
    if change is None or change <= -99:
        return None
    return price / (1.0 + change / 100.0)


def _cloud(row: dict[str, Any]) -> str:
    raw = row.get("ichimoku_trend")
    if raw in (None, ""):
        raw = row.get("ichimoku")
    return str(raw or "").strip().lower()


def _session_high(row: dict[str, Any]) -> float | None:
    return _positive(row.get("session_high") if row.get("session_high") not in (None, "") else row.get("high"))


def _session_low(row: dict[str, Any]) -> float | None:
    return _positive(row.get("session_low") if row.get("session_low") not in (None, "") else row.get("low"))


def _relative_volume(row: dict[str, Any]) -> float | None:
    candidates: list[float] = []
    for key in ("relative_volume", "volume_ratio", "minute_volume_ratio", "liquidity_flow"):
        value = _positive(row.get(key))
        if value is not None:
            candidates.append(value)
    volume = _positive(row.get("session_volume") if row.get("session_volume") not in (None, "") else row.get("volume"))
    average = None
    for key in ("average_volume", "avg_volume", "baseline_volume"):
        average = _positive(row.get(key))
        if average is not None:
            break
    if volume is not None and average is not None:
        candidates.append(volume / average)
    if not candidates:
        return None
    return round(max(candidates), 4)


def _failed_breakout(row: dict[str, Any], price: float) -> bool:
    """Fade off the high, a lost open, or a published sell-side tape."""

    reference = _break_reference(row, price)
    high = _session_high(row)
    low = _session_low(row)
    trend = _cloud(row)
    weak_cloud = trend in _DOWN_TRENDS or trend in _CHOP_TRENDS
    if reference is not None and low is not None and low < reference and weak_cloud:
        return True
    if reference is not None and high is not None and high > reference and high + 1e-9 >= price:
        advance = high - reference
        if advance > 0:
            giveback = (high - price) / advance
            if giveback >= WICK_REJECT_SHARE or giveback >= HOLD_GIVEBACK:
                return True
            if weak_cloud and giveback >= WEAK_FOLLOW_GIVEBACK:
                return True
    legs = _published_flow(row)
    if legs is None:
        return False
    inflow, outflow = legs
    total = inflow + outflow
    if total <= 0:
        return False
    return inflow / total < DISTRIBUTION_SHARE


def _thin_liquidity(row: dict[str, Any]) -> bool:
    """A published weak reading blocks the alert. A blank reading does not."""

    return _liquidity_state(row) is None


def _liquidity_state(row: dict[str, Any]) -> str | None:
    volume = _relative_volume(row)
    legs = _published_flow(row)
    flow_share = None
    if legs is not None:
        inflow, outflow = legs
        total = inflow + outflow
        if total > 0:
            flow_share = inflow / total
    if volume is None and flow_share is None:
        return "absent"
    if volume is not None and volume < STRONG_VOLUME:
        return None
    if flow_share is not None and flow_share < STRONG_FLOW_SHARE:
        return None
    return "strong"


def _upside_target(row: dict[str, Any], price: float) -> float | None:
    """Nearest published level above the print, or a measured move off the open."""

    published: list[float] = []
    for key in ("target_price", "resistance", "next_resistance", "liquidity_target"):
        level = _positive(row.get(key))
        if level is not None:
            published.append(level)
    ahead = [level for level in published if level > price]
    if published and not ahead:
        return None
    if ahead:
        return min(ahead)
    reference = _break_reference(row, price)
    high = _session_high(row)
    if reference is None or high is None or high <= reference:
        return None
    projected = high + (high - reference)
    if projected <= price:
        return None
    return projected


def _published_flow(row: dict[str, Any]) -> tuple[float, float] | None:
    """Buy and sell legs when the tape published them. A bare net number stays out."""

    inflow = _number(row.get("inflow"))
    outflow = _number(row.get("outflow"))
    if inflow is None and outflow is None:
        inst_in = _number(row.get("institutional_inflow"))
        inst_out = _number(row.get("institutional_outflow"))
        retail_in = _number(row.get("retail_inflow"))
        retail_out = _number(row.get("retail_outflow"))
        parts = (inst_in, inst_out, retail_in, retail_out)
        if not any(part is not None for part in parts):
            return None
        inflow = max(0.0, inst_in or 0.0) + max(0.0, retail_in or 0.0)
        outflow = max(0.0, inst_out or 0.0) + max(0.0, retail_out or 0.0)
    if inflow is None or outflow is None:
        return None
    return max(0.0, inflow), max(0.0, outflow)


def _listed_name(symbol: str, raw: str) -> str:
    listed = company_name_for(symbol)
    if listed and listed != symbol:
        return listed
    text = str(raw or "").strip()
    if text and text != symbol and not is_debt_instrument(symbol, text):
        return text
    return listed


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or abs(number) == float("inf"):
        return None
    return number


def _positive(value: Any) -> float | None:
    number = _number(value)
    if number is None or number <= 0:
        return None
    return number
