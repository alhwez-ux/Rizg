import asyncio

from fastapi import APIRouter, Request

from app.services.bos_quality import scan_bos_quality

router = APIRouter(prefix="/api/v1/bos-quality", tags=["bos-quality"])


@router.get("/scan")
async def scan_bos(request: Request) -> dict[str, object]:
    """Inducement, sweep, and confirmed BOS. No-op when the caller is logged out."""

    feed = getattr(request.app.state, "tickchart", None)
    return await asyncio.to_thread(scan_bos_quality, feed)
