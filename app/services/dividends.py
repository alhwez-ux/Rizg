"""TASI cash-dividend calendar from the structured snapshot book."""

from __future__ import annotations

import json
from datetime import date, datetime
from pathlib import Path
from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import classified_status, company_name_for, is_debt_instrument, is_prohibited, sector_for, shariah_label
from app.services.tasi_clock import TASI_TZ, now_riyadh

_DATA_PATH = Path("data/dividends/snapshot.json")
_LEGACY_PATH = Path("data/tasi_dividends.json")
_BUNDLED_PATH = Path(__file__).resolve().parents[1] / "data" / "dividends" / "snapshot.json"
_UPDATED_AT = ""


def eligibility_has_passed(eligibility: date, today: date) -> bool:
    """True once the Riyadh calendar day is strictly after تاريخ الأحقية."""

    return today > eligibility


def dividend_book_updated_at() -> str:
    load_dividend_book()
    return _UPDATED_AT


def active_dividends(*, today: date | None = None, pure_only: bool = False) -> list[dict[str, Any]]:
    """Return TASI names whose eligibility date is still today or later."""

    cutoff = today or now_riyadh().date()
    return _rows_from_book(load_dividend_book(as_of=cutoff), cutoff, pure_only=pure_only, include_expired=False)


def calendar_dividends(*, today: date | None = None, pure_only: bool = False) -> list[dict[str, Any]]:
    """Return snapshot rows, upcoming first, with expired eligibility kept for the archive."""

    cutoff = today or now_riyadh().date()
    return _rows_from_book(load_dividend_book(as_of=cutoff), cutoff, pure_only=pure_only, include_expired=True)


def load_dividend_book(*, as_of: date | None = None) -> list[dict[str, Any]]:
    del as_of
    global _UPDATED_AT
    loaded, updated_at = _read_snapshot(_DATA_PATH)
    if not loaded:
        loaded, updated_at = _read_snapshot(_BUNDLED_PATH)
    if not loaded:
        loaded, updated_at = _read_snapshot(_LEGACY_PATH)
    _UPDATED_AT = updated_at
    return loaded


def _rows_from_book(
    book: list[dict[str, Any]],
    cutoff: date,
    *,
    pure_only: bool,
    include_expired: bool,
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for item in book:
        ticker = str(item.get("symbol") or "").strip().upper()
        eligibility = _as_date(item.get("eligibility_date") or item.get("eligibilityDate"))
        if not ticker or not is_tasi_main_symbol(ticker) or eligibility is None:
            continue
        expired = eligibility_has_passed(eligibility, cutoff)
        if expired and not include_expired:
            continue
        if is_prohibited(ticker) or is_debt_instrument(ticker, str(item.get("name") or "")):
            continue
        status = classified_status(ticker)
        if pure_only and status != "PURE":
            continue
        payment = _as_date(item.get("payment_date") or item.get("distribution_date"))
        cash = _cash(item.get("cash_dividend") or item.get("amount_per_share") or item.get("dividend_per_share"))
        if cash is None or cash <= 0:
            continue
        rows.append(
            {
                "symbol": ticker,
                "name": str(item.get("name") or company_name_for(ticker) or ticker),
                "sector": str(item.get("sector") or sector_for(ticker) or "أخرى"),
                "cash_dividend": round(cash, 4),
                "eligibility_date": eligibility.isoformat(),
                "payment_date": (payment or eligibility).isoformat(),
                "shariah_status": status,
                "shariah_label": shariah_label(ticker) or item.get("shariah_label") or "",
                "days_to_eligibility": (eligibility - cutoff).days,
                "expired": expired,
            }
        )
    upcoming = [row for row in rows if not row["expired"]]
    expired = [row for row in rows if row["expired"]]
    upcoming.sort(key=lambda row: (str(row["eligibility_date"]), str(row["symbol"])))
    expired.sort(key=lambda row: (str(row["eligibility_date"]), str(row["symbol"])), reverse=True)
    return upcoming + expired


def _read_snapshot(path: Path) -> tuple[list[dict[str, Any]], str]:
    if not path.exists():
        return [], ""
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return [], ""
    updated_at = ""
    rows: Any = payload
    if isinstance(payload, dict):
        updated_at = str(payload.get("updated_at") or "")
        rows = payload.get("dividends", payload.get("data", []))
    if not isinstance(rows, list):
        return [], updated_at
    return [row for row in rows if isinstance(row, dict)], updated_at


def _as_date(value: Any) -> date | None:
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            return value.astimezone(TASI_TZ).date()
        return value.date()
    if isinstance(value, date):
        return value
    text = str(value or "").strip()[:10]
    if len(text) < 10:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _cash(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number else None
