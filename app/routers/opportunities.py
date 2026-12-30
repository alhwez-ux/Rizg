import asyncio

from fastapi import APIRouter, Query, Request

from app.models.schemas import (
    DailyOpportunitiesResponse,
    ExpectedRatiosResponse,
    IntradayScalpResponse,
    OpeningBreakoutResponse,
    WeeklyGiftResponse,
)
from app.services.daily_opportunities import scan_daily_opportunities
from app.services.expected_calibration import learn
from app.services.expected_ratio_store import load_expected_snapshot, save_expected_snapshot
from app.services.expected_ratios import completed_session_changes, scan_expected_ratios
from app.services.shariah import is_debt_instrument, is_prohibited
from app.services.intraday_scalp import scan_intraday_scalps
from app.services.opening_breakout import scan_opening_breakout
from app.services.tasi_clock import now_riyadh, session_phase
from app.services.weekly_gift import EMPTY_MESSAGE, NO_CONSENSUS_MESSAGE, scan_weekly_gift
from app.services.tickchart_integration import warm_public_quotes

router = APIRouter(prefix="/api/v1/opportunities", tags=["opportunities"])


@router.get("/daily", response_model=DailyOpportunitiesResponse)
async def get_daily_opportunities(
    request: Request,
    pure_only: bool = Query(default=False, description="الأسهم النقية فقط"),
) -> DailyOpportunitiesResponse:
    """High-probability intraday longs with a locked entry and at least 1:2 reward."""

    feed = getattr(request.app.state, "tickchart", None)
    await warm_public_quotes(feed)
    recommendations = _cached_recommendations(feed)
    if not recommendations and feed is not None:
        builder = getattr(feed, "close_recommendations", None)
        if callable(builder):
            try:
                built = await asyncio.to_thread(builder)
            except Exception:
                built = None
            if isinstance(built, list) and built:
                recommendations = built
    payload = scan_daily_opportunities(
        feed,
        recommendations=recommendations,
        pure_only=pure_only,
    )
    return DailyOpportunitiesResponse.model_validate(payload)


@router.get("/expected-ratios", response_model=ExpectedRatiosResponse)
async def get_expected_ratios(
    request: Request,
    pure_only: bool = Query(default=False, description="الأسهم النقية فقط"),
) -> ExpectedRatiosResponse:
    """Next-session gain ranking from the last completed close. No live quote fetch."""

    feed = getattr(request.app.state, "tickchart", None)
    previous = load_expected_snapshot()
    payload = scan_expected_ratios(feed, pure_only=False)
    if payload.get("session_phase") in {"closed", "weekend"} and isinstance(previous, dict):
        outcome_day = str(payload.get("session_date") or "")[:10]
        previous_day = str(previous.get("session_date") or "")[:10]
        if previous_day and previous_day != outcome_day:
            symbols = [str(row.get("symbol") or "") for row in previous.get("rows") or [] if isinstance(row, dict)]
            try:
                learn(
                    previous.get("rows") or [],
                    completed_session_changes(feed, symbols, outcome_day),
                    outcome_session=outcome_day,
                )
            except OSError:
                pass
    if payload.get("data"):
        save_expected_snapshot(payload)
    if pure_only:
        payload["data"] = [row for row in payload["data"] if _row_allowed(row, pure_only=True)]
        payload["near"] = [row for row in payload.get("near") or [] if _row_allowed(row, pure_only=True)]
        payload["surprises"] = [row for row in payload.get("surprises") or [] if _row_allowed(row, pure_only=True)]
        payload["count"] = len(payload["data"])
    else:
        payload["data"] = [row for row in payload["data"] if _row_allowed(row, pure_only=False)]
        payload["near"] = [row for row in payload.get("near") or [] if _row_allowed(row, pure_only=False)]
        payload["surprises"] = [row for row in payload.get("surprises") or [] if _row_allowed(row, pure_only=False)]
        payload["count"] = len(payload["data"])
    return ExpectedRatiosResponse.model_validate(payload)


@router.post("/expected-ratios/scan", response_model=ExpectedRatiosResponse)
async def scan_expected_ratio_snapshots(
    request: Request,
    pure_only: bool = Query(default=False, description="الأسهم النقية فقط"),
) -> ExpectedRatiosResponse:
    """Score a read-only completed-session book. The live quote map is not written."""

    try:
        body = await request.json()
    except Exception:
        body = None
    snapshots = body.get("snapshots") if isinstance(body, dict) else None
    rows = [row for row in snapshots or [] if isinstance(row, dict)]
    payload = scan_expected_ratios(None, snapshots=rows, pure_only=False)
    if payload.get("data"):
        save_expected_snapshot(payload)
    if pure_only:
        payload["data"] = [row for row in payload["data"] if _row_allowed(row, pure_only=True)]
        payload["near"] = [row for row in payload.get("near") or [] if _row_allowed(row, pure_only=True)]
        payload["surprises"] = [row for row in payload.get("surprises") or [] if _row_allowed(row, pure_only=True)]
        payload["count"] = len(payload["data"])
    else:
        payload["data"] = [row for row in payload["data"] if _row_allowed(row, pure_only=False)]
        payload["near"] = [row for row in payload.get("near") or [] if _row_allowed(row, pure_only=False)]
        payload["surprises"] = [row for row in payload.get("surprises") or [] if _row_allowed(row, pure_only=False)]
        payload["count"] = len(payload["data"])
    return ExpectedRatiosResponse.model_validate(payload)


