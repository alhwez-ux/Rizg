from typing import Any
import asyncio
import os

from fastapi import APIRouter, File, Header, Request, UploadFile

from app.core.exceptions import InvalidSymbolError, TickChartNotConfiguredError, TickChartUnauthorizedError
from app.models.schemas import (
    TickChartFollowBody,
    TickChartIngestResponse,
    TickChartStatusResponse,
    TickChartUploadText,
)
from app.services.shariah import company_name_for, resolve_listed_company, search_listed_companies
from app.services.session_turnover import published_session_turnover
from app.services.tickchart_autosync import parse_export_text
from app.services.history_fallback import history_day
from app.services.tasi_clock import latest_completed_session, now_riyadh, session_phase
from app.services.tickchart_integration import warm_public_quotes

router = APIRouter(prefix="/api/v1/tickchart", tags=["tickchart"])
_HISTORY_FETCH_TIMEOUT_SECONDS = 10.0


@router.get("/status", response_model=TickChartStatusResponse)
async def tickchart_status(request: Request) -> TickChartStatusResponse:
    feed = getattr(request.app.state, "tickchart", None)
    if feed is None:
        return TickChartStatusResponse(enabled=False, connected=False, symbols=[], mode="cloud")
    payload = feed.status()
    payload.setdefault("mode", "cloud")
    payload["last_sync_source"] = "TickChart" if payload.get("last_sync_at") else None
    payload["history_day"] = history_day(feed)
    from app.services.history_fallback import fallback_status, schedule_history_fallback

    extra = fallback_status()
    if extra.get("history_source"):
        payload["history_source"] = extra.get("history_source")
    if extra.get("history_fallback_at"):
        payload["history_fallback_at"] = extra.get("history_fallback_at")
    schedule_history_fallback(feed)
    phase = session_phase()
    today = now_riyadh().date().isoformat()
    payload["session_phase"] = phase
    payload["session_date"] = today if phase in {"preopen", "open", "auction"} else latest_completed_session().isoformat()
    payload["quotes_fresh"] = bool(payload.get("quotes_fresh"))
    payload["tick_age_sec"] = _tick_age_sec(payload.get("last_sync_at"))
    session_live = phase in {"preopen", "open", "auction"}
    if session_live and (payload.get("quote_mode") == "live" or payload["quotes_fresh"]):
        payload["source_state"] = "live"
        if payload["quotes_fresh"]:
            payload["quote_mode"] = "live"
    elif int(payload.get("last_quotes") or 0) > 0:
        payload["source_state"] = "cached_closed"
        if payload.get("quote_mode") == "live":
            payload["quote_mode"] = "last_close"
    else:
        payload["source_state"] = "awaiting_first_ingest"
    if os.environ.get("RENDER") or os.environ.get("RENDER_SERVICE_ID"):
        payload.pop("autosync_dirs", None)
    return TickChartStatusResponse.model_validate(payload)


@router.get("/closes/{symbol}")
async def tickchart_symbol_closes(symbol: str, request: Request) -> dict[str, Any]:
    feed = getattr(request.app.state, "tickchart", None)
    ticker = str(symbol or "").strip().upper()
    interval = str(request.query_params.get("interval") or "1d").strip().lower() or "1d"
    daily = interval in {"1d", "1day", "d", "daily"}
    if not daily:
        reader = getattr(feed, "intraday_closes", None)
        bars = reader(ticker, interval) if callable(reader) else []
        if not isinstance(bars, list):
            bars = []
        short = len(bars) < 22
        return {
            "success": not short,
            "symbol": ticker,
            "timeframe": interval,
            "interval": interval,
            "shortSeries": short,
            "count": len(bars),
            "bars": bars,
            "reason": None if not short else "intraday_unavailable",
        }
    reader = getattr(feed, "daily_closes", None)
    bars = reader(ticker) if callable(reader) else []
    if not isinstance(bars, list):
        bars = []
    complete = sum(
        1
        for bar in bars
        if isinstance(bar, dict) and all(bar.get(key) for key in ("open", "high", "low", "close"))
    )
    return {
        "success": True,
        "symbol": ticker,
        "timeframe": "daily",
        "interval": "1d",
        "shortSeries": complete < 78,
        "completeCount": complete,
        "count": len(bars),
        "bars": bars,
    }


@router.get("/tape")
async def tickchart_tape(request: Request) -> dict[str, Any]:
    feed = getattr(request.app.state, "tickchart", None)
    await warm_public_quotes(feed)
    rows = feed.quote_tape() if feed is not None else []
    return {"success": True, "source": "TickChart", "count": len(rows), "data": rows}


