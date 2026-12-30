"""TickerChart session closes as the daily bar of record, published to the web backend after 15:30.

The local bridge is the only place TickerChart prints arrive. After the close its final
open/high/low/close/volume per stock is stored as that session's bar and copied to the
web backend's close history, so the web scans read TickerChart rather than a public feed.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
from datetime import date, datetime, time, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from app.services.tasi_clock import TASI_TZ, is_tasi_session_date, now_riyadh

logger = logging.getLogger(__name__)

SOURCE = "tickerchart"
DEFAULT_PUBLISH_URL = "https://rizg-backend.onrender.com/api/v1/tickchart/history"
DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "tickchart_daily.json"
CAPTURE_AFTER = time(15, 31)
MIN_SESSION_STOCKS = 50
HISTORY_KEEP = 90
# Ichimoku needs 78 complete daily bars; publish the full kept window, not a 30-session slice.
CONTEXT_SESSIONS = HISTORY_KEEP - 1
PROBE_SYMBOL = "2222"
CHECK_INTERVAL_S = 60.0
REMOTE_CHECK_S = 600.0
RETRY_AFTER_FAILURE_S = 300.0


def publish_url() -> str:
    """Web backend history import. An empty RIZG_HISTORY_PUSH_URL turns publishing off."""

    raw = os.environ.get("RIZG_HISTORY_PUSH_URL")
    return DEFAULT_PUBLISH_URL if raw is None else raw.strip()


class TickChartDailyStore:
    """Per-symbol TickerChart session bars on disk, newest last."""

    def __init__(self, path: Path | None = None) -> None:
        self._path = path or DEFAULT_PATH
        self._guard = threading.RLock()
        self._bars: dict[str, list[dict[str, Any]]] = {}
        self._load()

    def _load(self) -> None:
        try:
            body = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        bars = body.get("bars") if isinstance(body, dict) else None
        if not isinstance(bars, dict):
            return
        for symbol, rows in bars.items():
            if isinstance(rows, list):
                self._bars[str(symbol).upper()] = [dict(row) for row in rows if isinstance(row, dict) and row.get("date")]

    def _save(self) -> None:
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            tmp = self._path.with_suffix(self._path.suffix + ".tmp")
            tmp.write_text(json.dumps({"bars": self._bars}, ensure_ascii=False), encoding="utf-8")
            os.replace(tmp, self._path)
        except OSError:
            logger.warning("TickerChart daily bars could not be saved", exc_info=True)

    def record_session(self, day: date, rows: list[dict[str, Any]]) -> int:
        stamp = day.isoformat()
        applied = 0
        with self._guard:
            for row in rows:
                symbol = str(row.get("symbol") or "").upper()
                if not symbol:
                    continue
                series = [bar for bar in self._bars.get(symbol) or [] if bar.get("date") != stamp]
                series.append({**row, "date": stamp})
                series.sort(key=lambda bar: str(bar.get("date")))
                self._bars[symbol] = series[-HISTORY_KEEP:]
                applied += 1
            if applied:
                self._save()
        return applied

    def has_session(self, day: date) -> bool:
        stamp = day.isoformat()
        with self._guard:
            return sum(1 for rows in self._bars.values() if rows and rows[-1].get("date") == stamp) >= MIN_SESSION_STOCKS

    def latest_day(self) -> str | None:
        with self._guard:
            days = [rows[-1]["date"] for rows in self._bars.values() if rows]
        return max(days) if days else None

    def bars(self, symbol: str) -> list[dict[str, Any]]:
        with self._guard:
            return [dict(bar) for bar in self._bars.get(symbol.upper()) or []]

    def symbols(self) -> list[str]:
        with self._guard:
            return sorted(self._bars)


def session_bars_from_bridge(snapshot: dict[str, Any] | None, day: date) -> list[dict[str, Any]]:
    """Final TickerChart prints of `day` as daily bars. Empty unless the snapshot is from that session."""

    from app.models.screener import is_tasi_main_symbol
    from app.services.shariah import is_prohibited

    if not snapshot or snapshot.get("restored"):
        return []
    stamp = str(snapshot.get("dataAt") or snapshot.get("receivedAt") or "")
    try:
        received = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    except ValueError:
        return []
    if received.tzinfo is None:
        received = received.replace(tzinfo=timezone.utc)
    if received.astimezone(TASI_TZ).date() != day:
        return []
    rows: list[dict[str, Any]] = []
    for stock in snapshot.get("stocks") or []:
        if not isinstance(stock, dict):
            continue
        symbol = str(stock.get("symbol") or "").upper()
        close = _positive(stock.get("price"))
        if close is None or not is_tasi_main_symbol(symbol) or is_prohibited(symbol):
            continue
        bar: dict[str, Any] = {"symbol": symbol, "close": close, "source": SOURCE}
        for key in ("open", "high", "low", "volume"):
            value = _positive(stock.get(key))
            if value is not None:
                bar[key] = value
        if "high" in bar and "low" in bar and not (bar["low"] <= close <= bar["high"]):
            bar.pop("high")
            bar.pop("low")
        rows.append(bar)
    return rows


def context_bars(store: TickChartDailyStore, symbol: str, day: str, ohlc_root: Path | None) -> list[dict[str, Any]]:
    """Prior sessions for one symbol: TickerChart bars, with the stored daily cache only filling older dates."""

    merged: dict[str, dict[str, Any]] = {}
    if ohlc_root is not None:
        try:
            cached = json.loads((ohlc_root / f"{symbol}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            cached = {}
        for bar in cached.get("bars") or [] if isinstance(cached, dict) else []:
            stamp = str(bar.get("date") or "")[:10] if isinstance(bar, dict) else ""
            if len(stamp) == 10 and stamp < day and _positive(bar.get("close")) is not None:
                merged[stamp] = {key: bar[key] for key in ("open", "high", "low", "close", "volume") if bar.get(key) is not None}
    for bar in store.bars(symbol):
        stamp = str(bar.get("date") or "")
        if stamp <= day:
            merged[stamp] = {key: value for key, value in bar.items() if key not in {"symbol", "date"}}
    ordered = sorted(merged)[-(CONTEXT_SESSIONS + 1) :]
    return [{"symbol": symbol, "date": stamp, **merged[stamp]} for stamp in ordered]


def publish_payload(store: TickChartDailyStore, day: str, ohlc_root: Path | None) -> dict[str, Any]:
    bars: list[dict[str, Any]] = []
    for symbol in store.symbols():
        bars.extend(context_bars(store, symbol, day, ohlc_root))
    return {"bars": bars, "sessions": CONTEXT_SESSIONS, "source": "TickerChart", "session_date": day}


def post_history(url: str, payload: dict[str, Any], token: str = "") -> bool:
    import httpx

    from app.core.local_only import external_permit

    headers = {"X-TickChart-Token": token} if token else {}
    with external_permit(urlparse(url).hostname or ""):
        response = httpx.post(url, json=payload, headers=headers, timeout=60.0)
    if response.status_code >= 400:
        logger.warning("TickerChart daily publish rejected: status=%s", response.status_code)
        return False
    return True


def remote_latest_day(url: str, symbol: str = PROBE_SYMBOL) -> str | None:
    """Newest close date the web backend holds for one liquid symbol."""

    day, _complete = remote_history_state(url, symbol)
    return day


def remote_history_state(url: str, symbol: str = PROBE_SYMBOL) -> tuple[str | None, int]:
    """Newest close date and complete OHLC count held by the web backend."""

    import httpx

    from app.core.local_only import external_permit

    parsed = urlparse(url)
    probe = f"{parsed.scheme}://{parsed.netloc}/api/v1/tickchart/closes/{symbol}"
    with external_permit(parsed.hostname or ""):
        response = httpx.get(probe, timeout=30.0)
    if response.status_code >= 400:
        return None, 0
    payload = response.json()
    bars = payload.get("bars") or []
    days = [str(bar.get("date") or "")[:10] for bar in bars if isinstance(bar, dict)]
    complete = int(payload.get("completeCount") or 0)
    return (max(days) if days else None), complete


async def run_daily_close_publisher(
    stop: asyncio.Event,
    *,
    feed: Any = None,
    store: TickChartDailyStore | None = None,
    ohlc_root: Path | None = None,
    token: str = "",
) -> None:
    """Capture each session's TickerChart close after 15:31 and keep the web backend's history on it."""

    from app.services.local_bridge import current_snapshot

    book = store or TickChartDailyStore()
    remote_checked = 0.0
    loop = asyncio.get_running_loop()
    while not stop.is_set():
        wait = CHECK_INTERVAL_S
        try:
            now = now_riyadh()
            today = now.date()
            if is_tasi_session_date(today) and now.time() >= CAPTURE_AFTER and not book.has_session(today):
                rows = session_bars_from_bridge(current_snapshot(), today)
                if len(rows) >= MIN_SESSION_STOCKS:
                    book.record_session(today, rows)
                    _merge_local(feed, rows, today)
                    remote_checked = 0.0
                    logger.info("TickerChart close captured for %s: %s stocks", today, len(rows))
            url = publish_url()
            latest = book.latest_day()
            if url and latest and loop.time() - remote_checked >= REMOTE_CHECK_S:
                remote, complete = await asyncio.to_thread(remote_history_state, url)
                remote_checked = loop.time()
                if remote is None or remote < latest or complete < 78:
                    payload = publish_payload(book, latest, ohlc_root)
                    if await asyncio.to_thread(post_history, url, payload, token):
                        logger.info("TickerChart close %s published to the web backend (%s bars)", latest, len(payload["bars"]))
                    else:
                        remote_checked = loop.time() - REMOTE_CHECK_S + RETRY_AFTER_FAILURE_S
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("TickerChart daily publisher step failed", exc_info=True)
            remote_checked = loop.time() - REMOTE_CHECK_S + RETRY_AFTER_FAILURE_S
        try:
            await asyncio.wait_for(stop.wait(), timeout=wait)
        except TimeoutError:
            continue


def _merge_local(feed: Any, rows: list[dict[str, Any]], day: date) -> None:
    quotes = getattr(feed, "_quotes", None)
    merge = getattr(quotes, "merge_history", None)
    if callable(merge):
        merge([{**row, "date": day.isoformat()} for row in rows], keep_today=False)


def _positive(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number <= 0 or abs(number) == float("inf"):
        return None
    return number
