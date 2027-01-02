"""Post-close daily candle completion for the TickChart close book.

TickerChart session bars stay the record for any day they already cover.
When a stored candle lags the approved close session, missing OHLCV days
are imported and closed-mode quotes are aligned to that candle.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import date, datetime
from typing import Any

from app.services.tasi_clock import latest_completed_session, now_riyadh, session_phase

logger = logging.getLogger(__name__)

PROBE_SYMBOLS = ("2222", "1120", "7010", "2010", "1180")
_RETRY_SECONDS = 90.0

_lock = threading.Lock()
_state: dict[str, Any] = {
    "running": False,
    "checked_at": 0.0,
    "fetched_at": None,
    "history_day": None,
    "source": None,
}


def _bar_day(bar: Any) -> str:
    if not isinstance(bar, dict):
        return ""
    return str(bar.get("date") or bar.get("session_date") or "")[:10]


def _complete_bar(bar: dict[str, Any]) -> bool:
    try:
        open_ = float(bar.get("open"))
        high = float(bar.get("high"))
        low = float(bar.get("low"))
        close = float(bar.get("close"))
    except (TypeError, ValueError):
        return False
    return min(open_, high, low, close) > 0 and high >= low


def _daily_bars(feed: Any, symbol: str) -> list[dict[str, Any]]:
    reader = getattr(feed, "daily_closes", None)
    if callable(reader):
        try:
            rows = reader(symbol) or []
        except Exception:
            rows = []
        if isinstance(rows, list) and rows:
            return [row for row in rows if isinstance(row, dict)]
    quotes = getattr(feed, "_quotes", None)
    history = getattr(quotes, "close_history", None)
    if not callable(history):
        return []
    rows = history(symbol) or []
    return [row for row in rows if isinstance(row, dict)]


def _universe(feed: Any) -> list[str]:
    """Listed names plus any main-market quote already on the close book."""

    ordered: list[str] = []
    seen: set[str] = set()

    def add(items: Any) -> None:
        for item in items or []:
            ticker = str(item.get("symbol") if isinstance(item, dict) else item or "").strip().upper()
            if not ticker or ticker in seen:
                continue
            seen.add(ticker)
            ordered.append(ticker)

    lister = getattr(feed, "main_market_symbols", None)
    if callable(lister):
        add(lister())
    universe = getattr(feed, "_universe_symbols", None)
    if callable(universe):
        add(universe())
    quotes = getattr(feed, "_quotes", None)
    snapshot = getattr(quotes, "snapshot", None)
    if callable(snapshot):
        add(snapshot())
    return ordered or list(PROBE_SYMBOLS)


def history_day(feed: Any) -> str | None:
    """Oldest last candle among the liquid probe names, so a lag stays visible."""

    days: list[str] = []
    for symbol in PROBE_SYMBOLS:
        bars = _daily_bars(feed, symbol)
        if bars:
            day = _bar_day(bars[-1])
            if len(day) == 10:
                days.append(day)
    return min(days) if days else None


def lagging_symbols(feed: Any, moment: datetime | None = None) -> list[str]:
    stamp = latest_completed_session(moment).isoformat()
    lagging: list[str] = []
    for symbol in _universe(feed):
        bars = _daily_bars(feed, symbol)
        if not bars or _bar_day(bars[-1]) < stamp:
            lagging.append(symbol)
    return lagging


def history_stale(feed: Any, moment: datetime | None = None) -> bool:
    return bool(lagging_symbols(feed, moment))


def fallback_status() -> dict[str, Any]:
    with _lock:
        return {
            "history_source": _state["source"],
            "history_day": _state["history_day"],
            "history_fallback_at": _state["fetched_at"],
        }


def _closed_like() -> bool:
    return session_phase(now_riyadh()) in {"weekend", "closed", "preopen"}


def _held_days(feed: Any, symbol: str) -> set[str]:
    held: set[str] = set()
    for bar in _daily_bars(feed, symbol):
        day = _bar_day(bar)
        if len(day) == 10:
            held.add(day)
    return held


def missing_completed_bars(feed: Any, bars: list[dict[str, Any]], completed: date) -> list[dict[str, Any]]:
    """Keep fetched complete bars the candle store does not already hold, through the approved close."""

    stamp = completed.isoformat()
    kept: list[dict[str, Any]] = []
    cache: dict[str, set[str]] = {}
    for bar in bars:
        if not isinstance(bar, dict) or not _complete_bar(bar):
            continue
        symbol = str(bar.get("symbol") or "").strip().upper()
        day = _bar_day(bar)
        if not symbol or len(day) != 10 or day > stamp:
            continue
        held = cache.get(symbol)
        if held is None:
            held = _held_days(feed, symbol)
            cache[symbol] = held
        if day in held:
            continue
        kept.append(bar)
        held.add(day)
    return kept


def align_closed_quotes(feed: Any) -> int:
    """In close/weekend, stamp last price from the completed session candle."""

    if not _closed_like():
        return 0
    quotes = getattr(feed, "_quotes", None)
    apply = getattr(quotes, "apply_closes", None)
    if not callable(apply):
        return 0
    completed = latest_completed_session().isoformat()
    rows: list[dict[str, Any]] = []
    for symbol in _universe(feed):
        bars = _daily_bars(feed, symbol)
        if not bars:
            continue
        last = bars[-1]
        if _bar_day(last) != completed:
            continue
        close = last.get("close")
        try:
            price = float(close)
        except (TypeError, ValueError):
            continue
        if price <= 0:
            continue
        row: dict[str, Any] = {
            "symbol": symbol,
            "last_price": price,
            "session_date": completed,
            "close_source": "session",
        }
        for key in ("open", "high", "low", "volume"):
            if last.get(key) is not None:
                row[key] = last.get(key)
        rows.append(row)
    return int(apply(rows) or 0) if rows else 0


def _import_bars(feed: Any, bars: list[dict[str, Any]]) -> int:
    importer = getattr(feed, "import_close_history", None)
    quotes = getattr(feed, "_quotes", None)
    merge = getattr(quotes, "merge_history", None)
    keep_today = latest_completed_session() < now_riyadh().date()
    if callable(merge):
        return int(merge(bars, keep_today=keep_today) or 0)
    if callable(importer):
        return int(importer(bars) or 0)
    return 0


def refill_history(feed: Any, *, fetcher: Any = None) -> int:
    """Import missing completed-session candles, then align closed quotes to that close."""

    if feed is None:
        return 0
    completed = latest_completed_session()
    imported = 0
    lagging = lagging_symbols(feed)
    if lagging:
        load = fetcher
        if load is None:
            from app.services.session_history import fetch_completed_session_bars

            load = fetch_completed_session_bars
        try:
            fetched = load(lagging, completed=completed)
        except TypeError:
            fetched = load(lagging)
        except Exception:
            logger.warning("completed-session candle refill failed", exc_info=True)
            fetched = []
        bars = missing_completed_bars(feed, list(fetched or []), completed)
        imported = _import_bars(feed, bars) if bars else 0
        with _lock:
            _state["history_day"] = history_day(feed)
            _state["source"] = "yahoo" if imported else _state.get("source")
            _state["fetched_at"] = now_riyadh().isoformat(timespec="seconds")
            _state["checked_at"] = time.time()
        logger.info(
            "completed-session candles: imported %s bars, history_day=%s, session=%s, lagging=%s",
            imported,
            _state["history_day"],
            completed.isoformat(),
            len(lagging_symbols(feed)),
        )
    align_closed_quotes(feed)
    return imported


def schedule_history_fallback(feed: Any) -> bool:
    """Refill missing close candles beside the request. Sahmk polling stays off."""

    if feed is None:
        return False
    stale = history_stale(feed)
    if not stale and not _closed_like():
        return False
    now = time.time()
    with _lock:
        if _state["running"]:
            return True
        if stale and _state["checked_at"] and now - float(_state["checked_at"]) < _RETRY_SECONDS:
            return True
        _state["running"] = True

    def run() -> None:
        try:
            refill_history(feed)
        except Exception:
            logger.warning("history fallback thread failed", exc_info=True)
        finally:
            with _lock:
                _state["running"] = False

    threading.Thread(target=run, name="rizg-history-fallback", daemon=True).start()
    return True
