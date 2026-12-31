"""Price, liquidity, and fallback-exit checks for live-session alerts.

Entry notices still need a verified quote. When depth, MFI, or block fields are
missing, a sharp reversal is reported as a restricted, low-confidence exit.
Those notices stay silent on a last-close, stale, or cached-closed quote.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

ALERT_MAX_QUOTE_AGE_S = 180.0
ENTRY_MIN_VOLUME_RATIO = 1.5
EXIT_MIN_VOLUME_RATIO = 1.5
SWING_REVERSAL_PCT = 5.5

WARN_TITLE = "تحذير خروج سيولة"
CRITICAL_TITLE = "خروج سيولة طارئ · بيانات عمق ناقصة"
RESTRICTED_TITLE = "خروج سيولة مقيّد · ثقة منخفضة · بيانات عمق ناقصة"

# Early / critical drawdown from the session high, percent.
TIER_DRAWDOWN = {
    "large": (3.0, 5.0),
    "mid": (4.5, 7.0),
    "high_vol": (5.5, 8.5),
}

LARGE_CAP = frozenset(
    {
        "1010",
        "1020",
        "1030",
        "1050",
        "1060",
        "1080",
        "1120",
        "1140",
        "1150",
        "1180",
        "1211",
        "2010",
        "2020",
        "2082",
        "2222",
        "2280",
        "2290",
        "2330",
        "2350",
        "2380",
        "4030",
        "4200",
        "5110",
        "7010",
        "7020",
        "8010",
        "8210",
    }
)

STALE_SNAPSHOT = "STALE_SNAPSHOT"
PRICE_MISSING = "PRICE_MISSING"
PREV_CLOSE_MISSING = "PREV_CLOSE_MISSING"
FEED_STALE = "FEED_STALE"
FLOW_MISSING = "FLOW_MISSING"
NEGATIVE_FLOW = "NEGATIVE_FLOW"
THIN_LIQUIDITY = "THIN_LIQUIDITY"


@dataclass(frozen=True)
class QuoteFacts:
    """Quote snapshot the weekly-gift and alert gates score against."""

    price_source: str
    price: float | None
    prev_close: float | None
    age_sec: float | None
    is_stale_snapshot: bool
    net_flow: float | None
    volume_ratio: float | None


def is_top_entry(notice: dict[str, Any]) -> bool:
    """Surge onsets, live entry signals, and entry recommendations. Retrace notes and traps are not entries."""

    kind = str(notice.get("kind") or "")
    ident = str(notice.get("id") or "")
    if kind == "surge":
        return notice.get("retrace") is not True
    return kind == "opportunity" and (ident.startswith("entry-") or ident.startswith("reco-"))


def block_reason(notice: dict[str, Any], facts: QuoteFacts, *, trading: bool) -> str | None:
    """Why this notice may not fire on this quote, or None when it may."""

    if facts.is_stale_snapshot:
        return STALE_SNAPSHOT
    if not trading:
        return None
    if facts.price is None or facts.price <= 0:
        return PRICE_MISSING
    if facts.prev_close is None or facts.prev_close <= 0:
        return PREV_CLOSE_MISSING
    if facts.age_sec is None or facts.age_sec > ALERT_MAX_QUOTE_AGE_S:
        return FEED_STALE
    if is_top_entry(notice):
        flow = _number(notice.get("net_flow"))
        if flow is None:
            flow = facts.net_flow
        if flow is None:
            return FLOW_MISSING
        if flow <= 0:
            return NEGATIVE_FLOW
        ratio = _number(notice.get("liquidity_multiple"))
        if ratio is None:
            ratio = _number(notice.get("volume_ratio"))
        if ratio is None:
            ratio = facts.volume_ratio
        if ratio is None or ratio < ENTRY_MIN_VOLUME_RATIO:
            return THIN_LIQUIDITY
    return None


def _number(value: Any) -> float | None:
    if value is None or value == "" or value == "—":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and abs(number) != float("inf") else None


def _blank(value: Any) -> bool:
    if value is None or value == "" or value == "—":
        return True
    if isinstance(value, str) and not value.strip():
        return True
    return False


def depth_fields_missing(row: dict[str, Any] | None) -> bool:
    """True when the tape has no usable depth, MFI, or block reading."""

    data = row or {}
    depth_keys = (
        "mfi",
        "institutional_mfi",
        "retail_mfi",
        "bid",
        "ask",
        "block_trades",
        "block_side",
        "book_pressure",
    )
    present = 0
    missing = 0
    for key in depth_keys:
        if key not in data:
            missing += 1
            continue
        if _blank(data.get(key)):
            missing += 1
        else:
            present += 1
    return present == 0 or missing >= 4


def liquidity_tier(symbol: str, price: float | None, high: float | None, low: float | None) -> str:
    ticker = str(symbol or "").strip().upper()
    if ticker in LARGE_CAP:
        return "large"
    span = None
    if high is not None and low is not None and high > 0 and high >= low:
        span = (high - low) / high * 100.0
    if (price is not None and price < 10.0) or (span is not None and span >= SWING_REVERSAL_PCT):
        return "high_vol"
    return "mid"


def session_drawdown_pct(price: float | None, high: float | None) -> float | None:
    if price is None or high is None or high <= 0 or price <= 0:
        return None
    if price > high:
        return 0.0
    return (high - price) / high * 100.0


def quote_held_for_fallback(facts: dict[str, Any] | None = None, row: dict[str, Any] | None = None) -> bool:
    """True when a missing-depth exit must stay silent on this quote."""

    snapshot = facts or {}
    data = row or {}
    mode = str(snapshot.get("quote_mode") or data.get("quote_mode") or "").strip().lower()
    source = str(snapshot.get("source_state") or data.get("source_state") or "").strip().lower()
    if snapshot.get("is_stale_snapshot") is True or data.get("is_stale_snapshot") is True:
        return True
    if snapshot.get("quotes_fresh") is False or data.get("quotes_fresh") is False:
        return True
    if mode in {"last_close", "waiting"}:
        return True
    if source in {"cached_closed", "awaiting_first_ingest"}:
        return True
    if data.get("live") is False and mode != "live":
        return True
    return False


def fallback_liquidity_exit(row: dict[str, Any] | None) -> dict[str, Any] | None:
    """Restricted or warning exit when depth is missing and price reverses hard.

    Missing depth on a normal TickerChart tape is low-confidence, so the notice
    never uses the emergency title. Returns None when the fallback should stay quiet.
    """

    data = row or {}
    if not depth_fields_missing(data):
        return None
    price = _number(data.get("last_price") or data.get("price"))
    high = _number(data.get("session_high") or data.get("high") or data.get("book_high"))
    low = _number(data.get("session_low") or data.get("low") or data.get("book_low"))
    opened = _number(data.get("session_open") or data.get("open") or data.get("book_open"))
    if price is None or price <= 0 or high is None or high <= 0:
        return None
    symbol = str(data.get("symbol") or "").strip().upper()
    tier = liquidity_tier(symbol, price, high, low)
    warn_pct, critical_pct = TIER_DRAWDOWN[tier]
    drawdown = session_drawdown_pct(price, high) or 0.0
    swing = drawdown
    reversed_from_high = high > (opened or 0) or high > price
    stop = _number(data.get("stop_loss") or data.get("suggested_exit"))
    rvol = _number(data.get("volume_ratio") or data.get("liquidity_flow") or data.get("rvol"))
    stop_break = stop is not None and price <= stop and rvol is not None and rvol >= EXIT_MIN_VOLUME_RATIO
    critical = drawdown >= critical_pct or stop_break
    warning = drawdown >= warn_pct or (reversed_from_high and swing >= SWING_REVERSAL_PCT)
    if not critical and not warning:
        return None
    title = RESTRICTED_TITLE if critical else WARN_TITLE
    reason = (
        f"تراجع {drawdown:.2f}٪ من قمة الجلسة {high:.2f}"
        if not stop_break
        else f"كسر وقف {stop:.2f} مع تضاعف حجم {rvol:.2f}×"
    )
    return {
        "id": f"{'exit-restricted' if critical else 'exit-warn'}-{symbol}",
        "kind": "trap",
        "symbol": symbol,
        "name": data.get("name") or symbol,
        "title": title,
        "message": f"{reason} · السعر {price:.2f}",
        "last_price": price,
        "alert_price": price,
        "reason": reason,
        "fallback_exit": True,
        "critical_exit": False,
        "restricted_exit": critical,
        "low_confidence": True,
        "drawdown_pct": round(drawdown, 2),
        "depth_missing": True,
        "liquidity_state": "absent",
        "quote_mode": data.get("quote_mode"),
    }


def fallback_exit_allowed(notice: dict[str, Any] | None, facts: dict[str, Any] | None = None) -> bool:
    """Allow a missing-depth fallback only on a fresh live quote."""

    row = notice or {}
    if row.get("fallback_exit") is not True:
        return False
    snapshot = facts or {}
    if quote_held_for_fallback(snapshot, row):
        return False
    price = _number(snapshot.get("price") if facts else None) or _number(row.get("last_price") or row.get("alert_price"))
    prev_close = _number(snapshot.get("prev_close") if facts else None)
    if price is None or price <= 0:
        return False
    if prev_close is not None and prev_close <= 0:
        return False
    age = _number(snapshot.get("age_sec") if facts else None)
    if age is not None and age > ALERT_MAX_QUOTE_AGE_S:
        return False
    return True


def suppress_reason_for_exit(notice: dict[str, Any] | None, facts: dict[str, Any] | None = None) -> str | None:
    """Hold a fallback exit for a stale, last-close, or otherwise unusable quote."""

    row = notice or {}
    if row.get("fallback_exit") is not True:
        return None
    if fallback_exit_allowed(row, facts):
        return None
    snapshot = facts or {}
    if snapshot.get("is_stale_snapshot") is True or row.get("is_stale_snapshot") is True:
        return STALE_SNAPSHOT
    if quote_held_for_fallback(snapshot, row):
        return FEED_STALE
    price = _number(snapshot.get("price") or row.get("last_price"))
    if price is None or price <= 0:
        return PRICE_MISSING
    prev_close = _number(snapshot.get("prev_close"))
    if prev_close is not None and prev_close <= 0:
        return PREV_CLOSE_MISSING
    age = _number(snapshot.get("age_sec"))
    if age is None or age > ALERT_MAX_QUOTE_AGE_S:
        return FEED_STALE
    return FEED_STALE


def gated_fallback_exit(row: dict[str, Any] | None, facts: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Build a missing-depth exit and drop it when the quote is last-close or stale."""

    notice = fallback_liquidity_exit(row)
    if notice is None:
        return None
    if suppress_reason_for_exit(notice, facts) is not None:
        return None
    return notice
