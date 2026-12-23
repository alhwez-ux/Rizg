import time
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel, Field

from app.services.portfolio_sync import apply_push, read_state

router = APIRouter(prefix="/api/v1/portfolio", tags=["portfolio"])


class PortfolioDoc(BaseModel):
    capital: dict[str, Any] | None = None
    records: dict[str, dict[str, Any]] = Field(default_factory=dict)


class PortfolioSyncIn(BaseModel):
    doc: PortfolioDoc


class PortfolioSyncOut(BaseModel):
    rev: int
    doc: PortfolioDoc
    conflicts: int = 0


@router.get("/sync", response_model=PortfolioSyncOut)
async def get_portfolio_sync() -> PortfolioSyncOut:
    return PortfolioSyncOut.model_validate(read_state())


@router.put("/sync", response_model=PortfolioSyncOut)
async def put_portfolio_sync(payload: PortfolioSyncIn) -> PortfolioSyncOut:
    result = apply_push(payload.doc.model_dump(), now_ms=time.time() * 1000)
    return PortfolioSyncOut.model_validate(result)
