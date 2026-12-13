import asyncio

from fastapi import APIRouter, Request

from app.services.amd_radar import scan_amd_radar

router = APIRouter(prefix="/api/v1/amd-radar", tags=["amd-radar"])


@router.get("/scan")
async def scan_amd(request: Request) -> dict[str, object]:
    """AMD liquidity radar. No-op when the caller is logged out."""

    feed = getattr(request.app.state, "tickchart", None)
    return await asyncio.to_thread(scan_amd_radar, feed)
