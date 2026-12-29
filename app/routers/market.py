from datetime import datetime, timezone
import asyncio
import logging
import threading

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request

from app.models.schemas import (
    RankingMatrixResponse,
    SectorCompaniesResponse,
    SectorRotationResponse,
    MarketRecommendationsResponse,
    DailySyncStatusResponse,
    SchedulerRunResponse,
    SchedulerStatusResponse,
    DividendsResponse,
)
from app.services.ranking_store import RankingStore
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_unlisted_symbol
from app.services.sector_rotation import SAMPLE_SECTOR_TAPE, SectorRotationEngine, companies_for_sector
from app.services.signals import keep_long_recommendations
from app.services.session_history import overlay_session_closes
from app.services.tasi_clock import now_riyadh, phase_label, session_phase
from app.services.tickchart_integration import warm_public_quotes

router = APIRouter(prefix="/api/v1/market", tags=["market"])
logger = logging.getLogger(__name__)
ANALYSIS_TIMEOUT_SECONDS = 10.0
_analysis_guard = threading.Lock()

_LIVE_MESSAGE = "تم استرجاع أحدث تصنيف حي من تكرتشارت بنجاح"
_CACHED_MESSAGE = "آخر لقطة مالية محفوظة مع أسعار تكرتشارت اللحظية"
_EMPTY_MESSAGE = "لا توجد بيانات تكرتشارت حية حالياً"


@router.get("/ranking-matrix", response_model=RankingMatrixResponse)
async def get_market_ranking_matrix(request: Request) -> RankingMatrixResponse:
    return await _live_rankings_response(request)


@router.get("/news")
async def get_influential_news() -> dict:
    from app.services.market_news import influential_news

    return await asyncio.to_thread(influential_news)


@router.get("/dividends", response_model=DividendsResponse)
async def get_active_dividends(
    request: Request,
    pure_only: bool = Query(default=False, description="الأسهم النقية فقط"),
) -> DividendsResponse:
    """TASI cash dividends from the structured snapshot. Upcoming rows stay first."""

    del request
    from app.services.dividends import calendar_dividends, dividend_book_updated_at

    today = now_riyadh().date()
    rows = calendar_dividends(today=today, pure_only=pure_only)
    return DividendsResponse(
        success=True,
        count=len(rows),
        as_of=today.isoformat(),
        updated_at=dividend_book_updated_at(),
        timezone="Asia/Riyadh",
        hint="الأحقية اليوم أو لاحقاً أولاً بتوقيت الرياض. الصفوف المنتهية في الأرشيف.",
        data=rows,
    )


@router.get("/live-rankings", response_model=RankingMatrixResponse)
async def get_live_rankings_from_db(request: Request) -> RankingMatrixResponse:
    return await _live_rankings_response(request)


@router.get("/sector-rotation", response_model=SectorRotationResponse)
async def get_sector_rotation_analysis(request: Request) -> SectorRotationResponse:
    await warm_public_quotes(getattr(request.app.state, "tickchart", None))
    rows = _tickchart_rows(request)
    source = "TickChart"
    quote_mode = _tape_quote_mode(rows)
    if not rows:
        rows = [dict(item, quote_mode="last_close") for item in SAMPLE_SECTOR_TAPE]
        source = "last_close"
        quote_mode = "last_close"
    payload = SectorRotationEngine(rows).ranked_payload()
    payload["source"] = source
    payload["quote_mode"] = quote_mode
    return SectorRotationResponse.model_validate(payload)


@router.get("/sector-companies/{sector_name}", response_model=SectorCompaniesResponse)
async def get_companies_by_sector(sector_name: str, request: Request) -> SectorCompaniesResponse:
    await warm_public_quotes(getattr(request.app.state, "tickchart", None))
    rows = _tickchart_rows(request)
    payload = companies_for_sector(sector_name, live_rows=rows, tape_only=True)
    return SectorCompaniesResponse.model_validate(payload)


