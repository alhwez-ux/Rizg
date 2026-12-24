"""Public Yahoo `.SR` daily bars, used only when the TickerChart close history is missing or stale.

The bridge publishes each session's TickerChart close to the web backend. When those
pushes stop, the close book freezes on the last published day and every scan reads an
old session. This fills the gap with completed daily bars tagged `yahoo`; a TickerChart
bar for the same date always wins. Live session prints are never taken from here.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any

from app.services.last_quotes import YAHOO_SOURCE
from app.services.tasi_clock import latest_completed_session

logger = logging.getLogger(__name__)

YAHOO_HOST = "query1.finance.yahoo.com"
PROBE_SYMBOLS = ("2222", "1120", "7010", "2010", "1180")
CHECK_EVERY_S = 30 * 60.0
RETRY_AFTER_FAILURE_S = 10 * 60.0
SESSIONS = 24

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
    """Start one background refill when the close history is behind the last completed session."""

    if feed is None or not getattr(feed, "enabled", False):
        return False
    now = time.monotonic()
    with _lock:
        if _state["running"] or (_state["checked_at"] and now - _state["checked_at"] < CHECK_EVERY_S):
            return False
        _state["checked_at"] = now
    latest = history_day(feed)
    with _lock:
        _state["history_day"] = latest
        if _state["source"] is None and latest is not None:
            _state["source"] = "tickerchart"
    if not history_stale(feed):
        return False
    with _lock:
        if _state["running"]:
            return False
        _state["running"] = True
    threading.Thread(target=_run, args=(feed,), name="rizg-yahoo-history", daemon=True).start()
    return True


def _run(feed: Any) -> None:
    try:
        applied = refill_history(feed)
        if applied == 0:
            with _lock:
                _state["checked_at"] = time.monotonic() - CHECK_EVERY_S + RETRY_AFTER_FAILURE_S
    except Exception:
        logger.warning("Yahoo history fallback failed", exc_info=True)
        with _lock:
            _state["checked_at"] = time.monotonic() - CHECK_EVERY_S + RETRY_AFTER_FAILURE_S
    finally:
        with _lock:
            _state["running"] = False


def refill_history(feed: Any, *, fetcher: Any = None) -> int:
    """Import completed Yahoo daily bars up to the last final close. Returns bars applied."""

    from app.services.shariah import is_prohibited

    symbols = [symbol for symbol in feed.main_market_symbols() if not is_prohibited(symbol)]
    if not symbols:
        return 0
    completed = latest_completed_session()
    cutoff = completed + timedelta(days=1)
    if fetcher is not None:
        bars, quotes = fetcher(symbols, sessions=SESSIONS, today=cutoff)
    else:
        bars, quotes = _download(symbols, cutoff)
    tagged = [{**row, "source": YAHOO_SOURCE} for row in bars or [] if str(row.get("date") or "") <= completed.isoformat()]
    if not tagged:
        return 0
    applied = feed.import_close_history(tagged)
    closes = _completed_closes(feed, quotes or [], completed)
    if closes:
        feed._quotes.apply_closes(closes)
    latest = history_day(feed)
    with _lock:
        _state["fetched_at"] = datetime.now(timezone.utc).isoformat()
        _state["history_day"] = latest
        _state["source"] = YAHOO_SOURCE
    logger.info("Yahoo history fallback: %s bars, %s closes, history now %s", applied, len(closes), latest)
    return applied


def _download(symbols: list[str], cutoff: date) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    from app.core.local_only import external_permit
    from app.services.session_history import _http_client, fetch_main_market_closes

    # The permit is per-thread, so the download runs on this thread with one client.
    with external_permit(YAHOO_HOST), _http_client(8.0) as http:
        return fetch_main_market_closes(symbols, sessions=SESSIONS, today=cutoff, client=http)


def _completed_closes(feed: Any, quotes: list[dict[str, Any]], completed: date) -> list[dict[str, Any]]:
    """Final closes newer than the stored quote. An in-progress session bar is never applied."""

    book = getattr(feed, "_quotes", None)
    rows: list[dict[str, Any]] = []
    for quote in quotes:
        day = quote.get("session_date")
        stamp = day.isoformat() if isinstance(day, date) else str(day or "")[:10]
        if len(stamp) < 10 or stamp > completed.isoformat():
            continue
        stored = book.get(str(quote.get("symbol") or "")) if book is not None else None
        stored_day = str((stored or {}).get("session_date") or "")[:10]
        if stored_day and stored_day >= stamp:
            continue
        rows.append({**quote, "price_source": "Yahoo"})
    return rows