@router.get("/market")
async def tickchart_market(request: Request) -> dict[str, Any]:
    feed = getattr(request.app.state, "tickchart", None)
    await warm_public_quotes(feed)
    rows = feed.market_rows() if feed is not None else []
    liquidity = feed.session_liquidity_rows() if feed is not None and hasattr(feed, "session_liquidity_rows") else []
    turnover = await asyncio.to_thread(published_session_turnover)
    return {
        "success": True,
        "source": "TickChart",
        "count": len(rows),
        "data": rows,
        "liquidity": liquidity,
        "session_turnover": turnover,
    }


@router.get("/opportunities")
async def tickchart_opportunities(request: Request) -> dict[str, Any]:
    feed = getattr(request.app.state, "tickchart", None)
    rows = feed.opportunities() if feed is not None else []
    return {"success": True, "source": "TickChart", "count": len(rows), "data": rows}


@router.get("/alerts")
async def tickchart_alerts(request: Request) -> dict[str, Any]:
    feed = getattr(request.app.state, "tickchart", None)
    rows = feed.alerts() if feed is not None else []
    return {"success": True, "source": "TickChart", "count": len(rows), "data": rows}


@router.post("/refresh")
async def refresh_tickchart_live(request: Request) -> dict[str, Any]:
    """Pull the latest live ticks or last-close quotes and return the market tape."""

    feed = _require_feed(request)
    puller = getattr(feed, "pull_session", None)
    if callable(puller):
        manual = str(request.query_params.get("manual") or "").strip().lower() in {"1", "true", "yes"}
        payload = await puller(manual=manual)
        payload.setdefault("success", True)
        payload.setdefault("source", "TickChart")
        return payload
    watched = 0
    for symbol in list(getattr(feed, "status", lambda: {})().get("symbols") or []):
        await feed.watch(str(symbol))
        watched += 1
        if hasattr(feed, "hydrate_symbol"):
            await feed.hydrate_symbol(str(symbol))
    rows = feed.market_rows()
    return {
        "success": True,
        "source": "TickChart",
        "watched": watched,
        "count": len(rows),
        "quote_mode": "last_close" if rows else "waiting",
        "last_sync_at": feed.status().get("last_sync_at"),
        "data": rows,
    }


@router.post("/follow")
async def follow_symbol(payload: TickChartFollowBody, request: Request) -> dict[str, Any]:
    resolved = resolve_listed_company(payload.symbol)
    if resolved is None:
        matches = search_listed_companies(payload.symbol, limit=5)
        if matches:
            raise InvalidSymbolError(
                payload.symbol,
                message="عدة شركات تطابق البحث — اختر الرمز أو الاسم الكامل من القائمة",
            )
        raise InvalidSymbolError(payload.symbol)
    ticker, name = resolved
    feed = _require_feed(request)
    watchlist = getattr(request.app.state, "watchlist", None)
    if watchlist is not None:
        watchlist.add(ticker)
    await feed.watch(ticker)
    if hasattr(feed, "hydrate_symbol"):
        await feed.hydrate_symbol(ticker)
    report = feed.radar_report(ticker)
    return {
        "success": True,
        "source": "TickChart",
        "symbol": ticker,
        "name": name or company_name_for(ticker) or ticker,
        "analysis": report,
    }


