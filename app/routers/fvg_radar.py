import asyncio

from fastapi import APIRouter, Request

from app.services.fvg_radar import scan_fvg_radar

router = APIRouter(prefix="/api/v1/fvg-radar", tags=["fvg-radar"])


@router.get("/scan")
async def scan_fvg(request: Request) -> dict[str, object]:
    """Bullish FVG liquidity radar. No-op when the caller is logged out."""

    feed = getattr(request.app.state, "tickchart", None)
    return await asyncio.to_thread(scan_fvg_radar, feed)
