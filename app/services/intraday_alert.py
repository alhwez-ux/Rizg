"""Immediate intraday alert at the onset of a breakout, not after the move has stretched.

The print must be a fresh break above the opening price, or above VWAP when the
open is missing. Only the extension off that reference is capped, so a gap in the
day-change figure cannot veto the first push through the open. A session whose
high has already traveled a multi-percent range is not an onset. The opening
margin and the liquidity gate sit at the start of the move, and a buy-side flow
reading still qualifies when the block tape is empty. A held push of about 1%
or more off the open is not vetoed by a quiet or missing volume multiple.
A spike that has already been given back, or a tape that is clearly distributing,
is not an onset.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import classified_status, company_name_for, is_debt_instrument, is_prohibited, shariah_label
from app.services.tasi_clock import TASI_TZ

ONSET_MIN = 0.10
ONSET_MAX = 1.75
STRETCHED_RANGE = 2.5
MIN_RVOL = 1.05
FLOW_SHARE_MIN = 0.54
# A held push of this size off the open is the onset. Quiet or missing volume must not veto it.
MOMENTUM_OPEN_PCT = 1.00
# Share of the open-to-high spike that, once given back, is an upper-wick rejection.
WICK_REJECT_SHARE = 0.50
# Buy share below this, when both flow legs are published, is distribution rather than a breakout.
DISTRIBUTION_SHARE = 0.46
COOLDOWN_SECONDS = 15 * 60

SURGE_TITLE = "انطلاقة لحظية"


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
    if change is None or _failed_breakout(row, price):
        return None
    multiple, kind = _elevated_liquidity(row)
    if kind is None and change + 1e-9 < MOMENTUM_OPEN_PCT:
        return None
    if kind is None:
        kind = "momentum"
    name = _listed_name(symbol, raw_name)
    if not name or name == symbol or "صندوق" in name:
        return None
    gain = f"+{change:.2f}%"
    if kind == "rvol" and multiple is not None:
        liquidity = f"سيولة {multiple:.2f}×"
    elif kind == "flow":
        liquidity = "تدفق شرائي مرتفع"
    else:
        liquidity = "زخم فوق الافتتاح"
    return {
        "kind": "surge",
        "symbol": symbol,
        "name": name,
        "title": SURGE_TITLE,
        "message": f"{name} ({symbol}) — السعر {price:.2f} · {gain} · {liquidity}",
        "last_price": round(price, 2),
        "change_percent": round(change, 2),
        "liquidity_multiple": None if multiple is None else round(multiple, 2),
        "liquidity_kind": kind,
        "shariah_status": classified_status(symbol),
        "shariah_label": shariah_label(symbol),
    }


class SurgeCooldown:
    """One surge alert per symbol for the Riyadh session.

    The same id stays while the move still qualifies. After a pullback, a later
    rise does not open a second alert or a new id until the next session day.
    """

    def __init__(self, seconds: int = COOLDOWN_SECONDS) -> None:
        self.seconds = seconds
        self._slots: dict[str, tuple[datetime, str, bool]] = {}

    def release(self, symbol: str) -> None:
        ticker = str(symbol or "").strip().upper()
        slot = self._slots.get(ticker)
        if slot is None:
            return
        fired, notice_id, _active = slot
        self._slots[ticker] = (fired, notice_id, False)

    def admit(self, decision: dict[str, Any], moment: datetime) -> dict[str, Any] | None:
        symbol = str(decision.get("symbol") or "").strip().upper()
        if not symbol:
            return None
        when = moment if moment.tzinfo is not None else moment.replace(tzinfo=timezone.utc)
        session_day = when.astimezone(TASI_TZ).date()
        slot = self._slots.get(symbol)
        if slot is not None:
            fired, notice_id, active = slot
            fired_at = fired if fired.tzinfo is not None else fired.replace(tzinfo=TASI_TZ)
            if fired_at.astimezone(TASI_TZ).date() == session_day:
                if active:
                    return {**decision, "id": notice_id}
                return None
        notice_id = f"surge-{symbol}-{int(when.timestamp())}"
        self._slots[symbol] = (when, notice_id, True)
        return {**decision, "id": notice_id}


def _onset_extension(row: dict[str, Any], price: float) -> float | None:
    """Percent gained since the opening or intraday reference, while the move is still young."""

    reference = _break_reference(row, price)
    if reference is None or price <= reference:
        return None
    extension = (price - reference) / reference * 100.0
    if extension < ONSET_MIN or extension >= ONSET_MAX:
        return None
    high = _positive(row.get("session_high") if row.get("session_high") not in (None, "") else row.get("high"))
    if high is not None and (high - reference) / reference * 100.0 >= STRETCHED_RANGE:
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


def _elevated_liquidity(row: dict[str, Any]) -> tuple[float | None, str | None]:
    """1.05x relative volume, or a buy-side flow surge when the block tape is not required."""

    multiple = _relative_volume(row)
    if multiple is not None and multiple >= MIN_RVOL:
        return multiple, "rvol"
    if _positive_flow_surge(row):
        return multiple, "flow"
    return multiple, None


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
    """Upper-wick rejection or a published sell-side tape. A held print is kept."""

    reference = _break_reference(row, price)
    high = _positive(row.get("session_high") if row.get("session_high") not in (None, "") else row.get("high"))
    if reference is not None and high is not None and high > reference and high >= price:
        advance = high - reference
        if advance > 0 and (high - price) / advance >= WICK_REJECT_SHARE:
            return True
    legs = _published_flow(row)
    if legs is None:
        return False
    inflow, outflow = legs
    total = inflow + outflow
    if total <= 0:
        return False
    return inflow / total < DISTRIBUTION_SHARE


def _positive_flow_surge(row: dict[str, Any]) -> bool:
    """Buy-side surge from published flow legs. A bare net number is not a surge."""

    legs = _published_flow(row)
    if legs is None:
        return False
    inflow, outflow = legs
    total = inflow + outflow
    if total <= 0 or inflow - outflow <= 0:
        return False
    return (inflow / total) + 1e-9 >= FLOW_SHARE_MIN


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
