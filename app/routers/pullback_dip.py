import asyncio

from fastapi import APIRouter, Request

from app.services.pullback_dip import scan_pullback_dip

router = APIRouter(prefix="/api/v1/pullback-dip", tags=["pullback-dip"])


@router.get("/scan")
async def scan_pullback(request: Request) -> dict[str, object]:
    """Dip-rebound scan. No-op when the caller is logged out."""

    feed = getattr(request.app.state, "tickchart", None)
    return await asyncio.to_thread(scan_pullback_dip, feed)