@router.get("/recommendations", response_model=MarketRecommendationsResponse)
async def get_market_recommendations(
    request: Request,
    background_tasks: BackgroundTasks,
    limit: int = Query(12, ge=1, le=50),
    offset: int = Query(0, ge=0),
    refresh: bool = Query(False),
    close_book: bool = Query(False),
) -> MarketRecommendationsResponse:
    phase = session_phase(now_riyadh())
    close_locked = phase == "open"
    live = phase == "open" and not close_book
    feed = getattr(request.app.state, "tickchart", None)
    await warm_public_quotes(feed)
    if close_book and close_locked:
        saved = getattr(feed, "saved_close_recommendations", None) if feed is not None else None
        rows = list(saved()) if callable(saved) else []
        rows = keep_long_recommendations(rows)
        page = rows[offset : offset + limit]
        return MarketRecommendationsResponse(
            success=True,
            count=len(page),
            total=len(rows),
            source="cached" if rows else "fallback",
            scan_mode="end_of_day",
            session_phase=phase,
            session_label=phase_label(phase),
            scan_build="smc-long-1",
            data=page,
        )
    if refresh and not live and not close_locked and feed is not None:
        scanned = await asyncio.to_thread(_forced_close_recommendations, feed)
        rows = keep_long_recommendations(scanned or [])
        page = rows[offset : offset + limit]
        return MarketRecommendationsResponse(
            success=True,
            count=len(page),
            total=len(rows),
            source="TickChart",
            scan_mode="end_of_day",
            session_phase=phase,
            session_label=phase_label(phase),
            scan_build="smc-long-1",
            data=page,
        )
    cached = _cached_recommendation_rows(feed, live=live)
    if cached is not None:
        rows = cached
        source = "cached"
        if feed is not None and getattr(feed, "recommendations_stale", None):
            if feed.recommendations_stale(live=live):
                background_tasks.add_task(_refresh_recommendations, feed, live)
    else:
        try:
            scanned = await asyncio.wait_for(
                asyncio.to_thread(_recommendation_rows_guarded, request, live=live),
                timeout=ANALYSIS_TIMEOUT_SECONDS,
            )
        except asyncio.TimeoutError:
            logger.warning("market recommendations exceeded %.0fs; returning the cached summary", ANALYSIS_TIMEOUT_SECONDS)
            scanned = None
        if scanned is None:
            rows = _cached_recommendation_rows(feed, live=live) or []
            source = "fallback"
        else:
            rows = scanned
            source = "TickChart"
    rows = keep_long_recommendations(rows)
    page = rows[offset : offset + limit]
    return MarketRecommendationsResponse(
        success=True,
        count=len(page),
        total=len(rows),
        source=source,
        scan_mode="live" if live else "end_of_day",
        session_phase=phase,
        session_label=phase_label(phase),
        scan_build="smc-long-1",
        data=page,
    )


@router.post("/ranking-matrix/sync", response_model=RankingMatrixResponse)
async def sync_market_ranking_matrix(request: Request) -> RankingMatrixResponse:
    return await _live_rankings_response(request)


@router.get("/scheduler", response_model=SchedulerStatusResponse)
async def get_tasi_scheduler_status(request: Request) -> SchedulerStatusResponse:
    scheduler = _tasi_scheduler(request)
    return SchedulerStatusResponse.model_validate(scheduler.status())


@router.post("/scheduler/run/{job}", response_model=SchedulerRunResponse)
async def run_tasi_scheduler_job(job: str, request: Request) -> SchedulerRunResponse:
    key = job.strip().lower()
    if key not in {"open", "scan", "close"}:
        raise HTTPException(status_code=422, detail="المهمة يجب أن تكون open أو scan أو close")
    scheduler = _tasi_scheduler(request)
    result = await scheduler.run(key, force=key == "scan")
    return SchedulerRunResponse(success=True, job=key, result=result)


@router.get("/daily-sync", response_model=DailySyncStatusResponse)
async def get_tadawul_daily_sync_status(request: Request) -> DailySyncStatusResponse:
    current = now_riyadh()
    phase = session_phase(current)
    return DailySyncStatusResponse(
        success=True,
        enabled=False,
        running=False,
        timezone="Asia/Riyadh",
        clock=current.isoformat(),
        hour=16,
        minute=0,
        phase=phase,
        phase_label=phase_label(phase),
        as_of=None,
        symbols=0,
        jobs=[],
        last={"disabled": "tickchart_only"},
    )


@router.post("/daily-sync/run", response_model=SchedulerRunResponse)
async def run_tadawul_daily_sync(_request: Request) -> SchedulerRunResponse:
    return SchedulerRunResponse(
        success=True,
        job="daily_close",
        result={"skipped": True, "reason": "tickchart_only"},
    )


def _excluded(symbol: str, name: object = None) -> bool:
    return is_prohibited(symbol) or is_unlisted_symbol(symbol) or is_debt_instrument(symbol, str(name or "") or None)


