import asyncio

from fastapi import APIRouter

from app.services.tasi_forecast import build_tasi_forecast

router = APIRouter(prefix="/api/v1/tasi-forecast", tags=["tasi-forecast"])


@router.get("/")
async def tasi_forecast() -> dict[str, object]:
    """10-year cycle outlook. Does not refresh or rewrite the live index quote."""

    return await asyncio.to_thread(build_tasi_forecast)
