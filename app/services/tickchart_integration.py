"""TickChart live ticks, Level-2 depth, block trades, and institutional MFI."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import threading
import time
from collections import deque
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import httpx
import websockets

from app.core.config import Settings
from app.models.screener import is_tasi_main_symbol
from app.models.trade import LiquidityStreamMessage
from app.services.alerts import AlertService
from app.services.connection_guard import is_terminal_feed_error, text_is_terminal
from app.services.broadcaster import ConnectionManager
from app.services.liquidity_engine import LiquidityRadarEngine
from app.services.screener import ScreenerService
from app.services.alert_stamp import AlertEmitClock
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_unlisted_symbol, sector_for
from app.services.tasi_clock import now_riyadh, phase_label, session_phase
from app.services.tickchart_tape import SymbolTape, parse_book_levels
from app.services.explosive_momentum import evaluate_explosive, inputs_from_snapshot
from app.services.alert_quality_gate import fallback_liquidity_exit
from app.services.last_quotes import TICKERCHART_SOURCE, LastQuoteBook
from app.services.under_watch import UnderWatchService
from app.services.watchlist import WatchlistService

_SESSION_POLL_SECONDS = 8.0

DEFAULT_TICKCHART_SYMBOLS = [
    "2222",
    "1120",
    "1180",
    "7010",
    "1150",
    "1211",
    "2010",
    "1010",
    "2082",
    "2280",
    "4190",
    "7203",
    "4030",
    "1140",
]

logger = logging.getLogger(__name__)


def _discard_task_error(task: asyncio.Task) -> None:
    if task.cancelled():
        return
    task.exception()


async def warm_public_quotes(feed: Any) -> int:
    """Serve the last book immediately. A due refresh runs beside the request."""

    if feed is not None and getattr(feed, "local_bridge_mode", False):
        return 0
    refresher = getattr(feed, "ensure_public_quotes", None)
    if not callable(refresher):
        return 0
    scheduler = getattr(feed, "schedule_public_quotes", None)
    if callable(scheduler):
        try:
            if scheduler():
                return 0
        except Exception:
            logger.warning("public quote schedule failed", exc_info=True)
    try:
        return int(await asyncio.to_thread(refresher) or 0)
    except Exception:
        logger.warning("public quote warm failed", exc_info=True)
        return 0

_SEEN_LIMIT = 4_000
_WS_MAX_ATTEMPTS = 5
_WS_BASE_DELAY = 1.0
_WS_MAX_DELAY = 30.0
_DEFAULT_TRADES_WS = "wss://api.sahmk.sa/ws/v1/market/trades/"
_DEFAULT_DEPTH_WS = "wss://api.sahmk.sa/ws/v1/market/depth/"
_PLACEHOLDER_KEYS = frozenset(
    {
        "",
        "your_api_key",
        "your_tickchart_api_key",
        "changeme",
        "ضع_مفتاح_تكرتشارت_هنا",
    }
)
_BLOCKED_REST_HOSTS = (
    "api.sahmk.sa",
    "api.sahmcapital.com",
    "sahmk.sa",
    "sahmcapital.com",
)


class TickChartFeed:
    """Live TickChart adapter: ticks + depth → liquidity engine → WebSocket clients."""

    def __init__(
        self,
        engine: LiquidityRadarEngine,
        manager: ConnectionManager,
        settings: Settings,
        *,
        alerts: AlertService | None = None,
        watchlist: WatchlistService | None = None,
        screener: ScreenerService | None = None,
        under_watch: UnderWatchService | None = None,
        client: httpx.AsyncClient | None = None,
        quotes: LastQuoteBook | None = None,
        entry_store: Any = None,
    ) -> None:
        self._engine = engine
        self._manager = manager
        self._alerts = alerts
        self._watchlist = watchlist
        self._screener = screener
        self._under_watch = under_watch or UnderWatchService()
        self._settings = settings
        self._api_key = _resolve_tickchart_key(settings)
        self._rest_url = _sanitize_rest_url(settings.tickchart_rest_url)
        self._trades_ws = (settings.tickchart_trades_ws or "").strip() or _DEFAULT_TRADES_WS
        self._depth_ws = (settings.tickchart_depth_ws or "").strip() or _DEFAULT_DEPTH_WS
        self._ping_seconds = settings.tickchart_ping_seconds
        self._depth_levels = settings.tickchart_depth_levels
        self._poll_seconds = settings.tickchart_poll_seconds
        self._block_floor = Decimal(str(getattr(settings, "tickchart_block_value", 500000) or 500000))
        self._configured_symbols = _clean_symbols(settings.tickchart_symbols) or list(DEFAULT_TICKCHART_SYMBOLS)
        self._client = client
        self._owns_client = client is None
        self._running = False
        self._tasks: list[asyncio.Task[None]] = []
        self._network_tasks: list[asyncio.Task[None]] = []
        self._guard: Any = None
        self._rest_paused = False
        self._feed_mode = "cache"
        self._ws_pause_reason: str | None = None
        self._seen: deque[str] = deque()
        self._seen_set: set[str] = set()
        self._last_trade_time: dict[str, str] = {}
        self._trades_live = False
        self._depth_live = False
        self._ws_lock = asyncio.Lock()
        self._trades_socket: Any = None
        self._depth_socket: Any = None
        self._subscribed: set[str] = set()
        self._tapes: dict[str, SymbolTape] = {}
        self._autosync: Any = None
        self._last_cloud_ingest: str | None = None
        self._last_cloud_count: int = 0
        self._quotes = quotes or LastQuoteBook()
        self._ranking: Any = None
        self._desktop_live = False
        self._reco_lock = threading.Lock()
        self._eod_reco_cache: tuple[str, list[dict[str, Any]]] | None = None
        self._live_reco_cache: tuple[float, list[dict[str, Any]]] | None = None
        self._company_names: dict[str, str] | None = None
        self._peer_nets_cache: tuple[float, list[float]] | None = None
        self._delayed_pull_at: float = 0.0
        self._public_quotes_at: float = 0.0
        self._public_quotes_running = False
        self._screener_sync_at: float = 0.0
        self._session_lock = threading.Lock()
        self._symbol_quote_at: dict[str, float] = {}
        self._daily_atr_memo: dict[str, tuple[float, float | None]] = {}
        if hasattr(self._engine, "set_daily_atr_source"):
            self._engine.set_daily_atr_source(self._daily_atr)
        self._ichimoku_at: dict[str, float] = {}
        self._quote_cursor = 0
        self._quote_cycle_done = False
        from app.services.entry_snapshot_store import EntrySnapshotStore

        self._entry_store = entry_store or EntrySnapshotStore()
        from app.services.intraday_alert import SurgeCooldown

        self._surge_gate = SurgeCooldown()
        self._alert_clock = AlertEmitClock()

    @property
    def enabled(self) -> bool:
        return bool(self._settings.tickchart_enabled)

    @property
    def local_bridge_mode(self) -> bool:
        return bool(getattr(self._settings, "local_bridge_mode", False))

    def _persist_live_quotes(self) -> bool:
        return not self.local_bridge_mode

    @property
    def connected(self) -> bool:
        autosync = getattr(self, "_autosync", None)
        return (
            self._trades_live
            or self._depth_live
            or self._desktop_live
            or bool(self._last_cloud_ingest)
            or bool(autosync and getattr(autosync, "connected", False))
        )

    def mark_desktop_live(self) -> None:
        self._desktop_live = True

    def bind_ranking_store(self, store: Any) -> None:
        self._ranking = store
        self.seed_last_closes()

    def _ranking_price(self, symbol: str) -> float | None:
        store = self._ranking
        if store is None or not hasattr(store, "snapshot"):
            return None
        ticker = symbol.strip().upper()
        for row in store.snapshot() or []:
            if str(row.get("symbol") or "").strip().upper() != ticker:
                continue
            try:
                price = float(row.get("last_price"))
            except (TypeError, ValueError):
                return None
            return price if price > 0 else None
        return None

    def bind_autosync(self, autosync: Any) -> None:
        self._autosync = autosync

    def bind_connection_guard(self, guard: Any) -> None:
        self._guard = guard

    def status(self) -> dict[str, Any]:
        last_quotes = self._quotes.snapshot()
        phase = session_phase(now_riyadh())
        session_open = phase in {"preopen", "open", "auction"}
        fresh = _quotes_are_fresh(last_quotes, self._last_trade_time)
        if session_open and fresh:
            quote_mode = "live"
        elif last_quotes:
            quote_mode = "last_close"
        else:
            quote_mode = "waiting"
        payload = {
            "enabled": self.enabled,
            "connected": self.connected,
            "trades_live": self._trades_live,
            "depth_live": self._depth_live,
            "symbols": self._active_symbols(),
            "source": "TickChart",
            "mode": "local-bridge" if self.local_bridge_mode else "cloud",
            "last_ingested": self._last_cloud_count,
            "last_sync_at": self._latest_sync_stamp(last_quotes),
            "quote_mode": quote_mode,
            "quotes_fresh": fresh,
            "last_quotes": len(last_quotes),
            "price_source": "TickChart",
            "sahm_quota": _sahm_quota_snapshot(self._settings),
            "feed_mode": self._feed_mode,
            "plan_active": True if self._guard is None else bool(self._guard.plan_active),
            "client_connected": self._ingestion_allowed(),
            "ws_pause_reason": self._ws_pause_reason,
        }
        autosync = getattr(self, "_autosync", None)
        if autosync is not None and hasattr(autosync, "status"):
            extra = autosync.status()
            if extra.get("last_sync_at") and not payload.get("last_sync_at"):
                payload["last_sync_at"] = extra.get("last_sync_at")
            if extra.get("last_ingested"):
                payload["last_ingested"] = extra.get("last_ingested")
            payload["autosync_enabled"] = extra.get("autosync_enabled", False)
            payload["autosync_watching"] = extra.get("autosync_watching", False)
            payload["autosync_dirs"] = extra.get("autosync_dirs") or []
            payload["autosync_files"] = extra.get("autosync_files") or 0
            payload["last_file"] = extra.get("last_file")
        return payload

    async def start(self) -> None:
        if self._running:
            return
        if not self._settings.tickchart_enabled:
            logger.warning("TickChart is disabled")
            return
        self._running = True
        self._refresh_api_key()
        if self._api_key and self._client is None:
            self._client = httpx.AsyncClient(
                timeout=20.0,
                headers=_auth_headers(self._api_key),
            )
            self._owns_client = True
        logger.info(
            "TickChart feed standby symbols=%s trades_ws=%s depth_ws=%s",
            self._active_symbols(),
            _redact_url(self._trades_ws),
            _redact_url(self._depth_ws),
        )
        self.seed_last_closes()
        self.sync_screener(force=True)
        self._history_task = asyncio.create_task(
            asyncio.to_thread(self.hydrate_tickerchart_history), name="tickerchart-daily-history"
        )
        if self.local_bridge_mode:
            self.ensure_close_book()
            self._feed_mode = "local-bridge"
            logger.info("TickChart local-bridge mode: Sahmk sockets and automatic quote polls are off")
            return
        self._tasks = [
            asyncio.create_task(self._supervise_network(), name="tickchart-supervisor"),
            asyncio.create_task(self._hydrate_close_history(), name="tickchart-close-history"),
            asyncio.create_task(self._poll_session_quotes(), name="tickchart-session-quotes"),
        ]

    async def stop(self) -> None:
        self._running = False
        self._trades_live = False
        self._depth_live = False
        tasks = list(self._tasks) + list(self._network_tasks)
        self._tasks = []
        self._network_tasks = []
        for task in tasks:
            task.cancel()
        for task in tasks:
            try:
                await task
            except asyncio.CancelledError:
                pass
        if self._owns_client and self._client is not None:
            await self._client.aclose()
            self._client = None
        logger.info("TickChart feed stopped")

    async def ingest_message(self, payload: dict[str, Any] | list[Any] | None) -> int:
        """Accept a TickChart tick, snapshot, or depth payload."""

        if payload is None:
            return 0
        if isinstance(payload, list):
            ingested = 0
            for item in payload:
                if isinstance(item, dict):
                    ingested += await self.ingest_message(item)
            return ingested
        if not isinstance(payload, dict):
            return 0

        nested = payload.get("data")
        if isinstance(nested, dict) and (
            "price" in nested or "bids" in nested or "events" in nested or "ticks" in nested
        ):
            merged = {**nested, **{key: value for key, value in payload.items() if key != "data"}}
            return await self.ingest_message(merged)

        ingested = 0
        ticks = payload.get("ticks") or payload.get("trades")
        if isinstance(ticks, list):
            symbol = str(payload.get("symbol") or "")
            for item in ticks:
                if not isinstance(item, dict):
                    continue
                row = dict(item)
                row.setdefault("symbol", symbol)
                ingested += await self.ingest_message(row)

        msg_type = str(payload.get("type") or payload.get("channel") or "").lower()
        if msg_type in {"trade", "tick", "print", "quote", "last"} or (
            payload.get("price") is not None and payload.get("symbol") and "bids" not in payload
        ):
            ingested += 1 if await self._ingest_trade(payload) else 0
        if msg_type in {"trades_snapshot", "snapshot", "ticks_snapshot"} or isinstance(
            payload.get("events"), list
        ):
            ingested += await self._ingest_trades_snapshot(payload)
        if msg_type in {"depth_snapshot", "depth", "orderbook", "book", "order_book"} or (
            "bids" in payload or "asks" in payload or isinstance(payload.get("order_book"), dict)
        ):
            ingested += 1 if await self._ingest_depth(payload) else 0
        if ingested:
            self._last_cloud_count += ingested
            self._last_cloud_ingest = datetime.now(timezone.utc).isoformat()
        return ingested

    async def ingest_quote_snapshot(self, rows: list[dict[str, Any]]) -> int:
        """Ingest a market-watch snapshot with one disk write and no websocket storm."""

        accepted: list[dict[str, Any]] = []
        for payload in rows:
            if not isinstance(payload, dict):
                continue
            parsed = parse_tick(payload)
            if parsed is None:
                continue
            symbol, price, volume, timestamp, dedupe_key = parsed
            fresh = self._mark_seen(dedupe_key)
            if fresh:
                try:
                    result = self._engine.process_trade(symbol, price, volume, timestamp=timestamp)
                    printed = self._tape(symbol).observe_print(
                        price,
                        volume,
                        side=result.side,
                        block_floor=self._block_floor,
                    )
                    self._note_scalp_print(symbol, price, timestamp)
                    if printed.get("block"):
                        self._engine.record_block(symbol, volume, result.side)
                    self._last_trade_time[symbol] = timestamp.isoformat()
                except Exception:
                    logger.exception("failed to ingest TickChart snapshot for %s", symbol)
                    continue
            extras: dict[str, Any] = {
                "symbol": symbol,
                "last_price": float(price),
                "volume": payload.get("session_volume"),
                "value_traded": payload.get("value_traded"),
                "change_percent": payload.get("change_percent"),
                "net_flow": payload.get("net_flow"),
                "prev_close": payload.get("prev_close"),
                "high": payload.get("high"),
                "low": payload.get("low"),
                "open": payload.get("open"),
                "liquidity_flow": payload.get("liquidity_flow"),
            }
            stamp = _live_session_day()
            if stamp is not None:
                extras["session_date"] = stamp
            extras["market_time"] = timestamp
            accepted.append(extras)
        if not accepted:
            return 0
        self._quotes.apply_closes(accepted, accumulate_volume=False, persist=self._persist_live_quotes())
        self.mark_desktop_live()
        self._last_cloud_count += len(accepted)
        self._last_cloud_ingest = datetime.now(timezone.utc).isoformat()
        for extras in accepted:
            self.observe_explosive(str(extras.get("symbol") or ""))
        return len(accepted)

    async def hydrate_symbol(self, symbol: str) -> int:
        """Optional REST snapshot only when TICKCHART_REST_URL is set."""

        ticker = symbol.strip().upper()
        if not ticker or not self.enabled or not self._rest_url or not self._ingestion_allowed():
            return 0
        ingested = 0
        ingested += await self._rest_trades(ticker)
        ingested += await self._rest_depth(ticker)
        return ingested

    def seed_last_closes(self) -> int:
        """Fill the last-close book from ranking snapshots when ticks are absent."""

        store = self._ranking
        if store is None or not hasattr(store, "snapshot"):
            return 0
        missing: list[dict[str, Any]] = []
        for row in store.snapshot() or []:
            if not isinstance(row, dict):
                continue
            symbol = str(row.get("symbol") or "").strip().upper()
            if not symbol or self._quotes.price(symbol):
                continue
            missing.append(row)
        return self._quotes.apply_closes(missing) if missing else 0

    def ingest_local_snapshot(self, rows: list[dict[str, Any]]) -> int:
        """Apply already-open TickerChart window quotes into the in-memory book."""

        accepted: list[dict[str, Any]] = []
        for payload in rows:
            if not isinstance(payload, dict):
                continue
            symbol = str(payload.get("symbol") or "").strip().upper()
            try:
                price = float(payload.get("price") or payload.get("last_price") or 0)
            except (TypeError, ValueError):
                price = 0.0
            if not symbol or price <= 0:
                continue
            extras: dict[str, Any] = {
                "symbol": symbol,
                "last_price": price,
                "volume": payload.get("session_volume") or payload.get("volume"),
                "value_traded": payload.get("value_traded") or payload.get("turnover"),
                "change_percent": payload.get("change_percent") or payload.get("changePct"),
                "high": payload.get("high"),
                "low": payload.get("low"),
                "open": payload.get("open"),
            }
            stamp = _live_session_day()
            if stamp is not None:
                extras["session_date"] = stamp
            extras["market_time"] = datetime.now(timezone.utc)
            extras["source"] = TICKERCHART_SOURCE
            accepted.append(extras)
        if not accepted:
            return 0
        applied = self._quotes.apply_closes(accepted, accumulate_volume=False, persist=False)
        self.mark_desktop_live()
        self._last_cloud_count += applied
        self._last_cloud_ingest = datetime.now(timezone.utc).isoformat()
        return applied

    async def pull_session(self, *, manual: bool = False) -> dict[str, Any]:
        """Immediately pull live ticks or last-close quotes for the sector/radar tape."""

        if self.local_bridge_mode and not manual:
            rows = self.market_rows()
            live_count = sum(1 for row in rows if row.get("quote_mode") == "live")
            close_count = sum(1 for row in rows if row.get("quote_mode") == "last_close")
            return {
                "success": True,
                "source": "TickChart",
                "watched": 0,
                "ingested": 0,
                "count": len(rows),
                "live": live_count,
                "last_close": close_count,
                "quote_mode": "live" if live_count else ("last_close" if close_count or rows else "waiting"),
                "last_sync_at": self._last_cloud_ingest,
                "data": rows,
                "price_source": "TickChart",
                "feed_mode": "local-bridge",
                "skipped": "local-bridge",
            }
        self._public_quotes_at = 0.0
        self._live_reco_cache = None
        self._symbol_quote_at.clear()
        self._quote_cursor = 0
        try:
            phase_now = session_phase(now_riyadh())
            if phase_now in {"preopen", "open", "auction"}:
                await asyncio.to_thread(self.refresh_live_session, force=True)
            else:
                await asyncio.to_thread(self.ensure_public_quotes, force=True)
        except Exception:
            logger.warning("forced session quote refresh failed", exc_info=True)
        seeded = self.seed_last_closes()
        if not self._ingestion_allowed():
            rows = self.market_rows()
            live_count = sum(1 for row in rows if row.get("quote_mode") == "live")
            close_count = sum(1 for row in rows if row.get("quote_mode") == "last_close")
            if live_count:
                quote_mode = "live"
            elif close_count or rows:
                quote_mode = "last_close"
            else:
                quote_mode = "waiting"
            self._feed_mode = "cache"
            return {
                "success": True,
                "source": "TickChart",
                "watched": 0,
                "ingested": 0,
                "seeded_last_close": seeded,
                "delayed_closes": 0,
                "count": len(rows),
                "live": live_count,
                "last_close": close_count,
                "quote_mode": quote_mode,
                "last_sync_at": self._last_cloud_ingest,
                "data": rows,
                "under_watch": self.scan_explosive_watch(),
                "price_source": "TickChart",
                "sahm_quota": _sahm_quota_snapshot(self._settings),
                "feed_mode": "cache",
                "skipped": "disconnected",
            }
        ingested = 0
        watched = 0
        delayed = 0
        symbols = self._universe_symbols()[:40]
        for symbol in symbols:
            await self.watch(symbol)
            watched += 1
            ingested += await self.hydrate_symbol(symbol)
        if not any(self.radar_report(symbol).get("quote_mode") == "live" for symbol in symbols[:8]):
            if self._needs_sahm_delayed_closes(symbols, manual=manual):
                delayed = await self._pull_delayed_closes(symbols, manual=manual)
        rows = self.market_rows()
        live_count = sum(1 for row in rows if row.get("quote_mode") == "live")
        close_count = sum(1 for row in rows if row.get("quote_mode") == "last_close")
        if live_count:
            quote_mode = "live"
        elif close_count or rows:
            quote_mode = "last_close"
        else:
            quote_mode = "waiting"
        self._last_cloud_ingest = datetime.now(timezone.utc).isoformat()
        if ingested or delayed or seeded or rows:
            self._last_cloud_count = max(self._last_cloud_count, ingested or delayed or seeded or len(rows))
        return {
            "success": True,
            "source": "TickChart",
            "watched": watched,
            "ingested": ingested,
            "seeded_last_close": seeded,
            "delayed_closes": delayed,
            "count": len(rows),
            "live": live_count,
            "last_close": close_count,
            "quote_mode": quote_mode,
            "last_sync_at": self._last_cloud_ingest,
            "data": rows,
            "under_watch": self.scan_explosive_watch(),
            "price_source": "TickChart",
            "sahm_quota": _sahm_quota_snapshot(self._settings),
        }

    async def _bootstrap_session(self) -> None:
        await asyncio.sleep(0.05)
        try:
            await self.pull_session()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("TickChart session bootstrap failed", exc_info=True)

    def _needs_sahm_delayed_closes(self, symbols: list[str], *, manual: bool = False) -> bool:
        """Sahm REST is a scarce fallback — skip it when TickChart or last-close already covers the tape."""

        if self.local_bridge_mode and not manual:
            return False
        if not manual and (self._trades_live or self._depth_live or self._desktop_live):
            return False
        interval = float(getattr(self._settings, "sahmk_delayed_min_interval_seconds", 900) or 900)
        if self._delayed_pull_at and (time.monotonic() - self._delayed_pull_at) < interval:
            return False
        sample = [str(symbol).strip().upper() for symbol in (symbols or self._universe_symbols())[:24] if symbol]
        if not sample:
            return False
        priced = 0
        for ticker in sample:
            if self._quotes.price(ticker) or self._ranking_price(ticker):
                priced += 1
        return priced < max(1, len(sample) // 3)

    async def _pull_delayed_closes(self, symbols: list[str], *, manual: bool = False) -> int:
        """Use delayed/close quotes so the tape is not stuck waiting for live ticks.

        Hits Sahm REST only when last-close/TickChart coverage is thin, the daily
        quota still has room, and the min interval since the last pull has elapsed.
        """

        if not self._api_key:
            return 0
        if not self._needs_sahm_delayed_closes(symbols, manual=manual):
            return 0
        provider_factory = getattr(self, "_close_quotes_provider", None)
        if provider_factory is None and not self._owns_client:
            return 0
        try:
            from app.services.sahm_data_provider import SahmDataProvider
            from app.services.sahm_live_market import _flatten_quote, _merge_board
            from app.services.sahm_quota import get_sahm_quota
        except Exception:
            return 0
        quota = get_sahm_quota(daily_limit=int(getattr(self._settings, "sahmk_daily_limit", 90) or 90))
        if quota.remaining() < 5:
            logger.warning("skipping Sahm delayed-close pull; remaining=%s", quota.remaining())
            return 0
        provider = provider_factory() if callable(provider_factory) else SahmDataProvider(
            self._settings,
            api_key=self._api_key,
            quota=quota,
        )
        closes: list[dict[str, Any]] = []
        try:
            board = await asyncio.wait_for(provider.fetch_market_board(), timeout=10.0)
            movers = _merge_board(board)
            for quote in movers.values():
                closes.append(quote)
            missing = [symbol for symbol in symbols if not self._quotes.price(symbol)]
            extra_budget = min(4, quota.remaining() - 1)
            if missing and len(closes) < 6 and extra_budget > 0:
                extra = await asyncio.wait_for(
                    provider.fetch_quotes_for(missing[:extra_budget], limit=extra_budget),
                    timeout=10.0,
                )
                for symbol, payload in extra.items():
                    closes.append(_flatten_quote(payload) or {"symbol": symbol, **payload})
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("delayed last-close pull failed; keeping TickChart / last-close cache", exc_info=True)
            self._delayed_pull_at = time.monotonic()
            return 0
        finally:
            closer = getattr(provider, "aclose", None)
            if callable(closer):
                try:
                    await closer()
                except Exception:
                    pass
        self._delayed_pull_at = time.monotonic()
        rows: list[dict[str, Any]] = []
        for quote in closes:
            symbol = str(quote.get("symbol") or "").strip().upper()
            price = quote.get("price") or quote.get("last_price") or quote.get("close")
            if not symbol or not price:
                continue
            rows.append(
                {
                    "symbol": symbol,
                    "last_price": price,
                    "volume": quote.get("volume"),
                    "value_traded": quote.get("value_traded"),
                    "change_percent": quote.get("change_percent"),
                }
            )
        return self._quotes.apply_closes(rows)

    async def watch(self, symbol: str) -> None:
        ticker = symbol.strip().upper()
        if ticker and not is_prohibited(ticker):
            await self._subscribe_symbol(ticker)

    async def ensure_radar(self, symbol: str) -> dict[str, Any]:
        ticker = symbol.strip().upper()
        if is_prohibited(ticker):
            return self.radar_report(ticker)
        self.seed_last_closes()
        session = self._engine.session_snapshot(ticker)
        if session.last_price is None:
            await self.hydrate_symbol(ticker)
        try:
            await asyncio.wait_for(self._subscribe_symbol(ticker), timeout=1.5)
        except TimeoutError:
            logger.info("live subscribe for %s is still opening", ticker)
        report = self.radar_report(ticker)
        if _json_number(report.get("last_price")) is None:
            try:
                await asyncio.wait_for(asyncio.to_thread(self._ensure_session_price, ticker), timeout=4)
            except TimeoutError:
                logger.info("session price for %s is still loading", ticker)
            report = self.radar_report(ticker)
        task = asyncio.create_task(self._refresh_shown_quote(ticker))
        task.add_done_callback(_discard_task_error)
        return report

    async def _refresh_shown_quote(self, ticker: str) -> None:
        """Update one shown price and its cloud without holding the card request."""

        try:
            await asyncio.to_thread(self._ensure_session_price, ticker)
            await asyncio.to_thread(self._ensure_ichimoku_history, ticker)
        except Exception:
            logger.warning("shown quote refresh failed for %s", ticker, exc_info=True)

    def radar_report(self, symbol: str) -> dict[str, Any]:
        ticker = symbol.strip().upper()
        if is_prohibited(ticker):
            return {"symbol": ticker, "name": company_name_for(ticker) or ticker, "last_price": None, "reasons": []}
        levels = self._engine.levels_snapshot(ticker)
        session = self._engine.session_snapshot(ticker)
        tape = self._tape(ticker)
        live = tape.snapshot()
        stored = self._quotes.get(ticker) or {}
        ranking = self._ranking_row(ticker) or {}
        phase = session_phase(now_riyadh())
        today_price = self._quotes.session_last(ticker)
        tape_price = live.get("last_price") or _json_number(session.last_price) or _json_number(levels.last_price)
        history = self._quotes.close_history(ticker)
        in_session = phase in {"preopen", "open", "auction"}
        today_iso = now_riyadh().date().isoformat()
        tape_is_old = _matches_prior_close(tape_price, history, today_iso) and not _same_price(tape_price, today_price)
        # An in-memory print can keep an older close all week. Today's measured
        # price wins over that close. A tape print that is not an older close
        # can still be the newer tick. After the close, the completed close wins.
        if in_session and today_price and (tape_price is None or tape_is_old):
            last_price = today_price
            live_tick = phase == "open"
        elif in_session and tape_price and not tape_is_old:
            last_price = tape_price
            live_tick = phase == "open"
        else:
            last_price = (
                self._quotes.display_price(ticker)
                or (None if tape_is_old else tape_price)
                or ranking.get("last_price")
                or self._ranking_price(ticker)
            )
            live_tick = False
        stale_tape = (in_session and tape_price is not None and not _same_price(tape_price, last_price)) or _levels_exclude_price(
            last_price,
            _json_number(levels.session_high) or _json_number(stored.get("high")),
            _json_number(levels.session_low) or _json_number(stored.get("low")),
        )
        change = self._quotes.session_change(ticker, last_price)
        if change is None and not stale_tape:
            earlier = [bar for bar in history if str(bar.get("date") or "")[:10] < today_iso]
            if not earlier:
                change = _json_number(stored.get("change_percent"))
        if stale_tape:
            session_volume = stored.get("volume") or ranking.get("volume")
            session_value = stored.get("value_traded") or ranking.get("value_traded")
        else:
            session_volume = live.get("session_volume") or _json_number(session.buy_volume + session.sell_volume)
            if not session_volume:
                session_volume = stored.get("volume") or ranking.get("volume")
            session_value = live.get("session_value") or stored.get("value_traded") or ranking.get("value_traded")
        engine_flow = _json_number(session.net_flow) or 0
        stored_flow = _json_number(stored.get("net_flow")) or 0
        net_flow = 0 if stale_tape else (engine_flow or stored_flow or 0)
        prior_volumes = [bar.get("volume") for bar in history[:-1]][-10:] if history else []
        avg_volume = None
        if prior_volumes:
            from app.services.institutional_strategy import volume_profile_average

            profile = volume_profile_average(prior_volumes)
            avg_volume = float(profile) if profile is not None else None
            if avg_volume is not None and session_phase(now_riyadh()) == "open":
                from app.services.intraday_scalp import _elapsed_fraction

                avg_volume *= _elapsed_fraction(None)
        swing_low = stored.get("low") or live.get("session_low")
        if swing_low is None:
            lows = [bar.get("low") for bar in history if bar.get("low")]
            if lows:
                swing_low = min(float(value) for value in lows[-10:])
        report = self._engine.get_latest_signal_report(
            ticker,
            extra={
                "net_flow": net_flow,
                "inflow": None if stale_tape else stored.get("inflow"),
                "outflow": None if stale_tape else stored.get("outflow"),
                "change_percent": change,
                "price": last_price,
                "stale_tape": stale_tape,
                "volume": session_volume,
                "session_value": session_value,
                "avg_volume": avg_volume,
                "swing_low": None if stale_tape else swing_low,
                "peer_nets": self._peer_nets(),
                "block_trades": 0 if stale_tape else (live.get("block_trades") or 0),
                "block_volume": None if stale_tape else (live.get("block_volume") or live.get("last_block_value")),
                "block_side": None if stale_tape else (live.get("block_side") or live.get("large_block_side")),
                "vwap_15m": None if stale_tape else live.get("vwap_15m"),
            },
        )
        trap = None if stale_tape else (live.get("trap") or report.get("trap"))
        if trap:
            report["trap"] = trap
            if trap.get("kind") in {"bull_trap", "bear_trap", "silent_distribution"} and not report.get("entry"):
                report["signal"] = "trap"
            reasons = list(report.get("reasons") or [])
            if trap["label"] not in reasons:
                reasons.insert(0, trap["label"])
            report["reasons"] = reasons
        bid = live.get("bid") if live.get("bid") is not None else _json_number(levels.bid)
        ask = live.get("ask") if live.get("ask") is not None else _json_number(levels.ask)
        spread = None
        if bid is not None and ask is not None:
            spread = round(float(ask) - float(bid), 6)
        if last_price is None:
            last_price = report.get("last_price")
        if (live_tick and phase == "open") or (
            phase in {"preopen", "open", "auction"} and self._quotes.is_session_print(ticker)
        ):
            quote_mode = "live"
        elif last_price is not None:
            quote_mode = "last_close"
        else:
            quote_mode = "waiting"
        reasons = list(report.get("reasons") or [])
        if quote_mode == "last_close" and phase not in {"preopen", "open", "auction"}:
            note = "آخر إغلاق مسجّل — يُحدَّث مع أول تكات للجلسة"
            reasons = [item for item in reasons if "انتظار بيانات الجلسة" not in str(item)]
            if note not in reasons:
                reasons.insert(0, note)
        elif quote_mode == "waiting":
            note = "في انتظار بيانات الجلسة"
            if note not in reasons:
                reasons.insert(0, note)
        report.update(
            {
                "symbol": ticker,
                "name": company_name_for(ticker) or ticker,
                "sector": sector_for(ticker),
                "bid": bid,
                "ask": ask,
                "spread": spread,
                "bid_size": _json_number(levels.bid_size) or _json_number(tape.bid_size()),
                "ask_size": _json_number(levels.ask_size) or _json_number(tape.ask_size()),
                "book_pressure": _json_number(levels.book_pressure),
                "last_price": last_price,
                "change_percent": change,
                "mfi": None if stale_tape else live.get("mfi"),
                "institutional_mfi": None if stale_tape else live.get("institutional_mfi"),
                "retail_mfi": None if stale_tape else live.get("retail_mfi"),
                "volume_ratio": None if stale_tape else live.get("volume_ratio"),
                "block_trades": None if stale_tape else live.get("block_trades"),
                "block_side": None if stale_tape else (live.get("block_side") or live.get("large_block_side")),
                "last_block_value": live.get("last_block_value"),
                "bid_wall": live.get("bid_wall"),
                "ask_wall": live.get("ask_wall"),
                "levels": live.get("levels"),
                "session_volume": session_volume,
                "session_value": session_value,
                "net_flow": net_flow,
                "live_quote": quote_mode == "live",
                "quote_mode": quote_mode,
                "quoted_at": stored.get("market_time") or stored.get("at"),
                "session_phase": phase,
                "session_label": phase_label(phase),
                "reasons": reasons,
                "source": "TickChart",
            }
        )
        stored_watch = next((row for row in self._under_watch.snapshot() if row.get("symbol") == ticker), None)
        watch_inputs = inputs_from_snapshot(self._explosive_snapshot(ticker))
        live_watch = None
        if watch_inputs is not None and watch_inputs.price is not None:
            live_watch = evaluate_explosive(watch_inputs)
            if live_watch.watch:
                extra_reasons = [item for item in live_watch.reasons if item not in reasons]
                if extra_reasons:
                    report["reasons"] = [*extra_reasons[:2], *reasons]
        if stored_watch:
            report["under_watch"] = True
            report["watch_flag"] = stored_watch.get("flag")
            report["explosive"] = bool(stored_watch.get("explosive"))
            report["hidden_accumulation"] = bool(stored_watch.get("hidden_accumulation"))
        elif live_watch is not None and self._under_watch.confirm_hits <= 1:
            report["under_watch"] = live_watch.watch
            report["watch_flag"] = live_watch.flag
            report["explosive"] = live_watch.explosive
            report["hidden_accumulation"] = live_watch.hidden_accumulation
        else:
            report["under_watch"] = False
            report["watch_flag"] = None
            report["explosive"] = False
            report["hidden_accumulation"] = False
        session_vwap = None if stale_tape else _json_number(levels.vwap)
        if session_vwap is None and not stale_tape:
            session_vwap = _session_vwap(live.get("session_value"), live.get("session_volume"))
        report["session_vwap"] = session_vwap
        if stale_tape:
            report["vwap"] = None
            report["atr"] = None
        elif report.get("vwap") is None and session_vwap is not None:
            report["vwap"] = session_vwap
        report["session_open"] = None if stale_tape else _json_number(stored.get("open"))
        report["book_open"] = _json_number(stored.get("open")) or self._history_open(ticker)
        level_high = None if stale_tape else _json_number(levels.session_high)
        level_low = None if stale_tape else _json_number(levels.session_low)
        day_high = _json_number(stored.get("high")) or level_high
        day_low = _json_number(stored.get("low")) or level_low
        report["session_high"] = day_high
        report["session_low"] = day_low
        report["book_high"] = day_high or self._history_quote(ticker, "high")
        report["book_low"] = day_low or self._history_quote(ticker, "low")
        report["book_change"] = change if change is not None else _json_number(stored.get("change_percent"))
        report.update(self._ichimoku_fields(ticker, stored))
        return report

    def _history_open(self, symbol: str) -> float | None:
        """Newest stored session open. Display only; it does not feed a signal."""

        return self._history_quote(symbol, "open")

    def _history_quote(self, symbol: str, key: str) -> float | None:
        """Newest stored bar field. Display only; it does not feed a signal."""

        for bar in reversed(self._quotes.close_history(symbol)):
            value = _json_number(bar.get(key))
            if value:
                return value
        return None

    def _stored_market_row(self, symbol: str) -> dict[str, Any] | None:
        """Price and liquidity from the last-close book when no live print is in."""

        ticker = str(symbol or "").strip().upper()
        if not is_tasi_main_symbol(ticker) or is_prohibited(ticker):
            return None
        stored = self._quotes.get(ticker) or {}
        try:
            price = float(self._quotes.display_price(ticker) or 0)
        except (TypeError, ValueError):
            return None
        if price <= 0:
            return None
        try:
            volume = float(stored.get("volume") or 0)
        except (TypeError, ValueError):
            volume = 0.0
        try:
            value = float(stored.get("value_traded") or 0)
        except (TypeError, ValueError):
            value = 0.0
        measured = self._quotes.session_change(ticker, price)
        try:
            change = float(measured if measured is not None else stored.get("change_percent") or 0)
        except (TypeError, ValueError):
            change = 0.0
        if value <= 0 and volume > 0:
            value = price * volume
        raw_flow = stored.get("net_flow")
        try:
            net_flow = float(raw_flow) if raw_flow not in (None, "") else None
        except (TypeError, ValueError):
            net_flow = None
        return {
            "symbol": ticker,
            "name": company_name_for(ticker) or stored.get("name") or ticker,
            "sector": sector_for(ticker),
            "last_price": price,
            "price": price,
            "price_change_pct": change,
            "volume": volume,
            "value_traded": value,
            "net_flow": net_flow,
            "low": stored.get("low"),
            "high": stored.get("high"),
            "session_open": stored.get("open"),
            "session_low": stored.get("low"),
            "session_high": stored.get("high"),
            "volume_ratio": stored.get("volume_ratio") or stored.get("liquidity_flow"),
            "inflow": None if net_flow is None else max(net_flow, 0.0),
            "outflow": None if net_flow is None else max(-net_flow, 0.0),
            "live": _session_book_mode(self._quotes, ticker) == "live",
            "quote_mode": _session_book_mode(self._quotes, ticker),
            "under_watch": False,
            "explosive": False,
            "hidden_accumulation": False,
            "block_trades": None,
            "block_side": None,
            "institutional_mfi": None,
            "signal": None,
            **self._ichimoku_fields(ticker, stored),
        }

    def book_symbols(self) -> list[str]:
        return [str(row.get("symbol") or "") for row in self._quotes.snapshot() if row.get("symbol")]

    def book_quote(self, symbol: str) -> Any:
        """Last print as a top-of-book quote when the live ingest store has not seen the symbol."""

        row = self._stored_market_row(symbol)
        if row is None:
            return None
        try:
            price = float(row.get("last_price") or 0)
        except (TypeError, ValueError):
            return None
        if price <= 0:
            return None
        try:
            bid = float(row.get("bid") or 0)
            ask = float(row.get("ask") or 0)
        except (TypeError, ValueError):
            bid = ask = 0.0
        if bid <= 0:
            bid = price
        if ask < bid:
            ask = bid
        stamp = row.get("at")
        try:
            timestamp = datetime.fromisoformat(str(stamp)) if stamp else datetime.now(timezone.utc)
        except ValueError:
            timestamp = datetime.now(timezone.utc)
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=timezone.utc)
        from app.models.quote import Quote

        return Quote(
            symbol=str(row.get("symbol") or symbol).strip().upper(),
            bid=bid,
            ask=ask,
            bid_size=0,
            ask_size=0,
            last_price=price,
            volume=max(float(row.get("volume") or 0), 0.0),
            timestamp=timestamp,
        )

    def sync_screener(self, *, force: bool = False) -> int:
        """Copy the quote book into the screener so the dashboard is not stuck at zero."""

        screener = self._screener
        if screener is None:
            return 0
        now = time.monotonic()
        if not force and self._screener_sync_at and now - self._screener_sync_at < 5.0:
            return 0
        rows = self.market_rows()
        if not rows:
            self.ensure_close_book()
            rows = self.market_rows()
        if not rows:
            return 0
        self._screener_sync_at = now
        tracked: set[str] = set()
        watchlist = self._watchlist
        if watchlist is not None and hasattr(watchlist, "symbols"):
            tracked = {str(symbol).strip().upper() for symbol in watchlist.symbols()}
        applied = 0
        advancing = 0
        declining = 0
        live = False
        for row in rows:
            if not isinstance(row, dict):
                continue
            symbol = str(row.get("symbol") or "").strip().upper()
            price = row.get("price") or row.get("last_price")
            if not symbol or not price:
                continue
            try:
                change = float(
                    row.get("price_change_pct")
                    if row.get("price_change_pct") is not None
                    else row.get("change_percent") or 0
                )
            except (TypeError, ValueError):
                change = 0.0
            if change > 0:
                advancing += 1
            elif change < 0:
                declining += 1
            if row.get("quote_mode") == "live":
                live = True
            payload = {
                "symbol": symbol,
                "name": row.get("name") or symbol,
                "price": price,
                "last_price": price,
                "change_percent": change,
                "volume": row.get("volume") or 0,
                "value": row.get("value_traded") or row.get("value") or 0,
                "liquidity": {
                    "inflow": row.get("inflow") or 0,
                    "outflow": row.get("outflow") or 0,
                    "net_flow": row.get("net_flow") or 0,
                },
            }
            try:
                screener.observe_quote(payload, tracked=symbol in tracked)
            except Exception:
                logger.warning("screener sync failed for %s", symbol, exc_info=True)
                continue
            applied += 1
        index_value = None
        index_change = None
        try:
            from app.services.tasi_index import current_tasi_index

            index = current_tasi_index() or {}
            index_value = index.get("value")
            index_change = index.get("change_percent")
        except Exception:
            logger.warning("screener index pulse skipped", exc_info=True)
        try:
            screener.note_market_pulse(
                index_value=index_value,
                index_change_percent=index_change,
                advancing=advancing,
                declining=declining,
                delayed=not live,
            )
        except Exception:
            logger.warning("screener pulse update failed", exc_info=True)
        return applied

    def market_rows(self) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        in_session = session_phase(now_riyadh()) in {"preopen", "open", "auction"}
        for symbol in self._universe_symbols():
            if is_prohibited(str(symbol)):
                continue
            shown = self._shown_price(symbol) if in_session else None
            tape = self._tapes.get(str(symbol).strip().upper())
            live_print = bool(tape is not None and (tape.snapshot() or {}).get("last_price"))
            if not live_print:
                stored_row = self._stored_market_row(str(symbol))
                if stored_row is not None:
                    if shown is not None:
                        stored_row["last_price"] = shown
                        stored_row["price"] = shown
                    rows.append(stored_row)
                continue
            report = self.radar_report(symbol)
            if not report.get("last_price"):
                continue
            volume = float(report.get("session_volume") or 0)
            value = float(report.get("session_value") or 0)
            change = float(report.get("change_percent") or 0)
            price = float(report.get("last_price") or 0)
            if value <= 0 and price > 0 and volume > 0:
                value = price * volume
            if shown is not None:
                price = shown
            net_flow = float(report.get("net_flow") or 0)
            rows.append(
                {
                    "symbol": symbol,
                    "name": report.get("name") or symbol,
                    "sector": report.get("sector") or sector_for(symbol),
                    "last_price": price,
                    "price": price,
                    "price_change_pct": change,
                    "volume": volume,
                    "value_traded": value,
                    "net_flow": net_flow,
                    "session_vwap": report.get("session_vwap") or report.get("vwap"),
                    "session_open": report.get("session_open"),
                    "session_low": report.get("session_low"),
                    "session_high": report.get("session_high"),
                    "stop_loss": report.get("stop_loss"),
                    "volume_ratio": report.get("volume_ratio"),
                    "bid": report.get("bid"),
                    "ask": report.get("ask"),
                    "inflow": report.get("inflow") or max(float(net_flow), 0.0),
                    "outflow": report.get("outflow") or max(-float(net_flow), 0.0),
                    "mfi": report.get("mfi"),
                    "institutional_mfi": report.get("institutional_mfi"),
                    "retail_mfi": report.get("retail_mfi"),
                    "trap": report.get("trap"),
                    "signal": report.get("signal"),
                    "exit": report.get("exit"),
                    "block_trades": report.get("block_trades"),
                    "ichimoku_trend": report.get("ichimoku_trend"),
                    "ichimoku_signal": report.get("ichimoku_signal"),
                    "ichimoku_position": report.get("ichimoku_position"),
                    "block_side": report.get("block_side"),
                    "live": report.get("quote_mode") == "live",
                    "quote_mode": report.get("quote_mode"),
                    "under_watch": bool(report.get("under_watch")),
                    "watch_flag": report.get("watch_flag"),
                    "explosive": bool(report.get("explosive")),
                    "hidden_accumulation": bool(report.get("hidden_accumulation")),
                }
            )
        return rows

    def session_liquidity_rows(self) -> list[dict[str, Any]]:
        """One turnover print per loaded symbol for the index total.

        The market row's value_traded stays as published. This list only
        fills إجمالي السيولة from the fullest same-session figure already on hand.
        """

        from app.services.session_liquidity import display_session_liquidity

        today = now_riyadh().date().isoformat()
        in_session = session_phase(now_riyadh()) in {"preopen", "open", "auction"}
        rows: list[dict[str, Any]] = []
        for symbol in self._universe_symbols():
            ticker = str(symbol).strip().upper()
            if not is_tasi_main_symbol(ticker) or is_unlisted_symbol(ticker):
                continue
            stored = self._quotes.get(ticker) or {}
            name = company_name_for(ticker) or stored.get("name") or ticker
            sector = sector_for(ticker)
            if is_debt_instrument(ticker, str(name), sector) or "صندوق" in f"{name} {sector}":
                continue
            tape = self._tapes.get(ticker)
            snap = tape.snapshot() if tape is not None else {}
            published = stored.get("value_traded")
            if in_session:
                live_value = snap.get("session_value")
                if _json_number(live_value):
                    published = live_value
            price = _json_number(stored.get("last_price")) or _json_number(snap.get("last_price"))
            live_volume = _json_number(snap.get("session_volume")) if in_session else None
            stored_volume = (
                _json_number(stored.get("volume"))
                if str(stored.get("session_date") or "")[:10] == today
                else None
            )
            volume = live_volume or stored_volume
            share_turnover = price * volume if price and volume and price > 0 and volume > 0 else None
            value = display_session_liquidity(
                book_value=stored.get("value_traded"),
                book_day=stored.get("session_date"),
                tape_value=snap.get("session_value"),
                published=published,
                today=today,
                in_session=in_session,
                share_turnover=share_turnover,
            )
            if value <= 0:
                continue
            rows.append({"symbol": ticker, "name": name, "session_liquidity": value})
        return rows

    def preopen_snapshots(self) -> list[dict[str, Any]]:
        """Level-2 book + quote snapshots for the 09:30–10:00 opening auction scanner."""

        rows: list[dict[str, Any]] = []
        for symbol in self._universe_symbols():
            ticker = str(symbol).strip().upper()
            if not is_tasi_main_symbol(ticker) or is_prohibited(ticker):
                continue
            tape = self._tapes.get(ticker)
            live = tape.snapshot() if tape is not None else {}
            stored = self._quotes.get(ticker) or {}
            session = self._engine.session_snapshot(ticker)
            levels = self._engine.levels_snapshot(ticker)
            bid = live.get("bid") if live.get("bid") is not None else _json_number(levels.bid)
            ask = live.get("ask") if live.get("ask") is not None else _json_number(levels.ask)
            last = (
                live.get("last_price")
                or self._quotes.display_price(ticker)
                or _json_number(session.last_price)
                or _json_number(levels.last_price)
            )
            bid_size = _json_number(levels.bid_size) or (float(tape.bid_size()) if tape is not None else 0) or 0
            ask_size = _json_number(levels.ask_size) or (float(tape.ask_size()) if tape is not None else 0) or 0
            buy_volume = _json_number(session.buy_volume) or 0
            sell_volume = _json_number(session.sell_volume) or 0
            if not any((last, bid, ask, buy_volume, sell_volume, bid_size, ask_size)):
                continue
            rows.append(
                {
                    "symbol": ticker,
                    "name": company_name_for(ticker) or stored.get("name") or ticker,
                    "sector": sector_for(ticker),
                    "last_price": last,
                    "bid": bid,
                    "ask": ask,
                    "bid_size": bid_size or 0,
                    "ask_size": ask_size or 0,
                    "buy_volume": buy_volume or bid_size or 0,
                    "sell_volume": sell_volume or ask_size or 0,
                    "prev_close": stored.get("prev_close") or live.get("prev_close"),
                    "block_trades": live.get("block_trades") or 0,
                    "last_block_value": live.get("last_block_value"),
                    "institutional_inflow": live.get("institutional_inflow"),
                    "institutional_outflow": live.get("institutional_outflow"),
                    "bid_wall": live.get("bid_wall"),
                    "ask_wall": live.get("ask_wall"),
                }
            )
        return rows

    def _liquidity_fields(self, ticker: str, live: dict[str, Any], *, shown: float | None) -> dict[str, Any]:
        """Session liquidity used only when the tape has no explicit block prints.

        The shown price is never replaced here. A tape whose last print disagrees
        with that price does not contribute its ratio or VWAP.
        """

        stored = self._quotes.get(ticker) or {}
        tape_price = live.get("last_price")
        stale = shown is not None and tape_price is not None and not _same_price(tape_price, shown)
        stored_ratio = stored.get("liquidity_flow")
        try:
            session = self._engine.session_snapshot(ticker)
        except Exception:
            session = None
        try:
            levels = self._engine.levels_snapshot(ticker)
        except Exception:
            levels = None
        volume = None if stale else _json_number(live.get("session_volume"))
        if volume is None and session is not None and not stale:
            buy = _json_number(getattr(session, "buy_volume", None)) or 0.0
            sell = _json_number(getattr(session, "sell_volume", None)) or 0.0
            if buy + sell > 0:
                volume = buy + sell
        if not volume:
            volume = _json_number(stored.get("volume"))
        value = None if stale else _json_number(live.get("session_value"))
        if not value:
            value = _json_number(stored.get("value_traded"))
        history = self._quotes.close_history(ticker)
        prior = [bar.get("volume") for bar in history[:-1]][-10:] if history else []
        from app.services.institutional_strategy import volume_profile_average

        profile = volume_profile_average(prior)
        average = float(profile) if profile is not None else None
        net = None
        inflow = None
        outflow = None
        if session is not None and not stale:
            net = _json_number(getattr(session, "net_flow", None))
            inflow = _json_number(getattr(session, "inflow", None))
            outflow = _json_number(getattr(session, "outflow", None))
        if net in (None, 0.0):
            stored_net = _json_number(stored.get("net_flow"))
            if stored_net not in (None, 0.0):
                net = stored_net
        if not inflow:
            inflow = _json_number(stored.get("inflow"))
        if not outflow:
            outflow = _json_number(stored.get("outflow"))
        vwap = None if stale or levels is None else _json_number(getattr(levels, "vwap", None))
        if vwap is None and not stale:
            vwap = _session_vwap(live.get("session_value"), live.get("session_volume"))
        if vwap is None:
            vwap = _session_vwap(value, volume)
        return {
            "volume": volume,
            "session_volume": volume,
            "average_volume": average,
            "avg_volume": average,
            "volume_ratio": None if stale else (live.get("volume_ratio") if live.get("volume_ratio") is not None else stored_ratio),
            "net_flow": net,
            "inflow": inflow,
            "outflow": outflow,
            "session_vwap": vwap,
            "vwap": vwap,
            "session_value": value,
            "value_traded": value,
            "block_trades": live.get("block_trades") if "block_trades" in live else None,
        }

    def smart_money_snapshots(self) -> list[dict[str, Any]]:
        """Block footprints, or a liquidity snapshot when block fields are empty."""

        rows: list[dict[str, Any]] = []
        for symbol in self._universe_symbols():
            ticker = str(symbol).strip().upper()
            if not is_tasi_main_symbol(ticker) or is_prohibited(ticker):
                continue
            tape = self._tapes.get(ticker)
            live = tape.snapshot() if tape is not None else {}
            blocks = int(live.get("block_trades") or 0)
            shown = self._shown_price(ticker)
            stored = self._quotes.get(ticker) or {}
            # A live tape print wins. Until it arrives, keep the session book price
            # the rest of the board is already showing — never the other way around.
            price = shown if shown is not None and shown > 0 else _json_number(stored.get("last_price"))
            if blocks > 0:
                try:
                    levels = self._engine.levels_snapshot(ticker)
                except Exception:
                    continue
                clustered = int(live.get("clustered") or 0)
                row = {
                    "symbol": ticker,
                    "name": company_name_for(ticker) or stored.get("name") or ticker,
                    "sector": sector_for(ticker),
                    "last_price": price,
                    "bid": live.get("bid") if live.get("bid") is not None else _json_number(levels.bid),
                    "ask": live.get("ask") if live.get("ask") is not None else _json_number(levels.ask),
                    "atr": _json_number(getattr(levels, "atr", None)),
                    "session_low": stored.get("low")
                    or live.get("session_low")
                    or _json_number(getattr(levels, "session_low", None)),
                    "block_trades": blocks,
                    "last_block_value": live.get("last_block_value"),
                    "institutional_inflow": live.get("institutional_inflow"),
                    "institutional_outflow": live.get("institutional_outflow"),
                    "retail_inflow": live.get("retail_inflow"),
                    "retail_outflow": live.get("retail_outflow"),
                    "institutional_mfi": live.get("institutional_mfi"),
                    "retail_mfi": live.get("retail_mfi"),
                    "clustered": clustered,
                    "clustered_buys": live.get("clustered_buys") or 0,
                    "clustered_sells": live.get("clustered_sells") or 0,
                    "cluster_run": live.get("cluster_run") or 0,
                    "support": live.get("support"),
                    "near_bid_wall": bool(live.get("near_bid_wall")),
                    "bid_wall": live.get("bid_wall"),
                    "ask_wall": live.get("ask_wall"),
                }
                try:
                    flow = self._liquidity_fields(ticker, live, shown=price)
                except Exception:
                    flow = {}
                for key in (
                    "session_vwap",
                    "vwap",
                    "volume",
                    "session_volume",
                    "average_volume",
                    "avg_volume",
                    "volume_ratio",
                    "inflow",
                    "outflow",
                    "net_flow",
                    "session_value",
                    "value_traded",
                ):
                    if isinstance(flow, dict) and flow.get(key) not in (None, ""):
                        row[key] = flow.get(key)
                rows.append(row)
                continue
            if price is None or price <= 0:
                continue
            fields = self._liquidity_fields(ticker, live, shown=price)
            volume = _json_number(fields.get("volume"))
            baseline = _json_number(fields.get("average_volume"))
            ratio = _json_number(fields.get("volume_ratio"))
            session_multiple = volume / baseline if volume and baseline and baseline > 0 else None
            measurable = any(value is not None and value > 0 for value in (ratio, session_multiple))
            net = _json_number(fields.get("net_flow"))
            flow = net not in (None, 0.0) or _json_number(fields.get("inflow")) or _json_number(fields.get("outflow"))
            if not measurable or not flow or not fields.get("session_vwap"):
                continue
            rows.append(
                {
                    "symbol": ticker,
                    "name": company_name_for(ticker) or stored.get("name") or ticker,
                    "sector": sector_for(ticker),
                    "last_price": price,
                    **fields,
                }
            )
        return rows

    @property
    def under_watch(self) -> UnderWatchService:
        return self._under_watch

    def under_watch_rows(self) -> list[dict[str, Any]]:
        return self._under_watch.snapshot()

    def observe_explosive(self, symbol: str) -> dict[str, Any] | None:
        ticker = str(symbol or "").strip().upper()
        if not ticker or not is_tasi_main_symbol(ticker) or is_prohibited(ticker):
            return None
        payload = self._explosive_snapshot(ticker)
        inputs = inputs_from_snapshot(payload)
        if inputs is None or inputs.price is None:
            return None
        return self._under_watch.observe(
            inputs,
            extra={"name": payload.get("name"), "sector": sector_for(ticker)},
        )

    def scan_explosive_watch(self) -> list[dict[str, Any]]:
        from app.services.tasi_clock import is_tasi_weekday

        if not is_tasi_weekday():
            kept = [str(row.get("symbol") or "") for row in self._under_watch.snapshot() if row.get("symbol")]
            return self._under_watch.retain(kept)

        flagged: list[str] = []
        for symbol in self._universe_symbols():
            row = self.observe_explosive(symbol)
            if row:
                flagged.append(row["symbol"])
        return self._under_watch.retain(flagged)

    def _explosive_snapshot(self, symbol: str) -> dict[str, Any]:
        ticker = symbol.strip().upper()
        stored = self._quotes.get(ticker) or {}
        ranking = self._ranking_row(ticker) or {}
        tape = self._tapes.get(ticker)
        live = tape.snapshot() if tape is not None else {}
        session = self._engine.session_snapshot(ticker)
        levels = self._engine.levels_snapshot(ticker)
        history = self._quotes.close_history(ticker)
        prior = history[:-1] if history else []
        last = live.get("last_price") or self._quotes.display_price(ticker) or _json_number(session.last_price) or ranking.get("last_price")
        return {
            "symbol": ticker,
            "name": company_name_for(ticker) or stored.get("name") or ranking.get("name") or ticker,
            "last_price": last,
            "session_volume": live.get("session_volume") or stored.get("volume") or ranking.get("volume"),
            "volume": stored.get("volume") or live.get("session_volume") or ranking.get("volume"),
            "window_volumes": [bar.get("volume") for bar in prior],
            "prior_closes": [bar.get("close") for bar in prior],
            "minute_volume_ratio": live.get("volume_ratio"),
            "session_high": stored.get("high") or live.get("session_high") or _json_number(getattr(levels, "session_high", None)),
            "session_low": stored.get("low") or live.get("session_low") or _json_number(getattr(levels, "session_low", None)),
            "prev_close": stored.get("prev_close") or live.get("prev_close"),
            "session_open": stored.get("open"),
            "change_percent": stored.get("change_percent") if stored.get("change_percent") is not None else live.get("change_percent"),
            "net_flow": stored.get("net_flow") or _json_number(session.net_flow),
            "inflow": stored.get("inflow") or _json_number(session.inflow),
            "outflow": stored.get("outflow") or _json_number(session.outflow),
            "buy_volume": _json_number(session.buy_volume),
            "sell_volume": _json_number(session.sell_volume),
            "last_side": getattr(session, "last_side", None),
            "bid": live.get("bid") or _json_number(levels.bid),
            "ask": live.get("ask") or _json_number(levels.ask),
            "support": live.get("support") or stored.get("low"),
            "bid_wall": live.get("bid_wall"),
            "near_bid_wall": bool(live.get("near_bid_wall")),
            "clustered_buys": live.get("clustered_buys") or 0,
            "institutional_mfi": live.get("institutional_mfi"),
            "trap": live.get("trap"),
        }

    def _note_scalp_print(self, symbol: str, price: Decimal, timestamp: datetime | None) -> None:
        try:
            from app.services.intraday_scalp import record_feed_print

            record_feed_print(self, symbol, price, timestamp)
        except Exception:
            return

    def scalp_snapshots(self) -> list[dict[str, Any]]:
        """Session prints, range, and the swing book for the intraday scalping scan."""

        from statistics import median

        from app.services.intraday_scalp import wave_threshold

        moment = now_riyadh()
        if session_phase(moment) != "open":
            return []
        day = moment.date().isoformat()
        from app.services.intraday_scalp import SessionSwingBook

        book = getattr(self, "_scalp_swings", None)
        if not isinstance(book, SessionSwingBook):
            book = SessionSwingBook()
            self._scalp_swings = book
        rows: list[dict[str, Any]] = []
        for symbol in self._universe_symbols():
            ticker = str(symbol).strip().upper()
            if not is_tasi_main_symbol(ticker) or is_prohibited(ticker):
                continue
            tape = self._tapes.get(ticker)
            stored = self._quotes.get(ticker) or {}
            try:
                levels = self._engine.levels_snapshot(ticker)
            except Exception:
                levels = None
            atr = _json_number(getattr(levels, "atr", None)) if levels is not None else None
            history = self._quotes.close_history(ticker)
            ranges: list[float] = []
            range_pcts: list[float] = []
            volumes: list[float] = []
            for bar in (history[:-1] if history else [])[-10:]:
                high = _json_number(bar.get("high"))
                low = _json_number(bar.get("low"))
                close = _json_number(bar.get("close"))
                volume = _json_number(bar.get("volume"))
                if high and low and high > low:
                    ranges.append(high - low)
                    if close and close > 0:
                        range_pcts.append((high - low) / close * 100)
                if volume and volume > 0:
                    volumes.append(volume)
            baseline = atr if atr and atr > 0 else (float(median(ranges)) if ranges else None)
            live = tape.snapshot() if tape is not None else {}
            shown = self._shown_price(ticker)
            price = shown if shown is not None and shown > 0 else _json_number(live.get("last_price"))
            if price is None:
                price = _json_number(stored.get("last_price"))
            if price is None or price <= 0:
                continue
            if tape is not None and book.snapshot(ticker, day) is None:
                prints = [float(item) for item in tape.prices if float(item) > 0]
                if prints:
                    book.replay(ticker, prints, threshold=wave_threshold(price, baseline), session_date=day)
            stats = book.snapshot(ticker, day) if book is not None else None
            high = _json_number(stored.get("high")) or _json_number(getattr(levels, "session_high", None)) or price
            low = _json_number(stored.get("low")) or _json_number(getattr(levels, "session_low", None)) or price
            if tape is not None and tape.prices:
                prints = [float(item) for item in tape.prices]
                high = max(high, max(prints))
                low = min(low, min(prints))
            volume = _json_number(live.get("session_volume")) or _json_number(stored.get("volume"))
            value = _json_number(live.get("session_value")) or _json_number(stored.get("value_traded"))
            vwap = _json_number(getattr(levels, "vwap", None)) if levels is not None else None
            if vwap is None:
                vwap = _session_vwap(value, volume)
            closes = [
                close
                for bar in (history or [])
                if (close := _json_number(bar.get("close"))) is not None and close > 0
            ]
            stored_inflow = _json_number(stored.get("inflow"))
            stored_outflow = _json_number(stored.get("outflow"))
            tape_inflow = None
            tape_outflow = None
            if live.get("institutional_inflow") is not None or live.get("retail_inflow") is not None:
                tape_inflow = (_json_number(live.get("institutional_inflow")) or 0.0) + (
                    _json_number(live.get("retail_inflow")) or 0.0
                )
            if live.get("institutional_outflow") is not None or live.get("retail_outflow") is not None:
                tape_outflow = (_json_number(live.get("institutional_outflow")) or 0.0) + (
                    _json_number(live.get("retail_outflow")) or 0.0
                )
            rows.append(
                {
                    "symbol": ticker,
                    "name": company_name_for(ticker) or stored.get("name") or ticker,
                    "sector": sector_for(ticker),
                    "last_price": price,
                    "high": high,
                    "low": low,
                    "atr": baseline,
                    "hist_range_pct": float(median(range_pcts)) if range_pcts else None,
                    "hist_sessions": len(range_pcts),
                    "volume": volume,
                    "average_volume": float(median(volumes)) if volumes else None,
                    "value_traded": value,
                    "vwap": vwap,
                    "prev_close": _json_number(stored.get("prev_close")),
                    "change_percent": _json_number(stored.get("change_percent"))
                    or _json_number(live.get("change_percent")),
                    "inflow": stored_inflow if stored_inflow is not None else tape_inflow,
                    "outflow": stored_outflow if stored_outflow is not None else tape_outflow,
                    "net_flow": _json_number(stored.get("net_flow")),
                    "liquidity_flow": _json_number(stored.get("liquidity_flow")),
                    "institutional_inflow": _json_number(live.get("institutional_inflow")),
                    "retail_inflow": _json_number(live.get("retail_inflow")),
                    "institutional_outflow": _json_number(live.get("institutional_outflow")),
                    "retail_outflow": _json_number(live.get("retail_outflow")),
                    "closes": closes[-40:],
                    "bid": live.get("bid") if live.get("bid") is not None else _json_number(getattr(levels, "bid", None)),
                    "ask": live.get("ask") if live.get("ask") is not None else _json_number(getattr(levels, "ask", None)),
                    **(stats or {}),
                }
            )
        return rows

    def _shown_price(self, symbol: str) -> float | None:
        """Price to display now: today's TickChart print while the session is on, otherwise the completed close."""

        ticker = str(symbol or "").strip().upper()
        if not ticker:
            return None
        in_session = session_phase(now_riyadh()) in {"preopen", "open", "auction"}
        tape = self._tapes.get(ticker)
        live = tape.snapshot() if tape is not None else {}
        today_price = self._quotes.session_last(ticker)
        fallback = None
        if not in_session:
            fallback = self._quotes.display_price(ticker) or self._quotes.price(ticker)
        return _select_shown_price(
            in_session=in_session,
            tape_price=live.get("last_price"),
            today_price=today_price,
            history=self._quotes.close_history(ticker),
            today=now_riyadh().date().isoformat(),
            fallback=fallback,
        )

    def quote_tape(self) -> list[dict[str, Any]]:
        """Lightweight last-quote strip for the top price ticker."""

        rows: list[dict[str, Any]] = []
        for item in self._quotes.snapshot():
            symbol = str(item.get("symbol") or "").strip().upper()
            if not is_tasi_main_symbol(symbol) or is_prohibited(symbol):
                continue
            price = self._shown_price(symbol)
            if price is None:
                try:
                    price = float(self._quotes.display_price(symbol) or 0)
                except (TypeError, ValueError):
                    price = 0.0
            if price <= 0:
                continue
            measured = self._quotes.session_change(symbol, price)
            try:
                change = float(measured if measured is not None else item.get("change_percent") or 0)
            except (TypeError, ValueError):
                change = 0.0
            try:
                net_flow = float(item.get("net_flow") or 0)
            except (TypeError, ValueError):
                net_flow = 0.0
            try:
                volume = float(item.get("volume") or 0)
            except (TypeError, ValueError):
                volume = 0.0
            try:
                value = float(item.get("value_traded") or 0)
            except (TypeError, ValueError):
                value = 0.0
            if value <= 0 and price > 0 and volume > 0:
                value = price * volume
            rows.append(
                {
                    "symbol": symbol,
                    "name": company_name_for(symbol) or symbol,
                    "last_price": price,
                    "price": price,
                    "price_change_pct": change,
                    "volume": volume,
                    "value_traded": value,
                    "net_flow": net_flow,
                    "quote_mode": _session_book_mode(self._quotes, symbol),
                }
            )
        rows.sort(
            key=lambda row: (abs(float(row["net_flow"])), abs(float(row["price_change_pct"]))),
            reverse=True,
        )
        return rows

    def opportunities(self) -> list[dict[str, Any]]:
        if session_phase(now_riyadh()) == "open":
            return self.live_recommendations()
        return self.close_recommendations()

    def live_recommendations(self) -> list[dict[str, Any]]:
        """Intraday entries from live ticks and session flow while TASI is open."""

        now = time.monotonic()
        with self._reco_lock:
            cached = self._live_reco_cache
            if cached and now - cached[0] < 5:
                return _without_prohibited(list(cached[1]))
        rows = [row for row in self._live_opportunities() if _is_live_scalp(row)]
        from app.services.entry_snapshot_store import apply_locked_entries, live_last_index
        from app.services.signals import keep_long_recommendations

        rows = keep_long_recommendations(rows)
        rows = apply_locked_entries(
            rows,
            store=self._entry_store,
            scan_mode="live",
            last_prices=live_last_index(self._quotes, self._tapes),
        )
        rows = _without_prohibited(rows)
        with self._reco_lock:
            self._live_reco_cache = (now, rows)
        return list(rows)

    def close_recommendations(self, *, force: bool = False) -> list[dict[str, Any]]:
        """Scan last close + closing volume.

        After the session is closed, the saved list stays put. Quote-count changes
        must not drop and restore a name. A forced scan is the explicit refresh.
        """

        from app.services.eod_scan import scan_end_of_day

        if session_phase(now_riyadh()) == "open":
            return self.saved_close_recommendations()

        self.ensure_close_book()
        self._ensure_eod_cache_loaded()
        closed = self._close_list_is_pinned()
        day = now_riyadh().date().isoformat()
        with self._reco_lock:
            cached = self._eod_reco_cache
            if not force and cached and cached[1] and self._saved_close_list(cached[0], day, closed):
                pinned = list(cached[1])
                pinned_key = str(cached[0])
            else:
                pinned = None
                pinned_key = ""
        if pinned is not None:
            return _without_prohibited(self._align_saved_closes(pinned, pinned_key))
        rows = scan_end_of_day(self._close_snapshots())
        from app.services.entry_snapshot_store import apply_locked_entries, live_last_index
        from app.services.signals import keep_long_recommendations

        rows = keep_long_recommendations(rows)
        if not rows:
            from app.services.close_board import close_session_board

            rows = close_session_board(self._official_close_rows())
        rows = apply_locked_entries(
            rows,
            store=self._entry_store,
            scan_mode="end_of_day",
            last_prices=live_last_index(self._quotes, self._tapes),
        )
        rows = _without_prohibited(rows)
        key = f"{day}:closed" if closed else self._eod_cache_key()
        with self._reco_lock:
            cached = self._eod_reco_cache
            if not force and cached and cached[1] and self._saved_close_list(cached[0], day, closed):
                pinned = list(cached[1])
                pinned_key = str(cached[0])
            else:
                pinned = None
                pinned_key = ""
                if rows:
                    self._eod_reco_cache = (key, rows)
        if pinned is not None:
            return _without_prohibited(self._align_saved_closes(pinned, pinned_key))
        rows = self._align_saved_closes(rows, key)
        if rows:
            self._save_eod_summary(key, rows)
        return list(rows)

    def _align_saved_closes(self, rows: list[dict[str, Any]], key: str) -> list[dict[str, Any]]:
        """After the close, every recommendation uses the same official close as the followed list.

        A saved row can keep an earlier print, such as the previous session close,
        after the completed close is stored. Membership stays. The close, the
        change, and a plan whose entry was that stale close are rewritten.
        """

        if session_phase(now_riyadh()) in {"preopen", "open", "auction"}:
            return list(rows)
        from app.services.close_board import _plan

        day = now_riyadh().date().isoformat()
        aligned: list[dict[str, Any]] = []
        changed = False
        for raw in rows:
            row = dict(raw)
            symbol = str(row.get("symbol") or "").strip().upper()
            official = self.completed_close(symbol)
            current = _json_number(row.get("close_price") or row.get("last_price"))
            if not symbol or official is None or current is None or abs(float(official) - current) < 0.005:
                aligned.append(row)
                continue
            official_price = round(float(official), 2)
            changed = True
            row["close_price"] = official_price
            row["last_price"] = official_price
            measured = self._quotes.session_change(symbol, official_price)
            if measured is not None:
                row["change_percent"] = round(float(measured), 2)
            entry = _json_number(row.get("entry_price"))
            if entry is not None and abs(entry - current) <= 0.011:
                plan = _plan(official_price)
                if plan is not None:
                    entry_price, target, stop = plan
                    row["entry_price"] = f"{entry_price:.2f}"
                    row["target_price"] = f"{target:.2f}"
                    row["stop_loss"] = f"{stop:.2f}"
                    replace = getattr(self._entry_store, "replace_levels", None)
                    if callable(replace):
                        replace(
                            symbol=symbol,
                            scan_mode="end_of_day",
                            session_date=day,
                            entry_price=entry_price,
                            target_price=target,
                            stop_loss=stop,
                        )
            aligned.append(row)
        if changed and aligned:
            cache_key = key
            with self._reco_lock:
                cached = self._eod_reco_cache
                if cached and cached[1]:
                    cache_key = cache_key or str(cached[0])
                if cache_key:
                    self._eod_reco_cache = (cache_key, aligned)
            if cache_key:
                self._save_eod_summary(cache_key, aligned)
        return aligned

    def _close_list_is_pinned(self) -> bool:
        return session_phase(now_riyadh()) not in {"preopen", "open", "auction"}

    def _saved_close_list(self, key: str, day: str, closed: bool) -> bool:
        """A same-day saved book is final only after the close. Earlier phases still follow the fingerprint."""

        if not closed:
            return str(key) == self._eod_cache_key()
        return str(key).startswith(f"{day}:")

    def _eod_cache_key(self) -> str:
        """Daily summary key. Live quote timestamps do not force another 10-session scan."""

        parts = self._quotes.fingerprint().split(":")
        stable = ":".join(parts[:2]) if len(parts) >= 2 else self._quotes.fingerprint()
        return f"{now_riyadh().date().isoformat()}:{stable}"

    def _eod_summary_path(self) -> Path:
        quote_path = getattr(self._quotes, "_path", None)
        parent = Path(quote_path).parent if quote_path else Path("data")
        return parent / "eod_recommendations.json"

    def _ensure_eod_cache_loaded(self) -> None:
        with self._reco_lock:
            if self._eod_reco_cache is not None:
                return
        self._load_eod_summary()

    def _load_eod_summary(self) -> None:
        path = self._eod_summary_path()
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError, ValueError):
            return
        if not isinstance(raw, dict):
            return
        rows = raw.get("rows")
        key = str(raw.get("fingerprint") or "")
        if not key or not isinstance(rows, list):
            return
        parsed = [row for row in rows if isinstance(row, dict)]
        with self._reco_lock:
            if self._eod_reco_cache is None:
                self._eod_reco_cache = (key, parsed)

    def _save_eod_summary(self, key: str, rows: list[dict[str, Any]]) -> None:
        path = self._eod_summary_path()
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(
                json.dumps({"fingerprint": key, "rows": rows}, ensure_ascii=False),
                encoding="utf-8",
            )
        except OSError:
            logger.warning("could not persist the end-of-day recommendation summary")

    def saved_close_recommendations(self) -> list[dict[str, Any]]:
        """Last saved close book. Does not scan or publish a new close call."""

        from app.services.signals import keep_long_recommendations

        self.ensure_close_book()
        self._ensure_eod_cache_loaded()
        with self._reco_lock:
            cached = self._eod_reco_cache
            rows = list(cached[1]) if cached and cached[1] else []
        return _without_prohibited(keep_long_recommendations(rows))

    def cached_recommendations(self, *, live: bool) -> list[dict[str, Any]] | None:
        from app.services.signals import keep_long_recommendations

        if not live:
            self._ensure_eod_cache_loaded()
        with self._reco_lock:
            if live:
                cached = self._live_reco_cache
                rows = list(cached[1]) if cached else None
            else:
                cached = self._eod_reco_cache
                rows = list(cached[1]) if cached else None
        if rows is None:
            return None
        kept = keep_long_recommendations(rows)
        if live:
            return kept
        return self._align_saved_closes(kept, "")

    def recommendations_stale(self, *, live: bool) -> bool:
        if not live:
            self._ensure_eod_cache_loaded()
        with self._reco_lock:
            if live:
                cached = self._live_reco_cache
                if not cached:
                    return True
                return time.monotonic() - cached[0] >= 5
            cached = self._eod_reco_cache
            if not cached or not cached[1]:
                return True
            day = now_riyadh().date().isoformat()
            if self._saved_close_list(str(cached[0]), day, self._close_list_is_pinned()):
                return False
            return True

    def ensure_close_book(self) -> None:
        """Guarantee a main-market close book exists before scanning (bundled tape)."""

        if not self._quotes.snapshot():
            self._quotes.seed_bundled_tape()

    def import_close_history(self, bars: list[dict[str, Any]]) -> int:
        """Store prior-session closes for the 10-day end-of-day scan."""

        main = [row for row in bars if is_tasi_main_symbol(str(row.get("symbol") or ""))]
        return self._quotes.merge_history(main)

    def _latest_sync_stamp(self, rows: list[dict[str, Any]]) -> str | None:
        latest = self._last_cloud_ingest
        for row in rows:
            stamp = str(row.get("market_time") or row.get("at") or "")
            if stamp and (latest is None or stamp > latest):
                latest = stamp
        return latest

    def refresh_live_session(self, *, force: bool = False, fetcher: Any = None) -> int:
        """Replace the quote book with today's measured prints. Outside the session this is a no-op."""

        if fetcher is None:
            return 0
        phase = session_phase(now_riyadh())
        if phase not in {"preopen", "open", "auction"}:
            return 0
        now = time.monotonic()
        if not force and self._public_quotes_at and now - self._public_quotes_at < _SESSION_POLL_SECONDS:
            return 0
        if not self._session_lock.acquire(blocking=force):
            return 0
        try:
            if not force and self._public_quotes_at and time.monotonic() - self._public_quotes_at < _SESSION_POLL_SECONDS:
                return 0
            load = fetcher
            if load is None:
                from app.services.session_history import fetch_live_session_prints

                load = fetch_live_session_prints
            try:
                quotes = load(self.main_market_symbols() or self._universe_symbols())
            except Exception:
                logger.warning("live session quote refresh failed", exc_info=True)
                return 0
            applied = self._quotes.apply_closes(list(quotes or [])) if quotes else 0
            if applied:
                self._public_quotes_at = time.monotonic()
                self._last_cloud_ingest = datetime.now(timezone.utc).isoformat()
                self._last_cloud_count = max(self._last_cloud_count, applied)
            return applied
        finally:
            self._session_lock.release()

    async def _poll_session_quotes(self) -> None:
        """Keep today's prices moving through the session, at least every 8 seconds."""

        while self._running:
            wait = _SESSION_POLL_SECONDS
            try:
                if session_phase(now_riyadh()) in {"preopen", "open", "auction"}:
                    await asyncio.to_thread(self.refresh_live_session)
                    await asyncio.to_thread(self._refresh_live_alert_gates)
                else:
                    wait = 30.0
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.warning("session quote poll failed", exc_info=True)
            try:
                self.sync_screener()
            except Exception:
                logger.warning("screener sync failed", exc_info=True)
            await asyncio.sleep(wait)

    def schedule_public_quotes(self) -> bool:
        """Start a quote refresh beside the request when a last book is already on hand."""

        if self.local_bridge_mode:
            return True
        if session_phase(now_riyadh()) in {"preopen", "open", "auction"}:
            return True
        if os.environ.get("RIZG_DISABLE_PUBLIC_QUOTES") == "1":
            return True
        if not self._quotes.snapshot():
            return False
        if self._public_quotes_running or not self._public_quotes_due():
            return True
        self._public_quotes_running = True

        def run() -> None:
            try:
                self.ensure_public_quotes(force=True)
            finally:
                self._public_quotes_running = False

        threading.Thread(target=run, name="rizg-public-quotes", daemon=True).start()
        return True

    def _public_quotes_due(self) -> bool:
        if not self._public_quotes_at:
            return True
        phase = session_phase(now_riyadh())
        wait = 4 if phase in {"preopen", "open", "auction"} else (90 if self._quote_cycle_done else 15)
        return time.monotonic() - self._public_quotes_at >= wait

    def ensure_public_quotes(self, *, fetcher: Any = None, force: bool = False) -> int:
        """Fill last price, change, and session value from public daily bars.

        Live TickChart prints still win when they arrive. This path exists so the
        tape, radar, pre-open book, and liquidity boards are not blank or zero
        while the socket is quiet.
        """

        if fetcher is None:
            return 0
        phase = session_phase(now_riyadh())
        open_session = phase in {"preopen", "open", "auction"}
        if fetcher is None and open_session:
            return self.refresh_live_session(force=force)
        now = time.monotonic()
        if not force and fetcher is None and self._public_quotes_at:
            wait = 4 if open_session else (90 if self._quote_cycle_done else 15)
            if now - self._public_quotes_at < wait:
                return 0
        symbols = self.main_market_symbols() or self._universe_symbols()
        if not symbols:
            return 0
        symbols = self._next_quote_window(symbols, 48 if open_session else 30)
        load = fetcher
        if load is None:
            from app.services.session_history import fetch_main_market_closes

            load = fetch_main_market_closes
        try:
            bars, quotes = load(symbols, sessions=24)
        except TypeError:
            bars, quotes = load(symbols)
        except Exception:
            logger.warning("public quote refresh failed; keeping the last-close book", exc_info=True)
            self.ensure_close_book()
            return 0
        if bars:
            self.import_close_history(list(bars))
        shaped: list[dict[str, Any]] = []
        for quote in quotes or []:
            if not isinstance(quote, dict):
                continue
            row = dict(quote)
            try:
                price = float(row.get("last_price") or row.get("price") or row.get("close") or 0)
            except (TypeError, ValueError):
                price = 0.0
            try:
                volume = float(row.get("volume") or 0)
            except (TypeError, ValueError):
                volume = 0.0
            if price > 0 and volume > 0 and not row.get("value_traded"):
                row["value_traded"] = price * volume
            shaped.append(row)
        if not open_session:
            shaped = [row for row in shaped if self._completed_close_replaces(row)]
        applied = self._quotes.apply_closes(shaped) if shaped else 0
        if fetcher is None:
            self._public_quotes_at = time.monotonic()
        if applied == 0 and not self._quotes.snapshot():
            self.ensure_close_book()
        return applied

    def _completed_close_replaces(self, row: dict[str, Any]) -> bool:
        """After the bell, today's official bar replaces the intraday print. An older bar does not."""

        symbol = str(row.get("symbol") or "")
        incoming = row.get("session_date")
        incoming_day = incoming.isoformat()[:10] if hasattr(incoming, "isoformat") else str(incoming or "")[:10]
        stored = self._quotes.get(symbol) or {}
        if stored.get("close_source") != "session":
            return True
        stored_day = str(stored.get("session_date") or "")[:10]
        if len(incoming_day) < 10 or len(stored_day) < 10:
            return not self._quotes.is_session_print(symbol)
        return incoming_day >= stored_day

    def _official_close_rows(self) -> list[dict[str, Any]]:
        rows: list[dict[str, Any]] = []
        for item in self._quotes.snapshot():
            symbol = str(item.get("symbol") or "").strip().upper()
            price = self._quotes.display_price(symbol)
            if not symbol or price is None:
                continue
            copied = dict(item)
            copied["last_price"] = price
            change = self._quotes.session_change(symbol, price)
            if change is not None:
                copied["change_percent"] = change
            rows.append(copied)
        return rows

    def _ensure_ichimoku_history(self, symbol: str) -> None:
        """Fetch one symbol's daily OHLC when the card opens. Cached for hours."""

        ticker = str(symbol or "").strip().upper()
        if not ticker or self.local_bridge_mode or os.environ.get("RIZG_DISABLE_PUBLIC_QUOTES") == "1":
            return
        now = time.monotonic()
        from app.services.ichimoku import history_has_cloud

        ready = history_has_cloud(self._quotes.close_history(ticker))
        stamp = self._ichimoku_at.get(ticker)
        elapsed = None if stamp is None else now - stamp
        if ready and (elapsed is None or elapsed < 6 * 3600):
            if stamp is None:
                self._ichimoku_at[ticker] = now
            return
        if elapsed is not None and elapsed < 15 * 60:
            return
        self._ichimoku_at[ticker] = now
        try:
            from app.services.session_history import fetch_symbol_ohlc

            rows = fetch_symbol_ohlc(ticker)
        except Exception:
            logger.warning("ichimoku history failed for %s", ticker, exc_info=True)
            return
        if rows:
            self._quotes.merge_history(rows, keep_today=False)

    def _ichimoku_fields(self, ticker: str, stored: dict[str, Any]) -> dict[str, Any]:
        from app.services.ichimoku import ichimoku_reading

        today = None
        session_day = stored.get("session_date")
        if session_day and stored.get("open") and stored.get("high") and stored.get("low"):
            today = {
                "date": session_day,
                "open": stored.get("open"),
                "high": stored.get("high"),
                "low": stored.get("low"),
                "close": stored.get("last_price"),
            }
        reading = ichimoku_reading(self.daily_closes(ticker), today)
        if not reading:
            return {"ichimoku_trend": None, "ichimoku_signal": None, "ichimoku_position": None}
        from app.services.ichimoku import publish_cloud

        trend, signal, position = publish_cloud(
            ticker,
            reading["trend"],
            reading["signal"],
            reading["position"],
        )
        return {
            "ichimoku_trend": trend,
            "ichimoku_signal": signal,
            "ichimoku_position": position,
        }

    def _ensure_session_price(self, symbol: str) -> None:
        """Refresh one open-session quote so a watched card is not stuck on yesterday's close."""

        ticker = str(symbol or "").strip().upper()
        if not ticker or self.local_bridge_mode or os.environ.get("RIZG_DISABLE_PUBLIC_QUOTES") == "1":
            return
        phase = session_phase(now_riyadh())
        if phase not in {"preopen", "open", "auction"}:
            return
        today = self._quotes.session_last(ticker)
        now = time.monotonic()
        gap = 45.0 if today is not None else 4.0
        if now - self._symbol_quote_at.get(ticker, 0.0) < gap:
            return
        self._symbol_quote_at[ticker] = now
        try:
            from app.services.session_history import fetch_main_market_closes

            bars, quotes = fetch_main_market_closes([ticker], sessions=5, budget_seconds=8)
        except Exception:
            logger.warning("session quote refresh failed for %s", ticker, exc_info=True)
            return
        if bars:
            self.import_close_history(list(bars))
        if quotes:
            self._quotes.apply_closes(list(quotes))

    def _next_quote_window(self, symbols: list[str], size: int) -> list[str]:
        """Walk the main market in slices so later names are not stuck on an old close."""

        count = len(symbols)
        if count == 0:
            return []
        width = max(1, min(int(size), count))
        start = self._quote_cursor % count
        window = [symbols[(start + offset) % count] for offset in range(width)]
        self._quote_cursor = (start + width) % count
        self._quote_cycle_done = start + width >= count
        return window

    def hydrate_main_market_history(self, *, sessions: int = 10) -> dict[str, Any]:
        """Refresh last close + 10 prior sessions from public daily bars; tape is the fallback."""

        from app.services.session_history import fetch_main_market_closes, listed_main_market_symbols

        self.ensure_close_book()
        if self.local_bridge_mode:
            ready, total = self.close_history_coverage(need=sessions + 1)
            return {"imported": 0, "quotes": 0, "ready": ready, "symbols": total, "skipped": True}
        bars, quotes = fetch_main_market_closes(
            listed_main_market_symbols(),
            sessions=sessions,
            budget_seconds=75,
        )
        imported = self.import_close_history(bars) if bars else 0
        applied = self._quotes.apply_closes(quotes) if quotes else 0
        if quotes:
            from app.services.session_history import save_official_session

            save_official_session(quotes)
        if imported == 0 and applied == 0:
            applied = self._quotes.seed_bundled_tape()
        ready, total = self.close_history_coverage(need=sessions + 1)
        logger.info("TASI main-market close history ready=%s/%s imported=%s quotes=%s", ready, total, imported, applied)
        return {"imported": imported, "quotes": applied, "ready": ready, "symbols": total, "skipped": False}

    def main_market_symbols(self) -> list[str]:
        from app.services.session_history import listed_main_market_symbols

        return listed_main_market_symbols() or [symbol for symbol in self._universe_symbols() if is_tasi_main_symbol(symbol)]

    def close_history_coverage(self, *, need: int = 11) -> tuple[int, int]:
        symbols = self.main_market_symbols()
        ready = sum(1 for symbol in symbols if len(self._quotes.close_history(symbol)) >= need)
        return ready, len(symbols)

    def _daily_atr(self, symbol: str) -> float | None:
        """Wilder ATR(14) over completed sessions in the TickerChart close book."""

        ticker = str(symbol or "").strip().upper()
        if not ticker:
            return None
        now = time.monotonic()
        memo = self._daily_atr_memo.get(ticker)
        if memo is not None and now - memo[0] < 600:
            return memo[1]
        from app.services.daily_atr import wilder_atr

        value = wilder_atr(self._quotes.close_history(ticker), today=now_riyadh().date())
        self._daily_atr_memo[ticker] = (now, value)
        return value

    def daily_closes(self, symbol: str) -> list[dict[str, Any]]:
        """Complete daily OHLC for charts. Reads the candle store; does not write quotes."""

        ticker = _history_ticker(symbol)
        if not ticker:
            return []
        merged: dict[str, dict[str, Any]] = {}
        for row in self._candle_store_bars(ticker):
            bar = _history_bar(row, complete_only=True)
            if bar:
                merged[bar["date"]] = bar
        for row in self._tickerchart_daily_bars(ticker):
            bar = _history_bar(row, complete_only=True)
            if bar:
                merged[bar["date"]] = bar
        for row in self._quotes.close_history(ticker):
            complete = _history_bar(row, complete_only=True)
            if complete:
                merged[complete["date"]] = complete
                continue
            partial = _history_bar(row, complete_only=False)
            if not partial:
                continue
            prior = merged.get(partial["date"])
            if prior and _bar_complete(prior):
                kept = dict(prior)
                if partial.get("volume") is not None:
                    kept["volume"] = partial["volume"]
                merged[partial["date"]] = kept
            else:
                merged[partial["date"]] = partial
        return [merged[day] for day in sorted(merged)]

    def completed_close(self, symbol: str) -> float | None:
        """Newest persisted close on or before the completed session. Does not write quotes."""

        from app.services.tasi_clock import latest_completed_session

        ticker = str(symbol or "").strip().upper()
        if not ticker:
            return None
        cutoff = latest_completed_session().isoformat()
        best_day = ""
        best_price: float | None = None
        for bar in self.daily_closes(ticker):
            day = str(bar.get("date") or "")[:10]
            price = _json_number(bar.get("close"))
            if len(day) < 10 or day > cutoff or price is None or price <= 0:
                continue
            if not best_day or day >= best_day:
                best_day = day
                best_price = float(price)
        quote = self._quotes.get(ticker) or {}
        quote_day = str(quote.get("session_date") or "")[:10]
        quote_price = _json_number(quote.get("last_price") or quote.get("close"))
        if quote_price is not None and quote_price > 0 and quote_day == cutoff:
            return float(quote_price)
        if (
            quote_price is not None
            and quote_price > 0
            and len(quote_day) == 10
            and quote_day <= cutoff
            and quote_day >= best_day
        ):
            return float(quote_price)
        if best_price is not None:
            return best_price
        return self._quotes.official_close(ticker)

    def intraday_closes(self, symbol: str, interval: str) -> list[dict[str, Any]]:
        """Intraday bars from a candle store, if one exists. Never substitutes daily bars."""

        del symbol, interval
        return []

    def _candle_roots(self) -> list[Path]:
        roots: list[Path] = []
        book_path = getattr(self._quotes, "_path", None)
        if book_path is not None:
            roots.append(Path(book_path).resolve().parent)
        roots.append(Path(__file__).resolve().parents[2] / "data")
        roots.append(Path("data").resolve())
        unique: list[Path] = []
        for root in roots:
            if root not in unique:
                unique.append(root)
        return unique

    def _candle_store_bars(self, ticker: str) -> list[dict[str, Any]]:
        for root in self._candle_roots():
            path = root / "ohlc_cache" / f"{ticker}.json"
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            rows = payload.get("bars") if isinstance(payload, dict) else None
            if isinstance(rows, list):
                return [dict(row) for row in rows if isinstance(row, dict)]
        return []

    def _tickerchart_daily_bars(self, ticker: str) -> list[dict[str, Any]]:
        for root in self._candle_roots():
            path = root / "tickchart_daily.json"
            try:
                stamp = path.stat().st_mtime
            except OSError:
                continue
            memo = getattr(self, "_daily_store_memo", None)
            if not isinstance(memo, tuple) or memo[0] != stamp or memo[1] != str(path):
                try:
                    payload = json.loads(path.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                bars = payload.get("bars") if isinstance(payload, dict) else None
                book = bars if isinstance(bars, dict) else {}
                self._daily_store_memo = (stamp, str(path), book)
                memo = self._daily_store_memo
            rows = memo[2].get(ticker) if isinstance(memo[2], dict) else None
            if isinstance(rows, list):
                return [dict(row) for row in rows if isinstance(row, dict)]
        return []

    def hydrate_tickerchart_history(self, root: Path | None = None) -> int:
        """Load completed daily OHLC from the TickerChart FlatFiles; these bars outrank public history."""

        from app.services.uniticker_flatfiles import collect_daily_history

        try:
            bars = collect_daily_history(root)
        except Exception:
            logger.warning("TickerChart daily history read failed", exc_info=True)
            return 0
        if not bars:
            return 0
        applied = self.import_close_history(bars)
        applied += self._fill_history_from_cache()
        self._daily_atr_memo.clear()
        logger.info("TickerChart daily history: %s bars applied from %s rows", applied, len(bars))
        return applied

    def _fill_history_from_cache(self) -> int:
        """Sessions after the last FlatFiles bar come from the on-disk daily cache; TickerChart bars stay."""

        book_path = getattr(self._quotes, "_path", None)
        if book_path is None:
            return 0
        rows: list[dict[str, Any]] = []
        for path in (Path(book_path).parent / "ohlc_cache").glob("*.json"):
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            symbol = str(payload.get("symbol") or path.stem).strip().upper() if isinstance(payload, dict) else ""
            for bar in (payload.get("bars") or []) if symbol else []:
                if isinstance(bar, dict):
                    rows.append({**bar, "symbol": symbol})
        return self.import_close_history(rows) if rows else 0

    async def _hydrate_close_history(self) -> None:
        try:
            await asyncio.to_thread(self.hydrate_main_market_history)
            await asyncio.to_thread(self.close_recommendations)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("TASI close-history hydrate failed", exc_info=True)

    def _live_opportunities(self) -> list[dict[str, Any]]:
        from app.services.institutional_strategy import MIN_REWARD_RATIO, reward_ratio, volume_confirms_entry
        from app.services.signals import is_valid_long_plan, keep_long_recommendations, long_trade_levels

        rows: list[dict[str, Any]] = []
        scanned = 0
        passed = 0
        failed_positive = 0
        for report in (self.radar_report(symbol) for symbol in self._universe_symbols()):
            last = report.get("last_price")
            if not last:
                continue
            scanned += 1
            trap = report.get("trap") or {}
            kind = str(trap.get("kind") or "")
            signal = str(report.get("signal") or "neutral")
            inst = report.get("institutional_mfi")
            bounce = kind in {"silent_accumulation", "hidden_accumulation"} or (
                signal == "entry" and (inst or 50) >= 52
            )
            trap_exit = kind in {"bull_trap", "bear_trap", "silent_distribution"} or signal in {"trap", "exit"}
            entry = bool(report.get("entry") or signal == "entry" or bounce)
            if kind in {"bull_trap", "silent_distribution"}:
                continue
            if not (entry or trap_exit):
                net = report.get("net_flow") or 0
                if net > 0 and failed_positive < 12:
                    failed_positive += 1
                    logger.info(
                        "[entry-scan] live-skip %s net=%s signal=%s buy_ratio=%s mfi=%s vol_ratio=%s reasons=%s",
                        report.get("symbol"),
                        net,
                        signal,
                        report.get("buy_ratio"),
                        inst,
                        report.get("volume_ratio"),
                        list(report.get("reasons") or [])[:3],
                    )
                continue
            if trap_exit and not entry and kind != "bear_trap":
                continue
            history = self._quotes.close_history(str(report.get("symbol") or ""))
            prior_volumes = [bar.get("volume") for bar in history[:-1]][-10:] if history else []
            accumulation = bounce or kind in {"silent_accumulation", "hidden_accumulation"}
            have_profile = any(float(value or 0) > 0 for value in prior_volumes)
            volume_ok = True
            if have_profile or report.get("volume_ratio") is not None:
                volume_ok = volume_confirms_entry(
                    report.get("session_volume"),
                    prior_volumes,
                    buy_volume=report.get("buy_volume"),
                    sell_volume=report.get("sell_volume"),
                    tape_ratio=report.get("volume_ratio"),
                )
            if not volume_ok and not accumulation:
                continue
            passed += 1
            atr = float(report.get("atr") or last * 0.012)
            stored = self._quotes.get(str(report.get("symbol") or "")) or {}
            swing_low = stored.get("low") or report.get("session_low")
            if bounce or kind == "bear_trap":
                signal_type = "ارتداد إيجابي من تجميع صامت 📈"
                signal_kind = "bounce"
                reason = trap.get("label") or "تجميع مؤسسي صامت مع جدار طلب"
                target_mult, stop_mult = 1.4, 1.0
            else:
                signal_type = "استمرار صعود بسيولة مؤسسية 🚀"
                signal_kind = "momentum"
                reason = "تدفق مؤسسي مع تكات صاعدة وعمق سوق داعم"
                target_mult, stop_mult = 1.6, 1.0
            suggested = report.get("suggested_entry")
            entry_price = float(suggested or last)
            target, stop = long_trade_levels(
                entry_price,
                atr=atr,
                target_mult=target_mult,
                stop_mult=stop_mult,
                swing_low=swing_low,
                min_reward=MIN_REWARD_RATIO,
            )
            target_price = float(target)
            stop_price = float(stop)
            if not is_valid_long_plan(entry_price, target_price, stop_price):
                logger.warning(
                    "[entry-scan] skipped inverted long %s entry=%s target=%s stop=%s",
                    report.get("symbol"),
                    entry_price,
                    target_price,
                    stop_price,
                )
                continue
            rr = reward_ratio(entry_price, target_price, stop_price)
            if rr is None or rr < MIN_REWARD_RATIO:
                continue
            if entry and not bounce:
                reasons = report.get("reasons") or []
                if reasons:
                    reason = next(
                        (item for item in reasons if "دخول" in str(item) or "تدفق" in str(item) or "ضغط" in str(item)),
                        reason,
                    )
            score = int(min(94, max(68, float(report.get("score") or 70))))
            if inst:
                score = int(min(94, max(score, inst)))
            rows.append(
                {
                    "symbol": report["symbol"],
                    "name": report.get("name") or report["symbol"],
                    "close_price": float(last),
                    "last_price": float(last),
                    "signal_type": signal_type,
                    "signal_kind": signal_kind,
                    "confidence": f"{score}%",
                    "confidence_score": score,
                    "entry_price": f"{entry_price:.2f}",
                    "target_price": f"{target_price:.2f}",
                    "stop_loss": f"{stop_price:.2f}",
                    "reason": reason,
                    "volume_ratio": report.get("volume_ratio"),
                    "mfi": report.get("institutional_mfi") or report.get("mfi"),
                    "scan_mode": "live",
                    "horizon": "intraday",
                    "entry": bool(report.get("entry")),
                    "entry_rule": "live_scalp",
                }
            )
        rows.sort(key=lambda item: int(item.get("confidence_score") or 0), reverse=True)
        from app.services.signals import keep_long_recommendations

        rows = keep_long_recommendations(rows)
        logger.info(
            "[entry-scan] live-summary scanned=%s passed=%s returned=%s",
            scanned,
            passed,
            min(len(rows), 12),
        )
        return rows[:12]

    def _liquidity_watch(self, *, closed: bool) -> list[dict[str, Any]]:
        from app.services.opportunity_board import liquidity_leaders, watch_recommendation
        from app.services.signals import keep_long_recommendations

        rows = [
            item
            for item in (watch_recommendation(row, closed=closed) for row in liquidity_leaders(self))
            if item is not None
        ]
        return keep_long_recommendations(rows)

    def _close_snapshots(self) -> list[dict[str, Any]]:
        snapshots: list[dict[str, Any]] = []
        quotes = {str(row.get("symbol") or "").upper(): row for row in self._quotes.snapshot()}
        history = self._quotes.history_snapshot()
        ranking = self._ranking_index()
        names = self._company_name_index()
        ordered = self.main_market_symbols() or list(quotes)
        from app.services.tasi_clock import latest_completed_session

        completed_day = latest_completed_session().isoformat()
        for symbol in ordered:
            if not is_tasi_main_symbol(symbol):
                continue
            stored = quotes.get(symbol) or {}
            ranked = ranking.get(symbol) or {}
            tape = self._tapes.get(symbol)
            live = tape.snapshot() if tape is not None else {}
            in_session = session_phase(now_riyadh()) in {"preopen", "open", "auction"}
            ranked_price = _json_number(ranked.get("last_price"))
            if in_session:
                last = live.get("last_price") or self._quotes.display_price(symbol) or ranked_price
            else:
                last = self.completed_close(symbol) or self._quotes.official_close(symbol) or self._quotes.display_price(symbol)
                bars_for_day = self.daily_closes(symbol) or history.get(symbol) or []
                close_day = str(stored.get("session_date") or "")[:10]
                if bars_for_day:
                    stored_day = str(bars_for_day[-1].get("date") or "")[:10]
                    if len(stored_day) == 10 and (len(close_day) < 10 or stored_day > close_day):
                        close_day = stored_day
                stale_close = len(close_day) >= 10 and close_day < completed_day
                # A ranking print may fill a missing close. It must not replace the official close.
                if last is None and ranked_price and stale_close:
                    last = ranked_price
                elif not last:
                    last = ranked_price
            if not last:
                continue
            bars = self.daily_closes(symbol) or history.get(symbol) or []
            closes = [float(bar["close"]) for bar in bars if bar.get("close")]
            volumes = [float(bar.get("volume") or 0) for bar in bars]
            name = stored.get("name") or ranked.get("name") or names.get(symbol) or symbol
            snapshots.append(
                {
                    "symbol": symbol,
                    "name": name,
                    "last_price": last,
                    "close_price": last,
                    "closes": closes,
                    "volumes": volumes,
                    "session_volume": live.get("session_volume") or stored.get("volume") or ranked.get("volume") or 0,
                    "volume": stored.get("volume") or ranked.get("volume") or live.get("session_volume") or 0,
                    "volume_ratio": live.get("volume_ratio"),
                    "change_percent": self._quotes.session_change(symbol, last)
                    or live.get("change_percent")
                    or stored.get("change_percent")
                    or ranked.get("change_percent"),
                    "institutional_mfi": live.get("institutional_mfi"),
                    "mfi": live.get("mfi") or ranked.get("mfi"),
                    "net_flow": stored.get("net_flow") or live.get("net_flow") or 0,
                    "atr": ranked.get("atr"),
                    "prev_close": stored.get("prev_close") or live.get("prev_close"),
                    "session_open": stored.get("open"),
                    "session_high": stored.get("high") or live.get("session_high"),
                    "session_low": stored.get("low") or live.get("session_low"),
                    "liquidity_flow": stored.get("liquidity_flow"),
                    "trap": live.get("trap"),
                    "book_pressure": live.get("book_pressure"),
                    "bid_size": live.get("bid_size"),
                    "ask_size": live.get("ask_size"),
                    "spread": live.get("spread"),
                    "bid_wall": live.get("bid_wall"),
                    "ask_wall": live.get("ask_wall"),
                }
            )
        return snapshots

    def _peer_nets(self) -> list[float]:
        """Unique net-flow ranks used as the relative entry universe."""

        now = time.monotonic()
        cached = self._peer_nets_cache
        if cached and now - cached[0] < 2:
            return list(cached[1])
        by_symbol: dict[str, float] = {}
        for row in self._quotes.snapshot():
            ticker = str(row.get("symbol") or "").strip().upper()
            net = _json_number(row.get("net_flow"))
            if ticker and net:
                by_symbol[ticker] = net
        snapshot_all = getattr(self._engine, "snapshot_all", None)
        sessions = snapshot_all() if callable(snapshot_all) else {}
        for ticker, session in sessions.items():
            net = _json_number(getattr(session, "net_flow", None))
            if net:
                by_symbol[str(ticker)] = float(net)
        nets = list(by_symbol.values())
        self._peer_nets_cache = (now, nets)
        return list(nets)

    def _ranking_index(self) -> dict[str, dict[str, Any]]:
        store = self._ranking
        if store is None or not hasattr(store, "snapshot"):
            return {}
        indexed: dict[str, dict[str, Any]] = {}
        for row in store.snapshot() or []:
            ticker = str(row.get("symbol") or "").strip().upper()
            if ticker:
                indexed[ticker] = dict(row)
        return indexed

    def _company_name_index(self) -> dict[str, str]:
        if self._company_names is not None:
            return self._company_names
        from app.services.shariah import compliance_universe

        names = {
            str(item.get("symbol") or "").strip().upper(): str(item.get("companyNameAr") or item.get("name") or "").strip()
            for item in compliance_universe()
            if item.get("symbol")
        }
        self._company_names = {key: value for key, value in names.items() if key and value}
        return self._company_names

    def _ranking_row(self, symbol: str) -> dict[str, Any] | None:
        store = self._ranking
        if store is None or not hasattr(store, "snapshot"):
            return None
        ticker = symbol.strip().upper()
        for row in store.snapshot() or []:
            if str(row.get("symbol") or "").strip().upper() == ticker:
                return dict(row)
        return None

    def _universe_symbols(self) -> list[str]:
        ordered: list[str] = []
        seen: set[str] = set()
        sources: list[str] = list(self._active_symbols())
        if self._ranking is not None and hasattr(self._ranking, "snapshot"):
            for row in self._ranking.snapshot() or []:
                sources.append(str(row.get("symbol") or ""))
        for row in self._quotes.snapshot():
            sources.append(str(row.get("symbol") or ""))
        for symbol in sources:
            ticker = str(symbol).strip().upper()
            if not ticker or ticker in seen or is_prohibited(ticker):
                continue
            seen.add(ticker)
            ordered.append(ticker)
        return ordered

    def _genuine_buy_notices(self) -> list[dict[str, Any]]:
        """Inflow notices for the real-buy ranking, largest accumulation first."""

        try:
            from app.services.shariah import is_debt_instrument
            from app.services.smart_money import GENUINE_TITLE, arabic_company_name, scan_smart_money
        except Exception:
            return []
        try:
            payload = scan_smart_money(snapshots=self.smart_money_snapshots())
        except Exception:
            return []
        notices: list[dict[str, Any]] = []
        for row in payload.get("data") or []:
            if not row.get("genuine"):
                continue
            symbol = str(row.get("symbol") or "").strip().upper()
            name = arabic_company_name(symbol, row.get("name"))
            sector = str(row.get("sector") or "")
            if not symbol or not name or is_prohibited(symbol) or is_debt_instrument(symbol, name, sector):
                continue
            if str(row.get("signal_kind") or "") == "distribution":
                continue
            net = row.get("net_flow")
            try:
                if net is not None and float(net) < 0:
                    continue
            except (TypeError, ValueError):
                continue
            badge = str(row.get("genuine_badge") or GENUINE_TITLE)
            notices.append(
                {
                    "id": f"inflow-genuine-{symbol}",
                    "kind": "inflow",
                    "symbol": symbol,
                    "name": name,
                    "title": badge,
                    "message": f"{name} ({symbol}) — {GENUINE_TITLE}",
                    "rank": int(row.get("genuine_rank") or len(notices) + 1),
                }
            )
        notices.sort(key=lambda item: int(item.get("rank") or 999))
        return notices[:20]

    def _refresh_live_alert_gates(self) -> None:
        """Advance surge confirmation and watch flags on the session quote cadence."""

        try:
            self.scan_explosive_watch()
        except Exception:
            logger.warning("live watch refresh failed", exc_info=True)
        try:
            self._intraday_surge_notices()
        except Exception:
            logger.warning("live surge refresh failed", exc_info=True)

    def _open_breakout_notices(self) -> list[dict[str, Any]]:
        """Publish a breakout the close rules already accept while the session is still open."""

        if session_phase(now_riyadh()) != "open":
            return []
        if not _quotes_are_fresh(self._quotes.snapshot(), self._last_trade_time):
            return []
        now = time.monotonic()
        cached = getattr(self, "_open_breakout_cache", None)
        if cached and now - cached[0] < 15:
            return list(cached[1])
        try:
            from app.services.eod_scan import scan_end_of_day

            rows = scan_end_of_day(self._close_snapshots())
        except Exception:
            logger.warning("live breakout scan failed", exc_info=True)
            rows = []
        from app.services.close_alert_gate import session_alert_title
        from app.services.intraday_alert import alert_classification_note

        notices: list[dict[str, Any]] = []
        for row in rows:
            raw_title = str(row.get("signal_type") or "")
            if "اختراق" not in raw_title:
                continue
            title = session_alert_title(raw_title)
            symbol = str(row.get("symbol") or "").strip().upper()
            if not symbol:
                continue
            detail = str(row.get("reason") or "")
            entry_price = row.get("entry_price") or row.get("close_price")
            parts = [part for part in (detail, f"الدخول {entry_price}" if entry_price else "") if part]
            notices.append(
                {
                    "id": f"reco-{symbol}-{row.get('signal_kind') or 'entry'}",
                    "kind": "opportunity",
                    "symbol": symbol,
                    "name": row.get("name") or symbol,
                    "title": title,
                    "message": " — ".join(parts) or f"{title} على {row.get('name') or symbol}",
                    "reason": alert_classification_note(raw_title, detail),
                }
            )
        self._open_breakout_cache = (now, notices)
        return notices

    def alerts(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        seen: set[str] = set()
        surged: set[str] = set()
        for notice in self._intraday_surge_notices():
            symbol = str(notice.get("symbol") or "")
            if not symbol or symbol in surged:
                continue
            items.append(notice)
            surged.add(symbol)
        for notice in self._genuine_buy_notices():
            symbol = str(notice.get("symbol") or "")
            if not symbol or symbol in seen:
                continue
            items.append(notice)
            seen.add(symbol)
        for notice in self._open_breakout_notices():
            symbol = str(notice.get("symbol") or "")
            if not symbol or symbol in seen or symbol in surged:
                continue
            items.append(notice)
            seen.add(symbol)
        for row in self.market_rows():
            trap = row.get("trap") or {}
            kind = str(trap.get("kind") or "")
            signal = str(row.get("signal") or "")
            if kind in {"bull_trap", "bear_trap", "silent_distribution"}:
                items.append(
                    {
                        "id": f"trap-{row['symbol']}-{kind}",
                        "kind": "trap",
                        "symbol": row["symbol"],
                        "name": row["name"],
                        "title": "فخ سيولة لحظي",
                        "message": trap.get("label") or "",
                    }
                )
                seen.add(str(row["symbol"]))
                continue
            fallback = fallback_liquidity_exit(row)
            if fallback is not None:
                items.append(fallback)
                seen.add(str(row["symbol"]))
                continue
            if signal == "exit" or row.get("exit"):
                items.append(
                    {
                        "id": f"exit-{row['symbol']}",
                        "kind": "trap",
                        "symbol": row["symbol"],
                        "name": row["name"],
                        "title": "خروج سيولة",
                        "message": f"إشارة خروج على {row['name']} ({row['symbol']})",
                        "last_price": row.get("last_price"),
                        "alert_price": row.get("last_price"),
                    }
                )
                seen.add(str(row["symbol"]))
                continue
            if (signal == "entry" or row.get("entry")) and str(row.get("symbol") or "") not in surged:
                items.append(
                    {
                        "id": f"entry-{row['symbol']}",
                        "kind": "opportunity",
                        "symbol": row["symbol"],
                        "name": row["name"],
                        "title": "فرصة دخول",
                        "message": f"إشارة دخول على {row['name']} ({row['symbol']})",
                    }
                )
                seen.add(str(row["symbol"]))
        for row in self.opportunities():
            symbol = str(row.get("symbol") or "")
            if not symbol or symbol in seen or symbol in surged:
                continue
            raw_title = str(row.get("signal_type") or "توصية دخول")
            from app.services.close_alert_gate import session_alert_title

            title = session_alert_title(raw_title)
            reason = str(row.get("reason") or "")
            entry_price = row.get("entry_price") or row.get("close_price")
            parts = [part for part in (reason, f"الدخول {entry_price}" if entry_price else "") if part]
            from app.services.intraday_alert import alert_classification_note

            note = alert_classification_note(raw_title, reason)
            items.append(
                {
                    "id": f"reco-{symbol}-{row.get('signal_kind') or 'entry'}",
                    "kind": "opportunity",
                    "symbol": symbol,
                    "name": row.get("name") or symbol,
                    "title": title,
                    "message": " — ".join(parts) or f"توصية / فرصة دخول على {row.get('name') or symbol}",
                    **({"reason": note} if note else {}),
                }
            )
            seen.add(symbol)
        for row in self._under_watch.snapshot():
            symbol = str(row.get("symbol") or "")
            if not symbol or symbol in seen:
                continue
            flag = str(row.get("flag") or "تحت المراقبة")
            reason = next((item for item in (row.get("reasons") or []) if item != flag), "")
            from app.services.intraday_alert import alert_classification_note

            items.append(
                {
                    "id": f"watch-{symbol}-{flag}",
                    "kind": "opportunity",
                    "symbol": symbol,
                    "name": row.get("name") or symbol,
                    "title": flag,
                    "message": reason or f"{flag} على {row.get('name') or symbol}",
                    "reason": alert_classification_note(flag, reason),
                }
            )
            seen.add(symbol)
        from app.services.close_alert_gate import gate_alert_notices

        fresh = _quotes_are_fresh(self._quotes.snapshot(), self._last_trade_time)
        return self._alert_clock.stamp_all(gate_alert_notices(_visible_notices(items), quotes_fresh=fresh))

    def _intraday_surge_notices(self) -> list[dict[str, Any]]:
        """Opening-break onset with elevated liquidity. One notice per symbol each session."""

        if session_phase(now_riyadh()) not in {"preopen", "open", "auction"}:
            return []
        from app.services.intraday_alert import classify_intraday_surge

        now = now_riyadh()
        notices: list[dict[str, Any]] = []
        for symbol in self._universe_symbols():
            ticker = str(symbol).strip().upper()
            if not is_tasi_main_symbol(ticker) or is_prohibited(ticker):
                self._surge_gate.release(ticker)
                continue
            quote = self._surge_quote(ticker)
            decision = classify_intraday_surge(quote) if quote is not None else None
            shown = _json_number(quote.get("last_price")) if isinstance(quote, dict) else None
            if shown is None:
                shown = self._shown_price(ticker)
            if decision is None:
                note = self._surge_gate.retrace(ticker, shown, now)
                if note is not None:
                    notices.append(note)
                else:
                    self._surge_gate.release(ticker)
                    self._surge_gate.disarm(ticker)
                continue
            notice = self._surge_gate.consider(decision, now)
            if notice is not None:
                notices.append(notice)
        notices.sort(key=lambda row: (-float(row.get("change_percent") or 0), str(row.get("symbol") or "")))
        return notices

    def _surge_quote(self, ticker: str) -> dict[str, Any] | None:
        """Live print plus a liquidity reading. A stored close never replaces the shown price."""

        shown = self._shown_price(ticker)
        if shown is None or shown <= 0:
            return None
        tape = self._tapes.get(ticker)
        live = tape.snapshot() if tape is not None else {}
        stored = self._quotes.get(ticker) or {}
        change = self._quotes.session_change(ticker, shown)
        if change is None and _same_price(live.get("last_price"), shown):
            change = _json_number(live.get("change_percent"))
        opened = _json_number(stored.get("open"))
        if change is None and opened is not None and opened > 0:
            change = ((shown - opened) / opened) * 100.0
        if change is None:
            previous = _json_number(stored.get("prev_close"))
            session_day = str(stored.get("session_date") or "")[:10]
            if previous and previous > 0 and session_day == now_riyadh().date().isoformat():
                change = ((shown - previous) / previous) * 100.0
        if change is None:
            return None
        try:
            fields = self._liquidity_fields(ticker, live, shown=shown)
        except Exception:
            fields = {}
        quote: dict[str, Any] = {
            "symbol": ticker,
            "name": company_name_for(ticker) or stored.get("name") or ticker,
            "sector": sector_for(ticker),
            "last_price": shown,
            "change_percent": change,
        }
        if isinstance(fields, dict):
            for key in (
                "volume",
                "session_volume",
                "average_volume",
                "avg_volume",
                "volume_ratio",
                "session_vwap",
                "vwap",
            ):
                if fields.get(key) not in (None, ""):
                    quote[key] = fields.get(key)
        tape_price = live.get("last_price")
        tape_matches = tape_price is None or _same_price(tape_price, shown)
        if tape_matches and live.get("volume_ratio") is not None:
            quote["volume_ratio"] = live.get("volume_ratio")
        if opened is not None and opened > 0:
            quote["session_open"] = opened
        try:
            cloud = self._ichimoku_fields(ticker, stored)
        except Exception:
            cloud = {}
        if isinstance(cloud, dict) and cloud.get("ichimoku_trend"):
            quote["ichimoku_trend"] = cloud.get("ichimoku_trend")
        high = _json_number(stored.get("high"))
        if tape_matches:
            live_high = _json_number(live.get("session_high"))
            if live_high is not None and live_high > 0:
                high = live_high
        if high is not None and high > 0:
            quote["session_high"] = high
        low = _json_number(stored.get("low"))
        if tape_matches:
            live_low = _json_number(live.get("session_low"))
            if live_low is not None and live_low > 0 and (low is None or live_low < low):
                low = live_low
        if low is not None and low > 0:
            quote["session_low"] = low
        if tape_matches:
            for key in (
                "inflow",
                "outflow",
                "institutional_inflow",
                "institutional_outflow",
                "retail_inflow",
                "retail_outflow",
            ):
                if live.get(key) not in (None, ""):
                    quote[key] = live.get(key)
        return quote

    def _tape(self, symbol: str) -> SymbolTape:
        ticker = symbol.strip().upper()
        tape = self._tapes.get(ticker)
        day = now_riyadh().date().isoformat()
        if tape is None or (tape.session_day and tape.session_day != day):
            tape = SymbolTape(symbol=ticker, session_day=day)
            self._tapes[ticker] = tape
        return tape

    def _active_symbols(self) -> list[str]:
        ordered: list[str] = []
        seen: set[str] = set()
        sources: list[str] = []
        sources.extend(self._configured_symbols)
        if self._watchlist is not None:
            sources.extend(self._watchlist.symbols())
        sources.extend(DEFAULT_TICKCHART_SYMBOLS)
        try:
            sources.extend(self._manager.subscribed_symbols())
        except Exception:
            pass
        sources.extend(self._subscribed)
        for symbol in sources:
            ticker = str(symbol).strip().upper()
            if not ticker or ticker in seen or is_prohibited(ticker):
                continue
            seen.add(ticker)
            ordered.append(ticker)
        return ordered or ["2222"]

    async def _subscribe_symbol(self, symbol: str) -> None:
        ticker = symbol.strip().upper()
        if is_prohibited(ticker):
            return
        if not ticker or ticker in self._subscribed:
            self._subscribed.add(ticker)
            return
        self._subscribed.add(ticker)
        if not self._running:
            return
        await self._send_subscribe([ticker])

    async def _send_subscribe(self, symbols: list[str]) -> None:
        if not symbols:
            return
        trades_msg = {"action": "subscribe", "symbols": symbols}
        depth_msg = {"action": "subscribe", "symbols": symbols, "levels": self._depth_levels}
        async with self._ws_lock:
            await _ws_send(self._trades_socket, trades_msg)
            await _ws_send(self._depth_socket, depth_msg)

    def _ingestion_allowed(self) -> bool:
        guard = self._guard
        if guard is None:
            return True
        return bool(guard.is_connected)

    def _refresh_api_key(self) -> str:
        key = _resolve_tickchart_key(self._settings)
        if key and key != self._api_key:
            self._api_key = key
            self._rest_paused = False
            self._ws_pause_reason = None
            if self._guard is not None:
                self._guard.mark_plan_active()
        elif key:
            self._api_key = key
        return self._api_key

    def _pause_upstream(self, channel: str, reason: str) -> None:
        self._ws_pause_reason = reason[:180]
        self._feed_mode = "cache"
        logger.warning("TickChart %s paused (%s); serving cached quotes", channel, self._ws_pause_reason)

    async def _supervise_network(self) -> None:
        armed: list[asyncio.Task[None]] = []
        try:
            while self._running:
                guard = self._guard
                if guard is not None:
                    guard.clear_event()
                allowed = self._ingestion_allowed()
                if allowed and not armed:
                    self._refresh_api_key()
                    logger.info("TickChart network feeds armed")
                    armed = self._arm_network_tasks()
                elif not allowed and armed:
                    logger.info("TickChart network feeds halted")
                    await self._cancel_task_list(armed)
                    armed = []
                    self._trades_live = False
                    self._depth_live = False
                    self._feed_mode = "cache"
                if guard is None:
                    await asyncio.sleep(5)
                    continue
                if self._ingestion_allowed() != allowed:
                    continue
                await guard.wait_for_change(5)
        except asyncio.CancelledError:
            await self._cancel_task_list(armed)
            raise

    def _arm_network_tasks(self) -> list[asyncio.Task[None]]:
        tasks: list[asyncio.Task[None]] = []
        if self._api_key:
            tasks.append(asyncio.create_task(self._run_ws(self._trades_ws, "trades"), name="tickchart-trades-ws"))
            tasks.append(asyncio.create_task(self._run_ws(self._depth_ws, "depth"), name="tickchart-depth-ws"))
            if self._rest_url and not self._rest_paused:
                tasks.append(asyncio.create_task(self._run_rest_fallback(), name="tickchart-rest-fallback"))
        tasks.append(asyncio.create_task(self._bootstrap_session(), name="tickchart-session-bootstrap"))
        self._network_tasks = tasks
        return tasks

    async def _cancel_task_list(self, tasks: list[asyncio.Task[None]]) -> None:
        for task in tasks:
            if not task.done():
                task.cancel()
        for task in tasks:
            try:
                await task
            except asyncio.CancelledError:
                pass
            except Exception:
                logger.warning("TickChart network task ended", exc_info=False)

    async def _run_ws(self, url: str, channel: str) -> None:
        delay = _WS_BASE_DELAY
        failures = 0
        while self._running and self._ingestion_allowed():
            if failures >= _WS_MAX_ATTEMPTS:
                self._pause_upstream(channel, self._ws_pause_reason or "retries_exhausted")
                return
            try:
                key = self._refresh_api_key()
                if not key:
                    self._pause_upstream(channel, "missing_api_key")
                    if self._guard is not None:
                        self._guard.mark_plan_inactive("missing_api_key")
                    return
                ws_url = _with_api_key(url, key)
                async with websockets.connect(
                    ws_url,
                    additional_headers=_auth_headers(key),
                    ping_interval=None,
                    close_timeout=5,
                    max_size=2**22,
                ) as ws:
                    failures = 0
                    delay = _WS_BASE_DELAY
                    if channel == "trades":
                        self._trades_socket = ws
                        self._trades_live = True
                    else:
                        self._depth_socket = ws
                        self._depth_live = True
                    self._feed_mode = "websocket"
                    await _ws_send(
                        ws,
                        {
                            "action": "subscribe",
                            "symbols": self._active_symbols()[:60],
                            **({"levels": self._depth_levels} if channel == "depth" else {}),
                        },
                    )
                    logger.info("TickChart %s websocket connected", channel)
                    await self._pump_ws(ws, channel)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if is_terminal_feed_error(exc):
                    reason = str(exc).strip()[:180] or exc.__class__.__name__
                    self._pause_upstream(channel, reason)
                    if self._guard is not None:
                        self._guard.mark_plan_inactive(reason)
                    return
                failures += 1
                logger.warning(
                    "TickChart %s websocket disconnected (%s); attempt %s/%s",
                    channel,
                    exc.__class__.__name__,
                    failures,
                    _WS_MAX_ATTEMPTS,
                )
            finally:
                if channel == "trades":
                    self._trades_live = False
                    self._trades_socket = None
                else:
                    self._depth_live = False
                    self._depth_socket = None
            if not self._running or not self._ingestion_allowed():
                return
            if failures >= _WS_MAX_ATTEMPTS:
                self._pause_upstream(channel, "retries_exhausted")
                return
            await asyncio.sleep(delay)
            delay = min(delay * 2, _WS_MAX_DELAY)

    async def _pump_ws(self, ws: Any, channel: str) -> None:
        ping_at = asyncio.get_running_loop().time() + self._ping_seconds
        while self._running:
            timeout = max(ping_at - asyncio.get_running_loop().time(), 0.1)
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=timeout)
            except TimeoutError:
                await _ws_send(ws, {"action": "ping"})
                ping_at = asyncio.get_running_loop().time() + self._ping_seconds
                continue
            ping_at = asyncio.get_running_loop().time() + self._ping_seconds
            payload = _decode_ws_payload(raw)
            if payload is None:
                continue
            msg_type = str(payload.get("type") or "").lower()
            if msg_type in {"ping", "pong", "connected", "subscribed", "unsubscribed"}:
                continue
            if msg_type == "error":
                message = str(payload.get("message") or payload)
                if text_is_terminal(message):
                    raise RuntimeError(message[:180])
                logger.warning("TickChart %s error: %s", channel, message[:180])
                continue
            await self.ingest_message(payload)

    async def _run_rest_fallback(self) -> None:
        await asyncio.sleep(2)
        while self._running and self._ingestion_allowed() and not self._rest_paused:
            try:
                if self._trades_live and self._depth_live:
                    self._feed_mode = "websocket"
                else:
                    self._feed_mode = "rest"
                if not self._trades_live:
                    for symbol in self._active_symbols()[:12]:
                        if not self._running:
                            break
                        await self._rest_trades(symbol)
                        await asyncio.sleep(0.15)
                if not self._depth_live:
                    for symbol in self._active_symbols()[:12]:
                        if not self._running:
                            break
                        await self._rest_depth(symbol)
                        await asyncio.sleep(0.15)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if is_terminal_feed_error(exc):
                    self._rest_paused = True
                    self._feed_mode = "cache"
                    if self._guard is not None:
                        self._guard.mark_plan_inactive(str(exc)[:180])
                    return
                logger.warning("TickChart REST fallback cycle failed: %s", exc.__class__.__name__)
            if self._rest_paused or not self._ingestion_allowed():
                self._feed_mode = "cache"
                return
            pause = float(self._poll_seconds)
            if session_phase(now_riyadh()) in {"preopen", "open", "auction"}:
                pause = min(pause, 4.0)
            await asyncio.sleep(max(1.0, pause))

    async def _rest_trades(self, symbol: str) -> int:
        payload = await self._get_json(f"/market/trades/{symbol}/", {"limit": 50})
        if not payload:
            return 0
        payload.setdefault("symbol", symbol)
        payload.setdefault("type", "trades_snapshot")
        return await self._ingest_trades_snapshot(payload)

    async def _rest_depth(self, symbol: str) -> int:
        payload = await self._get_json(
            f"/market/depth/{symbol}/",
            {"levels": self._depth_levels},
        )
        if not payload:
            return 0
        payload.setdefault("symbol", symbol)
        payload.setdefault("type", "depth_snapshot")
        return 1 if await self._ingest_depth(payload) else 0

    async def _get_json(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any] | None:
        if not self._rest_url:
            return None
        if self._client is None:
            self._client = httpx.AsyncClient(
                timeout=20.0,
                headers=_auth_headers(self._api_key),
            )
            self._owns_client = True
        url = f"{self._rest_url.rstrip('/')}{path}"
        try:
            response = await self._client.get(
                url,
                params=params,
                headers=_auth_headers(self._api_key),
            )
        except httpx.HTTPError:
            logger.warning("TickChart REST network error for %s", path)
            return None
        if response.status_code in {401, 403} or text_is_terminal(response.text[:400]):
            reason = response.text[:180].strip() or f"HTTP {response.status_code}"
            self._rest_paused = True
            self._feed_mode = "cache"
            logger.warning("TickChart REST halted for %s (%s)", path, reason)
            if self._guard is not None:
                self._guard.mark_plan_inactive(reason)
            return None
        if response.status_code >= 400:
            logger.warning("TickChart REST HTTP %s for %s", response.status_code, path)
            return None
        try:
            payload = response.json()
        except ValueError:
            return None
        if isinstance(payload, dict):
            message = str(payload.get("message") or payload.get("error") or "")
            if text_is_terminal(message):
                self._rest_paused = True
                self._feed_mode = "cache"
                if self._guard is not None:
                    self._guard.mark_plan_inactive(message[:180])
                return None
        return payload if isinstance(payload, dict) else None

    async def _ingest_trades_snapshot(self, payload: dict[str, Any]) -> int:
        events = payload.get("events") or payload.get("ticks") or payload.get("trades") or []
        if not isinstance(events, list):
            return 0
        symbol = str(payload.get("symbol") or "")
        ordered = sorted(events, key=_event_sort_key)
        ingested = 0
        for event in ordered:
            if not isinstance(event, dict):
                continue
            trade = dict(event)
            trade.setdefault("symbol", symbol)
            if await self._ingest_trade(trade):
                ingested += 1
        return ingested

    async def _ingest_trade(self, payload: dict[str, Any]) -> bool:
        parsed = parse_tick(payload)
        if parsed is None:
            return False
        symbol, price, volume, timestamp, dedupe_key = parsed
        if not self._mark_seen(dedupe_key):
            return False
        try:
            result = self._engine.process_trade(symbol, price, volume, timestamp=timestamp)
            printed = self._tape(symbol).observe_print(
                price,
                volume,
                side=result.side,
                block_floor=self._block_floor,
            )
            self._note_scalp_print(symbol, price, timestamp)
            if printed.get("block"):
                self._engine.record_block(symbol, volume, result.side)
            message = self._engine.stream_message(result)
            await self._manager.broadcast(symbol, message.as_json())
            from app.services.tasi_index import publish_cached_index

            await publish_cached_index(self._manager)
            if self._alerts is not None:
                await self._alerts.handle_trade(result)
            self._last_trade_time[symbol] = timestamp.isoformat()
            session_volume = payload.get("session_volume")
            extras = {
                "symbol": symbol,
                "last_price": price,
                "volume": session_volume if session_volume not in (None, "") else volume,
                "value_traded": payload.get("value_traded"),
                "change_percent": payload.get("change_percent"),
                "net_flow": payload.get("net_flow"),
                "prev_close": payload.get("prev_close"),
                "high": payload.get("high"),
                "low": payload.get("low"),
                "open": payload.get("open"),
                "liquidity_flow": payload.get("liquidity_flow"),
            }
            stamp = _live_session_day()
            if stamp is not None:
                extras["session_date"] = stamp
            extras["market_time"] = timestamp
            persist = self._persist_live_quotes()
            if session_volume not in (None, ""):
                self._quotes.apply_closes([extras], accumulate_volume=False, persist=persist)
            else:
                self._quotes.remember(symbol, price, volume=volume, session_date=stamp, market_time=timestamp, persist=persist)
            self.mark_desktop_live()
            self.observe_explosive(symbol)
            return True
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("failed to ingest TickChart tick for %s", symbol)
            return False

    async def _ingest_depth(self, payload: dict[str, Any]) -> bool:
        parsed = parse_depth(payload)
        if parsed is None:
            return False
        symbol = parsed["symbol"]
        try:
            self._engine.observe_market(symbol, parsed)
            tape = self._tape(symbol)
            raw = payload.get("data") if isinstance(payload.get("data"), dict) else payload
            book = raw.get("order_book") if isinstance(raw.get("order_book"), dict) else raw
            tape.observe_book(parse_book_levels(book.get("bids")), parse_book_levels(book.get("asks")))
            if parsed.get("bid") and not tape.bids:
                tape.observe_book(
                    parse_book_levels([{"price": parsed.get("bid"), "quantity": parsed.get("bid_size") or 0}]),
                    parse_book_levels([{"price": parsed.get("ask"), "quantity": parsed.get("ask_size") or 0}]),
                )
            session = self._engine.session_snapshot(symbol)
            if session.last_price is None and parsed.get("bid") and parsed.get("ask"):
                mid = (Decimal(str(parsed["bid"])) + Decimal(str(parsed["ask"]))) / 2
                self._engine.observe_market(symbol, {**parsed, "price": mid})
            snapshot = LiquidityStreamMessage.from_session(
                self._engine.session_snapshot(symbol),
                timestamp=datetime.now(timezone.utc),
                recommendation=self._engine.recommendation_flag(symbol),
            )
            await self._manager.broadcast(symbol, snapshot.as_json())
            return True
        except Exception:
            logger.exception("failed to ingest TickChart depth for %s", symbol)
            return False

    def _mark_seen(self, key: str) -> bool:
        if key in self._seen_set:
            return False
        if len(self._seen) >= _SEEN_LIMIT:
            expired = self._seen.popleft()
            self._seen_set.discard(expired)
        self._seen.append(key)
        self._seen_set.add(key)
        return True


def _session_book_mode(quotes: LastQuoteBook, symbol: str) -> str:
    phase = session_phase(now_riyadh())
    if phase in {"preopen", "open", "auction"} and quotes.is_session_print(symbol):
        return "live"
    if quotes.price(symbol):
        return "last_close"
    return "waiting"


def _without_prohibited(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        row
        for row in rows
        if not is_unlisted_symbol(str(row.get("symbol") or "")) and not is_prohibited(str(row.get("symbol") or ""))
    ]


def _visible_notices(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Drop محرم names and sukuk, bonds, and other debt instruments from alerts."""

    visible: list[dict[str, Any]] = []
    for row in rows:
        symbol = str(row.get("symbol") or "")
        name = str(row.get("name") or "")
        if is_unlisted_symbol(symbol) or is_prohibited(symbol) or is_debt_instrument(symbol, name):
            continue
        visible.append(row)
    return visible


def _is_live_scalp(row: dict[str, Any]) -> bool:
    """A live scalp needs a confirmed entry, a recent print surge, and at least 1:1.5."""

    if not row.get("entry"):
        return False
    surge = _json_number(row.get("volume_ratio"))
    if surge is None or surge < 1.5:
        return False
    from app.services.institutional_strategy import MIN_REWARD_RATIO, reward_ratio

    ratio = reward_ratio(row.get("entry_price"), row.get("target_price"), row.get("stop_loss"))
    return ratio is not None and ratio >= MIN_REWARD_RATIO


def parse_tick(payload: dict[str, Any]) -> tuple[str, Decimal, Decimal, datetime, str] | None:
    """Parse a live print from TickChart or SAHMK trade messages."""

    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    if not isinstance(data, dict):
        return None
    symbol = str(data.get("symbol") or payload.get("symbol") or "").strip().upper()
    if not symbol:
        return None
    price_raw = data.get("price", data.get("last", data.get("last_price", data.get("close"))))
    qty_raw = data.get(
        "quantity",
        data.get("volume", data.get("size", data.get("qty", data.get("trade_quantity")))),
    )
    try:
        price = Decimal(_numeric_text(price_raw))
        volume = Decimal(_numeric_text(qty_raw if qty_raw not in (None, "") else 0))
    except (InvalidOperation, TypeError, ValueError):
        return None
    if price <= 0 or volume < 0:
        return None
    timestamp = _parse_time(
        data.get("event_time") or data.get("timestamp") or data.get("time") or payload.get("updated_at")
    )
    dedupe = (
        data.get("id")
        or data.get("trade_id")
        or f"{symbol}|{data.get('event_time') or timestamp.isoformat()}|{price}|{volume}"
    )
    return symbol, price, volume, timestamp, str(dedupe)


def parse_depth(payload: dict[str, Any]) -> dict[str, Any] | None:
    """Normalize TickChart / SAHMK order-book snapshots for `observe_market`."""

    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    if not isinstance(data, dict):
        return None
    book = data.get("order_book") if isinstance(data.get("order_book"), dict) else data
    symbol = str(data.get("symbol") or payload.get("symbol") or book.get("symbol") or "").strip().upper()
    if not symbol:
        return None
    bids = book.get("bids") if isinstance(book.get("bids"), list) else data.get("bids")
    asks = book.get("asks") if isinstance(book.get("asks"), list) else data.get("asks")
    bid, bid_size = _top_level(bids, book.get("best_bid") or data.get("best_bid") or data.get("bid"))
    ask, ask_size = _top_level(asks, book.get("best_ask") or data.get("best_ask") or data.get("ask"))
    if bid_size is None:
        bid_size = _optional_decimal(
            book.get("bid_size")
            or data.get("bid_size")
            or data.get("total_bid_quantity_top5")
            or data.get("total_bid_quantity")
        )
    if ask_size is None:
        ask_size = _optional_decimal(
            book.get("ask_size")
            or data.get("ask_size")
            or data.get("total_ask_quantity_top5")
            or data.get("total_ask_quantity")
        )
    if bid is None and ask is None:
        return None
    return {
        "symbol": symbol,
        "bid": bid,
        "ask": ask,
        "best_bid": bid,
        "best_ask": ask,
        "bid_size": bid_size,
        "ask_size": ask_size,
        "spread": data.get("spread"),
        "order_book": {
            "bid": bid,
            "ask": ask,
            "bid_size": bid_size,
            "ask_size": ask_size,
        },
    }


def _top_level(levels: Any, fallback: Any) -> tuple[Decimal | None, Decimal | None]:
    price = _optional_decimal(fallback)
    size = None
    if isinstance(levels, list) and levels:
        first = levels[0]
        if isinstance(first, dict):
            price = _optional_decimal(first.get("price") or first.get("p") or first.get("bid") or first.get("ask")) or price
            size = _optional_decimal(first.get("quantity") or first.get("size") or first.get("q") or first.get("volume"))
        elif isinstance(first, (list, tuple)) and first:
            price = _optional_decimal(first[0]) or price
            if len(first) > 1:
                size = _optional_decimal(first[1])
    return price, size


def _optional_decimal(value: Any) -> Decimal | None:
    if value is None or value == "":
        return None
    try:
        number = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        return None
    return number if number.is_finite() else None


def _history_ticker(symbol: str) -> str:
    ticker = str(symbol or "").strip().upper()
    if not ticker or not ticker.replace(".", "").isalnum():
        return ""
    return ticker


def _bar_complete(bar: dict[str, Any]) -> bool:
    return all(_json_number(bar.get(key)) not in (None, 0) and float(bar[key]) > 0 for key in ("open", "high", "low", "close"))


def _history_bar(row: dict[str, Any], *, complete_only: bool) -> dict[str, Any] | None:
    day = str(row.get("date") or row.get("session_date") or "")[:10]
    close = _json_number(row.get("close"))
    if len(day) < 10 or close is None or close <= 0:
        return None
    bar: dict[str, Any] = {"date": day, "close": close}
    volume = _json_number(row.get("volume"))
    if volume is not None and volume > 0:
        bar["volume"] = volume
    for key in ("open", "high", "low"):
        value = _json_number(row.get(key))
        if value is not None and value > 0:
            bar[key] = value
    if complete_only and not _bar_complete(bar):
        return None
    if _bar_complete(bar) and (
        bar["high"] < bar["low"]
        or bar["high"] < max(bar["open"], bar["close"])
        or bar["low"] > min(bar["open"], bar["close"])
    ):
        return None
    return bar


def _json_number(value: Any) -> float | None:
    if value is None:
        return None
    try:
        number = float(_numeric_text(value) if not isinstance(value, (int, float, Decimal)) else value)
    except (TypeError, ValueError):
        return None
    return number if number == number else None


def _levels_exclude_price(price: Any, high: Any, low: Any) -> bool:
    """A session range that does not contain the shown price belongs to another session."""

    try:
        current = float(price)
        top = float(high)
        bottom = float(low)
    except (TypeError, ValueError):
        return False
    if current <= 0 or top <= 0 or bottom <= 0 or top < bottom:
        return False
    return current < bottom or current > top


def _same_price(left: Any, right: Any) -> bool:
    try:
        first = float(left)
        second = float(right)
    except (TypeError, ValueError):
        return False
    if first <= 0 or second <= 0:
        return False
    return abs(first - second) <= max(abs(second) * 0.0001, 0.0001)


def _live_session_day():
    """Today's session date while TASI is in pre-open, open, or auction. Otherwise unset."""

    moment = now_riyadh()
    if session_phase(moment) not in {"preopen", "open", "auction"}:
        return None
    return moment.date()


_QUOTE_FRESH_SECONDS = 90.0


def _quote_moment(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    return None


def _quotes_are_fresh(rows: list[dict[str, Any]], trades: dict[str, str]) -> bool:
    """True when a stored print or a trade carries an exchange time from the last 90 seconds.

    Write time is used only when the book has no exchange time, so a delayed
    poll cannot look live merely because it was saved just now.
    """

    market = [moment for row in rows if (moment := _quote_moment(row.get("market_time"))) is not None]
    traded = [moment for raw in trades.values() if (moment := _quote_moment(raw)) is not None]
    if market or traded:
        latest = max([*market, *traded])
    else:
        written = [moment for row in rows if (moment := _quote_moment(row.get("at"))) is not None]
        if not written:
            return False
        latest = max(written)
    return (datetime.now(timezone.utc) - latest).total_seconds() <= _QUOTE_FRESH_SECONDS


def _select_shown_price(
    *,
    in_session: bool,
    tape_price: Any,
    today_price: Any,
    history: list[dict[str, Any]],
    today: str,
    fallback: Any = None,
) -> float | None:
    """Live tape print, unless that print is an older close. Never a cached close during the session."""

    tape_is_old = _matches_prior_close(tape_price, history, today) and not _same_price(tape_price, today_price)
    if in_session and _json_number(today_price) and (tape_price is None or tape_is_old):
        return _json_number(today_price)
    if in_session and _json_number(tape_price) and not tape_is_old:
        return _json_number(tape_price)
    if in_session:
        return None
    return _json_number(fallback)


def _matches_prior_close(price: Any, history: list[dict[str, Any]], today: str) -> bool:
    """True when this print equals a daily close from before today's session."""

    if price is None:
        return False
    for bar in history:
        if not isinstance(bar, dict):
            continue
        day = str(bar.get("date") or "")[:10]
        if len(day) < 10 or day >= today:
            continue
        if _same_price(bar.get("close"), price):
            return True
    return False


def _session_vwap(value: Any, volume: Any) -> float | None:
    turnover = _json_number(value)
    quantity = _json_number(volume)
    if turnover is None or quantity is None or quantity <= 0 or turnover <= 0:
        return None
    return round(turnover / quantity, 4)


def _numeric_text(value: Any) -> str:
    return str(value).strip().replace(",", "").replace("،", "").replace("%", "")


def _parse_time(value: Any) -> datetime:
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime.now(timezone.utc)


def _event_sort_key(event: Any) -> str:
    if not isinstance(event, dict):
        return ""
    return str(event.get("event_time") or event.get("timestamp") or event.get("time") or "")


def _clean_symbols(values: list[str] | None) -> list[str]:
    return [item.strip().upper() for item in (values or []) if str(item).strip()]


def _auth_headers(api_key: str) -> dict[str, str]:
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    key = str(api_key or "").strip()
    if key:
        headers["Authorization"] = f"Bearer {key}"
        headers["X-API-Key"] = key
    return headers


def _sanitize_rest_url(raw: str | None) -> str:
    url = str(raw or "").strip().rstrip("/")
    if not url:
        return ""
    host = urlsplit(url).netloc.lower()
    if any(blocked in host for blocked in _BLOCKED_REST_HOSTS):
        logger.warning("Ignoring leftover Sahm REST URL; TickChart uses ticks/depth only")
        return ""
    return url


def _resolve_tickchart_key(settings: Settings) -> str:
    for raw in (settings.tickchart_api_key, settings.sahmk_api_key):
        key = str(raw or "").strip()
        if key and key.lower() not in _PLACEHOLDER_KEYS:
            return key
    return ""


def _sahm_quota_snapshot(settings: Settings) -> dict[str, Any]:
    try:
        from app.services.sahm_quota import get_sahm_quota

        return get_sahm_quota(daily_limit=int(getattr(settings, "sahmk_daily_limit", 90) or 90)).snapshot()
    except Exception:
        return {"exhausted": False, "remaining": 0}


def _with_api_key(url: str, api_key: str) -> str:
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    if api_key and "api_key" not in query:
        query["api_key"] = api_key
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def _redact_url(url: str) -> str:
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query, keep_blank_values=True))
    if "api_key" in query:
        query["api_key"] = "***"
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query), parts.fragment))


def _decode_ws_payload(raw: Any) -> dict[str, Any] | None:
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", errors="replace")
    if not isinstance(raw, str) or not raw.strip():
        return None
    try:
        payload = json.loads(raw)
    except ValueError:
        return None
    return payload if isinstance(payload, dict) else None


async def _ws_send(socket: Any, payload: dict[str, Any]) -> None:
    if socket is None:
        return
    try:
        await socket.send(json.dumps(payload))
    except Exception:
        logger.debug("TickChart websocket send skipped", exc_info=True)
