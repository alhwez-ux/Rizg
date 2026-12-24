import asyncio
from pathlib import Path
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.core.config import Settings, get_settings
from app.core.database import close_store, init_store
from app.core.logging import configure_logging
from app.core.middleware import RequestContextMiddleware, register_exception_handlers
from app.routers import api_router
from app.services.alerts import AlertService
from app.services.broadcaster import ConnectionManager
from app.services.connection_guard import ConnectionGuard
from app.services.liquidity import LiquidityService
from app.services.liquidity_engine import LiquidityRadarEngine
from app.services.market_data import MarketDataService
from app.services.screener import ScreenerService
from app.services.email_alert_service import EmailAlertService
from app.services.financial_sync import FinancialSyncService
from app.services.financial_sync_service import FinancialSyncService as MarketFinancialSyncService
from app.services.ranking_store import RankingStore
from app.services.telegram_bot import TelegramBot
from app.services.tick_feed import MockTickFeed
from app.services.tickchart_integration import DEFAULT_TICKCHART_SYMBOLS, TickChartFeed, _resolve_tickchart_key
from app.services.tickchart_autosync import TickChartAutoSync
from app.services.tasi_scheduler import TasiMarketScheduler
from app.services.followed import FollowedCompanies
from app.services.watchlist import WatchlistService
from app.services.under_watch import UnderWatchService


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings: Settings = app.state.settings
    store = init_store(settings)
    broadcaster = ConnectionManager()
    broadcaster.bind_loop(asyncio.get_running_loop())
    api_key = _resolve_tickchart_key(settings)
    connection_guard = ConnectionGuard(
        plan_active=bool(api_key),
        plan_reason=None if api_key else "missing_api_key",
    )
    connection_guard.bind_loop(asyncio.get_running_loop())
    broadcaster.bind_presence(connection_guard)
    guard_task = asyncio.create_task(connection_guard.expire_loop(), name="connection-guard")
    liquidity = LiquidityService()
    liquidity_engine = LiquidityRadarEngine()
    telegram = TelegramBot(settings)
    if settings.telegram_enabled:
        await telegram.start()
    alerts = AlertService(
        settings,
        broadcaster,
        telegram=telegram,
    )
    followed = FollowedCompanies()
    watchlist = WatchlistService(
        initial=settings.tickchart_symbols or settings.sahmk_symbols or DEFAULT_TICKCHART_SYMBOLS
    )
    under_watch = UnderWatchService(
        confirm_hits=settings.watch_confirm_hits,
        miss_hits=settings.watch_miss_hits,
        sample_seconds=settings.watch_sample_seconds,
        cooldown_seconds=settings.watch_cooldown_seconds,
    )
    screener = ScreenerService(settings, watchlist, liquidity_engine=liquidity_engine, under_watch=under_watch)
    tickchart = TickChartFeed(
        liquidity_engine,
        broadcaster,
        settings,
        alerts=alerts,
        watchlist=watchlist,
        screener=screener,
        under_watch=under_watch,
    )
    mock_feed = MockTickFeed(liquidity_engine, broadcaster, settings, alerts=alerts)
    tick_feed = tickchart if tickchart.enabled else mock_feed
    tickchart_autosync = TickChartAutoSync(tickchart, settings)
    tickchart.bind_autosync(tickchart_autosync)
    tickchart.bind_connection_guard(connection_guard)
    market_data = MarketDataService(store, liquidity, broadcaster)
    financial_sync = FinancialSyncService(settings)
    ranking_store = RankingStore()
    tickchart.bind_ranking_store(ranking_store)
    email_alerts = EmailAlertService(settings)
    market_financial_sync = MarketFinancialSyncService(
        settings,
        store=ranking_store,
        email_service=email_alerts,
        provider=lambda: [],
        enable_scheduler=False,
    )
    tasi_scheduler = TasiMarketScheduler(
        settings,
        sahm=None,
        telegram=telegram,
        ranking_sync=None,
        watchlist=watchlist,
        tickchart=tickchart,
        enable_scheduler=settings.tasi_scheduler_enabled,
    )
    tasi_scheduler.bind_connection_guard(connection_guard)
    app.state.store = store
    app.state.broadcaster = broadcaster
    app.state.liquidity = liquidity
    app.state.liquidity_engine = liquidity_engine
    app.state.telegram = telegram
    app.state.telegram_alerts = telegram.alerts
    app.state.alerts = alerts
    app.state.watchlist = watchlist
    app.state.followed = followed
    app.state.under_watch = under_watch
    app.state.screener = screener
    app.state.live_feed = None
    app.state.tickchart = tickchart
    app.state.tickchart_autosync = tickchart_autosync
    app.state.tick_feed = tick_feed
    app.state.market_data = market_data
    app.state.sahm = None
    app.state.sahm_analysis = None
    app.state.financial_sync = financial_sync
    app.state.ranking_store = ranking_store
    app.state.market_financial_sync = market_financial_sync
    app.state.sync_service = market_financial_sync
    app.state.email_alerts = email_alerts
    app.state.tasi_scheduler = tasi_scheduler
    app.state.connection_guard = connection_guard
    app.state.tadawul_daily_sync = None

    if tickchart.enabled:
        await tickchart.start()
    bridge_sync_task = None
    daily_close_task = None
    bridge_stop = asyncio.Event()
    if settings.local_bridge_mode:
        from app.services.local_bridge import bind_feed, start_local_bridge_server, sync_external_bridge

        bind_feed(tickchart)
        if not start_local_bridge_server(port=int(settings.local_bridge_port or 4000)):
            bridge_sync_task = asyncio.create_task(
                sync_external_bridge(bridge_stop, port=int(settings.local_bridge_port or 4000)),
                name="local-bridge-sync",
            )
        from app.services.tickchart_daily import run_daily_close_publisher

        daily_close_task = asyncio.create_task(
            run_daily_close_publisher(
                bridge_stop,
                feed=tickchart,
                ohlc_root=Path(__file__).resolve().parents[1] / "data" / "ohlc_cache",
                token=str(settings.tickchart_ingest_token or "").strip(),
            ),
            name="tickchart-daily-close",
        )
    elif tickchart_autosync.enabled:
        await tickchart_autosync.start()
    elif settings.enable_mock_feed and not settings.tickchart_enabled:
        await mock_feed.start()

    tasi_scheduler.bind_loop(asyncio.get_running_loop())
    tasi_scheduler.start()
    from app.services.tasi_index import run_tasi_index_publisher

    index_stop = asyncio.Event()
    if settings.local_bridge_mode:
        from app.services.tasi_index import run_local_bridge_index_publisher

        index_task = asyncio.create_task(run_local_bridge_index_publisher(broadcaster, index_stop), name="tasi-index")
    else:
        index_task = asyncio.create_task(run_tasi_index_publisher(broadcaster, index_stop), name="tasi-index")

    yield

    index_stop.set()
    index_task.cancel()
    try:
        await index_task
    except asyncio.CancelledError:
        pass
    connection_guard.shutdown()
    guard_task.cancel()
    try:
        await guard_task
    except asyncio.CancelledError:
        pass
    tasi_scheduler.shutdown()
    if settings.local_bridge_mode:
        from app.services.local_bridge import stop_local_bridge_server

        bridge_stop.set()
        for task in (bridge_sync_task, daily_close_task):
            if task is None:
                continue
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        stop_local_bridge_server()
    await tickchart_autosync.stop()
    await tickchart.stop()
    await mock_feed.stop()
    await telegram.aclose()
    await broadcaster.close_all()
    await close_store()


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings)
    if settings.local_bridge_mode:
        from app.core.local_only import install_local_only_guard

        install_local_only_guard()

    app = FastAPI(
        title=settings.app_name,
        version=__version__,
        description="Real-time stock liquidity tracking API",
        lifespan=lifespan,
        docs_url="/docs",
        redoc_url="/redoc",
    )
    app.state.settings = settings

    app.add_middleware(RequestContextMiddleware)
    cors_origins = list(settings.cors_origins)
    for origin in (
        "https://rizg.vercel.app",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ):
        if origin not in cors_origins:
            cors_origins.append(origin)
    allow_credentials = "*" not in cors_origins
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=allow_credentials,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    register_exception_handlers(app)
    app.include_router(api_router)
    return app


app = create_app()
