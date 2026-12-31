"""Close-history day reader for the TickChart status payload.

Yahoo daily refill is disabled. `history_day` only reads bars already stored
from the TickerChart close book.
"""

from __future__ import annotations

import threading
from datetime import datetime
from typing import Any

from app.services.tasi_clock import latest_completed_session

PROBE_SYMBOLS = ("2222", "1120", "7010", "2010", "1180")

_lock = threading.Lock()
_state: dict[str, Any] = {
    "running": False,
    "checked_at": 0.0,
    "fetched_at": None,
    "history_day": None,
    "source": None,
}


def history_day(feed: Any) -> str | None:
    """Newest dated close bar held for the liquid probe names."""

    quotes = getattr(feed, "_quotes", None)
    reader = getattr(quotes, "close_history", None)
    if not callable(reader):
        return None
    days: list[str] = []
    for symbol in PROBE_SYMBOLS:
        bars = reader(symbol) or []
        if bars:
            days.append(str(bars[-1].get("date") or "")[:10])
    days = [day for day in days if len(day) == 10]
    return max(days) if days else None


def history_stale(feed: Any, moment: datetime | None = None) -> bool:
    latest = history_day(feed)
    return latest is None or latest < latest_completed_session(moment).isoformat()


def fallback_status() -> dict[str, Any]:
    with _lock:
        return {
            "history_source": _state["source"],
            "history_day": _state["history_day"],
            "history_fallback_at": _state["fetched_at"],
        }


def schedule_history_fallback(feed: Any) -> bool:
    """Yahoo history refill stays off."""

    del feed
    return False


def refill_history(feed: Any, *, fetcher: Any = None) -> int:
    """Yahoo completed-close import stays off."""

    del feed, fetcher
    return 0