@router.get("/weekly-gift", response_model=WeeklyGiftResponse)
async def get_weekly_gift(
    request: Request,
    pure_only: bool = Query(default=False, description="الأسهم النقية فقط"),
    min_consensus: int = Query(default=4, ge=3, le=6, description="حد الإجماع لنشر هدية المنصة"),
) -> WeeklyGiftResponse:
    """Next-session picks from the last completed close. A weak name stays on the watchlist."""

    feed = getattr(request.app.state, "tickchart", None)
    payload = scan_weekly_gift(feed, pure_only=pure_only, consensus_min=min_consensus)
    return WeeklyGiftResponse.model_validate(_gift_payload(payload, pure_only=pure_only))


@router.post("/weekly-gift/scan", response_model=WeeklyGiftResponse)
async def scan_weekly_gift_snapshots(
    request: Request,
    pure_only: bool = Query(default=False, description="الأسهم النقية فقط"),
    min_consensus: int = Query(default=4, ge=3, le=6, description="حد الإجماع لنشر هدية المنصة"),
) -> WeeklyGiftResponse:
    """Score a read-only close book. The live quote map is not written."""

    try:
        body = await request.json()
    except Exception:
        body = None
    snapshots = body.get("snapshots") if isinstance(body, dict) else None
    rows = [row for row in snapshots or [] if isinstance(row, dict)]
    payload = scan_weekly_gift(None, snapshots=rows, pure_only=pure_only, consensus_min=min_consensus)
    return WeeklyGiftResponse.model_validate(_gift_payload(payload, pure_only=pure_only))


def _gift_payload(payload: dict, *, pure_only: bool) -> dict:
    picks = [row for row in payload.get("picks") or [] if isinstance(row, dict) and _row_allowed(row, pure_only=pure_only)]
    payload["picks"] = picks
    payload["pick"] = picks[0] if picks else None
    watch = payload.get("watch")
    payload["watch"] = watch if isinstance(watch, dict) and _row_allowed(watch, pure_only=pure_only) else None
    if picks:
        payload["message"] = ""
        payload["watch"] = None
    elif payload["watch"]:
        payload["message"] = payload.get("message") or NO_CONSENSUS_MESSAGE
    else:
        payload["message"] = payload.get("message") or EMPTY_MESSAGE
    return payload


@router.get("/opening-breakout", response_model=OpeningBreakoutResponse)
async def get_opening_breakout(
    request: Request,
    pure_only: bool = Query(default=False, description="الأسهم النقية فقط"),
) -> OpeningBreakoutResponse:
    """Opening-window status for the saved forecast. Reads the tape already in memory."""

    feed = getattr(request.app.state, "tickchart", None)
    payload = scan_opening_breakout(feed, pure_only=pure_only)
    return OpeningBreakoutResponse.model_validate(payload)


@router.get("/intraday-scalps", response_model=IntradayScalpResponse)
async def get_intraday_scalps(
    request: Request,
    pure_only: bool = Query(default=False, description="الأسهم النقية فقط"),
) -> IntradayScalpResponse:
    """Intraday names with repeatable swings. Prohibited symbols are never scored."""

    feed = getattr(request.app.state, "tickchart", None)
    await warm_public_quotes(feed)
    payload = scan_intraday_scalps(feed, pure_only=pure_only)
    return IntradayScalpResponse.model_validate(payload)


def _row_allowed(row: dict, *, pure_only: bool) -> bool:
    symbol = str(row.get("symbol") or "")
    if is_prohibited(symbol) or is_debt_instrument(symbol, str(row.get("name") or "")):
        return False
    if pure_only and row.get("shariah_status") != "PURE":
        return False
    return True


def _cached_recommendations(feed: object) -> list[dict] | None:
    cached = getattr(feed, "cached_recommendations", None)
    if not callable(cached):
        return None
    live = session_phase(now_riyadh()) == "open"
    try:
        rows = cached(live=live)
    except TypeError:
        rows = cached()
    except Exception:
        return None
    if isinstance(rows, list) and rows:
        return rows
    if live:
        try:
            fallback = cached(live=False)
        except Exception:
            return None
        return fallback if isinstance(fallback, list) else None
    return None
