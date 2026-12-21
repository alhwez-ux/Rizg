"""Live TASI index quote, pushed on the same liquidity websocket as market ticks."""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timezone
from typing import Any

import httpx

logger = logging.getLogger(__name__)

INDEX_SYMBOL = "TASI"
YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart/%5ETASI.SR"
_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
_REFRESH_SECONDS = 5.0
_TICK_PUSH_SECONDS = 1.0

_cached: dict[str, Any] | None = None
_last_push = 0.0


def quote_from_meta(meta: dict[str, Any] | None) -> dict[str, Any] | None:
    """Points, net change, and percent from a Yahoo chart meta block."""

    if not isinstance(meta, dict):
        return None
    value = _finite(meta.get("regularMarketPrice"))
    previous = _finite(meta.get("chartPreviousClose") or meta.get("previousClose"))
    change = _finite(meta.get("regularMarketChange"))
    if change is None and value is not None and previous not in (None, 0):
        change = value - previous
    percent = _finite(meta.get("regularMarketChangePercent"))
    if percent is None and change is not None and previous not in (None, 0):
        percent = (change / previous) * 100.0
    if value is None and change is None:
        return None
    market_time = _market_time(meta.get("regularMarketTime"))
    return {
        "type": "index",
        "symbol": INDEX_SYMBOL,
        "value": None if value is None else round(value, 2),
        "change": None if change is None else round(change, 2),
        "change_percent": None if percent is None else round(percent, 4),
        "previous": None if previous is None else round(previous, 2),
        "market_time": market_time,
    }


def quote_from_chart(result: dict[str, Any] | None) -> dict[str, Any] | None:
    """Meta print, replaced when a later same-chart close is newer."""

    if not isinstance(result, dict):
        return None
    meta = result.get("meta") if isinstance(result.get("meta"), dict) else {}
    quote = quote_from_meta(meta)
    timestamps = result.get("timestamp") if isinstance(result.get("timestamp"), list) else []
    closes = (((result.get("indicators") or {}).get("quote") or [None])[0] or {}).get("close")
    if not isinstance(closes, list):
        return quote
    best_time = _epoch(meta.get("regularMarketTime"))
    best_price = None if quote is None else quote.get("value")
    for index, stamp in enumerate(timestamps):
        if index >= len(closes):
            break
        price = _finite(closes[index])
        moment = _epoch(stamp)
        if price is None or moment is None or price <= 0:
            continue
        if best_time is None or moment > best_time:
            best_time = moment
            best_price = price
    if best_price is None:
        return quote
    previous = None if quote is None else quote.get("previous")
    if previous in (None, 0):
        previous = _finite(meta.get("chartPreviousClose") or meta.get("previousClose"))
    change = None if previous in (None, 0) else best_price - previous
    percent = None if change is None or previous in (None, 0) else (change / previous) * 100.0
    return {
        "type": "index",
        "symbol": INDEX_SYMBOL,
        "value": round(float(best_price), 2),
        "change": None if change is None else round(change, 2),
        "change_percent": None if percent is None else round(percent, 4),
        "previous": None if previous is None else round(float(previous), 2),
        "market_time": None if best_time is None else datetime.fromtimestamp(best_time, tz=timezone.utc).isoformat(),
    }


def current_tasi_index() -> dict[str, Any] | None:
    return dict(_cached) if _cached else None


def fetch_tasi_index() -> dict[str, Any] | None:
    """Download the latest Tadawul index print and keep it for tick broadcasts."""

    global _cached
    try:
        with httpx.Client(timeout=httpx.Timeout(6.0, connect=3.0), headers={"User-Agent": _UA}) as http:
            response = http.get(YAHOO_CHART, params={"interval": "1m", "range": "1d"})
            response.raise_for_status()
            payload = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("TASI index fetch failed: %s", exc)
        return current_tasi_index()
    result = ((payload.get("chart") or {}).get("result") or [None])[0] or {}
    quote = quote_from_chart(result if isinstance(result, dict) else None)
    if quote is not None:
        _cached = quote
    return current_tasi_index()


async def publish_cached_index(broadcaster: Any, *, force: bool = False) -> None:
    """Push the latest index on the TASI room. Tick ingest calls this at most once a second."""

    global _last_push
    quote = current_tasi_index()
    if quote is None or broadcaster is None:
        return
    now = time.monotonic()
    if not force and now - _last_push < _TICK_PUSH_SECONDS:
        return
    _last_push = now
    await broadcaster.broadcast(INDEX_SYMBOL, quote)


async def run_tasi_index_publisher(broadcaster: Any, stop: asyncio.Event) -> None:
    """Refresh the index and publish it on the liquidity socket while the app is up."""

    while not stop.is_set():
        quote = await asyncio.to_thread(fetch_tasi_index)
        if quote is not None:
            await publish_cached_index(broadcaster, force=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=_REFRESH_SECONDS)
        except TimeoutError:
            continue


def quote_from_local_bridge() -> dict[str, Any] | None:
    """TASI print already read from the open TickerChart Net window."""

    from app.services.local_bridge import current_snapshot

    snapshot = current_snapshot()
    tasi = snapshot.get("tasi") if snapshot else None
    if not isinstance(tasi, dict):
        return current_tasi_index()
    value = _finite(tasi.get("price"))
    if value is None:
        return current_tasi_index()
    quote = {
        "type": "index",
        "symbol": INDEX_SYMBOL,
        "value": round(value, 2),
        "change": None if _finite(tasi.get("change")) is None else round(float(tasi.get("change")), 2),
        "change_percent": None if _finite(tasi.get("changePct")) is None else round(float(tasi.get("changePct")), 4),
        "previous": None,
        "market_time": tasi.get("timestamp") or snapshot.get("receivedAt"),
    }
    global _cached
    _cached = quote
    return dict(quote)


async def run_local_bridge_index_publisher(broadcaster: Any, stop: asyncio.Event) -> None:
    """Publish the in-memory TickerChart TASI print. Yahoo is not polled."""

    while not stop.is_set():
        quote = quote_from_local_bridge()
        if quote is not None:
            await publish_cached_index(broadcaster, force=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=_TICK_PUSH_SECONDS)
        except TimeoutError:
            continue


def _epoch(value: Any) -> float | None:
    number = _finite(value)
    if number is None or number <= 0:
        return None
    return number


def _market_time(value: Any) -> str | None:
    moment = _epoch(value)
    if moment is None:
        return None
    return datetime.fromtimestamp(moment, tz=timezone.utc).isoformat()


def _finite(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or abs(number) == float("inf"):
        return None
    return number
