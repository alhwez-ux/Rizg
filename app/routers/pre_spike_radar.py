import asyncio

from fastapi import APIRouter, Request

from app.services.pre_spike_radar import scan_pre_spike_radar
from app.services.tasi_clock import latest_completed_session, now_riyadh, session_phase

router = APIRouter(prefix="/api/v1/pre-spike-radar", tags=["pre-spike-radar"])


@router.get("/scan")
async def scan_pre_spike(request: Request) -> dict[str, object]:
    """Pre-spike accumulation radar. No-op when the caller is logged out."""

    feed = getattr(request.app.state, "tickchart", None)
    if feed is not None:
        from app.services.history_fallback import schedule_history_fallback

        schedule_history_fallback(feed)
    try:
        return await asyncio.to_thread(scan_pre_spike_radar, feed)
    except Exception:
        scanned = now_riyadh()
        phase = session_phase(scanned)
        session_day = scanned.date() if phase in {"preopen", "open", "auction"} else latest_completed_session(scanned)
        return {
            "success": False,
            "hint": "",
            "scanned_at": scanned.isoformat(timespec="seconds"),
            "session_date": session_day.isoformat(),
            "session_phase": phase,
            "count": 0,
            "data": [],
        }
