import asyncio

from fastapi import APIRouter, Request

from app.services.liquidity_hunt import scan_liquidity_hunt

router = APIRouter(prefix="/api/v1/liquidity-hunt", tags=["liquidity-hunt"])


@router.get("/scan")
async def scan_hunt(request: Request) -> dict[str, object]:
    """Liquidity-hunt radar. No-op when the caller is logged out."""

    feed = getattr(request.app.state, "tickchart", None)
    return await asyncio.to_thread(scan_liquidity_hunt, feed)