async def _live_rankings_response(request: Request) -> RankingMatrixResponse:
    await warm_public_quotes(getattr(request.app.state, "tickchart", None))
    store = _ranking_store(request)
    tape = {str(row.get("symbol")): row for row in _tickchart_rows(request)}
    cached = store.snapshot() or []
    rows: list[dict] = []
    for row in cached:
        symbol = str(row.get("symbol") or "").upper()
        if not symbol or _excluded(symbol, row.get("name")):
            continue
        live = tape.get(symbol) or {}
        merged = dict(row)
        merged["name"] = _listed_company_name(symbol, merged.get("name") or live.get("name"))
        if live.get("last_price") is not None:
            merged["last_price"] = live["last_price"]
        if live.get("volume"):
            merged["volume"] = live["volume"]
        rows.append(merged)
    if not rows and tape:
        rows = [
            {
                "symbol": item["symbol"],
                "name": _listed_company_name(str(item.get("symbol") or ""), item.get("name")),
                "last_price": item.get("last_price"),
                "volume": item.get("volume"),
                "matrix_score": 0,
                "category": "تكرتشارت لحظي",
            }
            for item in tape.values()
            if not _excluded(str(item.get("symbol") or ""), item.get("name"))
        ]
    tickerchart_priced = {
        str(symbol).strip().upper() for symbol, item in tape.items() if (item or {}).get("last_price") is not None
    }
    overlay_session_closes(rows, phase=session_phase(now_riyadh()), keep_price=tickerchart_priced)
    synced_at = datetime.now(timezone.utc).isoformat()
    if rows:
        return RankingMatrixResponse(
            success=True,
            message=_LIVE_MESSAGE if tape else _CACHED_MESSAGE,
            source="TickChart" if tape else "cached",
            total_companies=len(rows),
            synced_at=store.synced_at() or synced_at,
            data=rows,
        )
    return RankingMatrixResponse(
        success=True,
        message=_EMPTY_MESSAGE,
        source="TickChart",
        total_companies=0,
        synced_at=synced_at,
        data=[],
    )


def _tickchart_rows(request: Request) -> list[dict]:
    feed = getattr(request.app.state, "tickchart", None)
    if feed is None:
        return []
    merged: dict[str, dict] = {}
    tape = feed.quote_tape() if hasattr(feed, "quote_tape") else []
    for row in tape:
        symbol = str(row.get("symbol") or "").strip().upper()
        if symbol:
            merged[symbol] = dict(row)
    for row in feed.market_rows():
        symbol = str(row.get("symbol") or "").strip().upper()
        if not symbol:
            continue
        current = merged.get(symbol, {})
        updated = dict(current)
        for key, value in row.items():
            if value is None or value == "":
                continue
            if key in {"volume", "value_traded", "net_flow"} and not value and current.get(key):
                continue
            updated[key] = value
        merged[symbol] = updated
    return list(merged.values())


def _tape_quote_mode(rows: list[dict]) -> str:
    if any(str(row.get("quote_mode") or "") == "live" or row.get("live") for row in rows):
        return "live"
    if rows:
        return "last_close"
    return "waiting"


def _cached_recommendation_rows(feed, *, live: bool) -> list[dict] | None:
    if feed is None:
        return None
    lookup = getattr(feed, "cached_recommendations", None)
    if not callable(lookup):
        return None
    rows = lookup(live=live)
    return list(rows) if rows is not None else None


def _forced_close_recommendations(feed) -> list[dict]:
    closer = getattr(feed, "close_recommendations", None)
    if not callable(closer):
        return []
    try:
        rows = closer(force=True)
    except TypeError:
        rows = closer()
    return list(rows) if rows else []


def _refresh_recommendations(feed, live: bool) -> None:
    if live:
        live_scan = getattr(feed, "live_recommendations", None)
        if callable(live_scan):
            live_scan()
        return
    closer = getattr(feed, "close_recommendations", None)
    if callable(closer):
        closer()


def _recommendation_rows_guarded(request: Request, *, live: bool) -> list[dict] | None:
    """Run one analysis at a time. A busy scan returns None so the request can answer immediately."""

    if not _analysis_guard.acquire(blocking=False):
        return None
    try:
        return _recommendation_rows(request, live=live)
    finally:
        _analysis_guard.release()


def _recommendation_rows(request: Request, *, live: bool) -> list[dict]:
    feed = getattr(request.app.state, "tickchart", None)
    if feed is None:
        return []
    if live:
        live_scan = getattr(feed, "live_recommendations", None)
        if callable(live_scan):
            return live_scan()
        opportunities = getattr(feed, "opportunities", None)
        if callable(opportunities):
            return opportunities()
    closer = getattr(feed, "close_recommendations", None)
    if callable(closer):
        return closer()
    opportunities = getattr(feed, "opportunities", None)
    if callable(opportunities):
        return opportunities()
    return []


def _listed_company_name(symbol: str, current: object) -> str:
    ticker = str(symbol or "").strip().upper()
    listed = company_name_for(ticker)
    if listed and listed != ticker:
        return listed
    text = str(current or "").strip()
    if text and text.upper() != ticker:
        return text
    return listed or text or ticker


def _ranking_store(request: Request) -> RankingStore:
    store = getattr(request.app.state, "ranking_store", None)
    if isinstance(store, RankingStore):
        return store
    store = RankingStore()
    request.app.state.ranking_store = store
    return store


def _tasi_scheduler(request: Request):
    scheduler = getattr(request.app.state, "tasi_scheduler", None)
    if scheduler is None:
        raise HTTPException(status_code=503, detail="مجدول تاسي غير مهيأ")
    return scheduler
