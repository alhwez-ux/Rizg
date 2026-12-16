import asyncio

from fastapi import APIRouter, Request

from app.services.fast_rebound import scan_fast_rebound

router = APIRouter(prefix="/api/v1/fast-rebound", tags=["fast-rebound"])


@router.get("/scan")
async def scan_fast_rebound_route(request: Request) -> dict[str, object]:
    """Fast post-correction rebound scan. Idle when the caller is logged out."""

    feed = getattr(request.app.state, "tickchart", None)
    return await asyncio.to_thread(scan_fast_rebound, feed)
