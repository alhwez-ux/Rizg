import asyncio

from fastapi import APIRouter, Request

from app.services.reversal_radar import scan_reversal_radar

router = APIRouter(prefix="/api/v1/reversal-radar", tags=["reversal-radar"])


@router.get("/scan")
async def scan_reversal(request: Request) -> dict[str, object]:
    """Medium-term Bollinger / RSI / EMA 200 radar. No-op when the caller is logged out."""

    feed = getattr(request.app.state, "tickchart", None)
    return await asyncio.to_thread(scan_reversal_radar, feed)
