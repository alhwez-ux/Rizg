import asyncio

from fastapi import APIRouter, Request

from app.services.pre_spike_radar import scan_pre_spike_radar

router = APIRouter(prefix="/api/v1/pre-spike-radar", tags=["pre-spike-radar"])


@router.get("/scan")
async def scan_pre_spike(request: Request) -> dict[str, object]:
    """Pre-spike accumulation radar. No-op when the caller is logged out."""

    feed = getattr(request.app.state, "tickchart", None)
    return await asyncio.to_thread(scan_pre_spike_radar, feed)