@router.post("/upload", response_model=TickChartIngestResponse)
async def upload_tickchart_file(
    request: Request,
    file: UploadFile | None = File(default=None),
    x_tickchart_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> TickChartIngestResponse:
    """Ingest a TickChart CSV/JSON snapshot from the browser on any device."""

    feed = _require_feed(request)
    _check_ingest_token(request, x_tickchart_token, authorization)
    filename = file.filename if file is not None else "upload.csv"
    raw = ""
    if file is not None:
        blob = await file.read()
        raw = blob.decode("utf-8-sig", errors="replace")
    else:
        body = await request.json()
        parsed = TickChartUploadText.model_validate(body)
        filename = parsed.filename
        raw = parsed.content
        if parsed.symbol:
            filename = f"{parsed.symbol}_{filename}"
    payloads = parse_export_text(raw, filename or "upload.csv")
    quote_rows = [
        item
        for item in payloads
        if isinstance(item, dict)
        and (
            str(item.get("type") or "").lower() == "quote"
            or (item.get("price") is not None and item.get("symbol") and "bids" not in item)
        )
    ]
    if quote_rows and len(quote_rows) == len(payloads):
        ingested = await feed.ingest_quote_snapshot(quote_rows)
    else:
        ingested = 0
        for item in payloads:
            ingested += await feed.ingest_message(item)
    return TickChartIngestResponse(success=True, ingested=ingested)


@router.post("/ingest", response_model=TickChartIngestResponse)
async def ingest_tickchart_payload(
    request: Request,
    payload: dict[str, Any],
    x_tickchart_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> TickChartIngestResponse:
    """Push ticks or depth from an external TickChart bridge."""

    feed = _require_feed(request)
    _check_ingest_token(request, x_tickchart_token, authorization)
    ingested = await feed.ingest_message(payload)
    return TickChartIngestResponse(success=True, ingested=ingested)


@router.post("/history")
async def import_tickchart_close_history(
    request: Request,
    payload: dict[str, Any] | None = None,
    x_tickchart_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> dict[str, Any]:
    """Import prior TASI main-market daily closes for the 10-session EOD scan."""

    import asyncio
    import logging

    feed = _require_feed(request)
    _check_ingest_token(request, x_tickchart_token, authorization)
    body = payload if isinstance(payload, dict) else {}
    bars = [row for row in (body.get("bars") or []) if isinstance(row, dict)]
    sessions = max(1, min(int(body.get("sessions") or 10), 40))
    quotes_applied = 0
    if body.get("fetch"):
        source = "TickChart"
        try:
            result = await asyncio.wait_for(
                asyncio.to_thread(feed.hydrate_main_market_history, sessions=sessions),
                timeout=_HISTORY_FETCH_TIMEOUT_SECONDS,
            )
            imported = int(result.get("imported") or 0)
            quotes_applied = int(result.get("quotes") or 0)
        except asyncio.TimeoutError:
            logging.getLogger(__name__).warning(
                "close-history fetch exceeded %.0fs; answering with the cached tape",
                _HISTORY_FETCH_TIMEOUT_SECONDS,
            )
            feed.ensure_close_book()
            imported = 0
            source = "fallback"
        imported += _import_bars(feed, bars)
        ready, total = feed.close_history_coverage(need=sessions + 1)
        return {
            "success": True,
            "imported": imported,
            "quotes": quotes_applied,
            "source": source,
            "fallback": source == "fallback",
            "market": "TASI_MAIN",
            "sessions": sessions,
            "symbols": total,
            "ready": ready,
        }
    imported = _import_bars(feed, bars)
    ready, total = feed.close_history_coverage(need=sessions + 1)
    return {
        "success": True,
        "imported": imported,
        "source": "TickChart",
        "market": "TASI_MAIN",
        "sessions": sessions,
        "symbols": total,
        "ready": ready,
    }


def _stamp_ms(value: Any) -> float:
    from datetime import datetime

    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp() * 1000
    except (TypeError, ValueError):
        return 0.0


def _tick_age_sec(value: Any) -> int | None:
    stamp = _stamp_ms(value)
    if stamp <= 0:
        return None
    from datetime import datetime, timezone

    return max(0, int(datetime.now(timezone.utc).timestamp() - stamp / 1000))


def _require_feed(request: Request):
    feed = getattr(request.app.state, "tickchart", None)
    if feed is None or not getattr(feed, "enabled", False):
        raise TickChartNotConfiguredError()
    return feed


def _import_bars(feed: Any, bars: list[dict[str, Any]]) -> int:
    """TickerChart session bars go straight to history, today's included once its close is final."""

    from app.models.screener import is_tasi_main_symbol
    from app.services.last_quotes import TICKERCHART_SOURCE
    from app.services.tasi_clock import latest_completed_session, now_riyadh

    ticker = [row for row in bars if row.get("source") == TICKERCHART_SOURCE]
    public = [row for row in bars if row.get("source") != TICKERCHART_SOURCE]
    imported = feed.import_close_history(public) if public else 0
    merge = getattr(getattr(feed, "_quotes", None), "merge_history", None)
    main = [row for row in ticker if is_tasi_main_symbol(str(row.get("symbol") or ""))]
    if main and callable(merge):
        now = now_riyadh()
        imported += merge(main, keep_today=latest_completed_session(now) < now.date())
    return imported


def _check_ingest_token(
    request: Request,
    header_token: str | None,
    authorization: str | None,
) -> None:
    settings = getattr(request.app.state, "settings", None)
    expected = str(getattr(settings, "tickchart_ingest_token", "") or "").strip()
    if not expected:
        return
    bearer = ""
    if authorization and authorization.lower().startswith("bearer "):
        bearer = authorization[7:].strip()
    provided = (header_token or bearer).strip()
    if provided != expected:
        raise TickChartUnauthorizedError()
