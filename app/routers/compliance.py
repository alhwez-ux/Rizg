from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app.models.schemas import (
    ComplianceChangeOut,
    ComplianceSyncRequest,
    ComplianceSyncResponse,
    ShariahScreenResponse,
)
from app.services.financial_sync import FinancialSyncService
from app.services.shariah import remember_shariah_assignment, screen_universe, shariah_assignments

router = APIRouter(prefix="/api/v1/compliance", tags=["compliance"])


class ShariahAssignmentIn(BaseModel):
    symbol: str = Field(min_length=1, max_length=12)
    status: str = Field(min_length=1, max_length=24)
    name: str | None = None


@router.get("/screen", response_model=ShariahScreenResponse)
async def get_shariah_screen(
    filter: str = Query(default="all", description="all or pure"),
) -> ShariahScreenResponse:
    """TASI Shariah screen: نقي / مختلط. محرم is never returned."""

    mode = (filter or "all").strip().lower()
    pure_only = mode in {"pure", "نقي"}
    rows = screen_universe(pure_only=pure_only)
    return ShariahScreenResponse(
        success=True,
        filter="pure" if pure_only else "all",
        count=len(rows),
        data=rows,
    )


@router.get("/assignments")
async def get_shariah_assignments() -> dict[str, object]:
    items = [{"symbol": symbol, "status": status} for symbol, status in sorted(shariah_assignments().items())]
    return {"items": items}


@router.post("/assignments")
async def post_shariah_assignment(payload: ShariahAssignmentIn) -> dict[str, str]:
    saved = remember_shariah_assignment(payload.symbol, payload.status, payload.name)
    if not saved:
        raise HTTPException(status_code=400, detail="لا يمكن حفظ تصنيف لهذه الشركة")
    return saved


@router.post("/sync", response_model=ComplianceSyncResponse)
async def sync_scheduled_classifications(
    payload: ComplianceSyncRequest,
    request: Request,
) -> ComplianceSyncResponse:
    service: FinancialSyncService = request.app.state.financial_sync
    changes = service.sync_scheduled(item.model_dump() for item in payload.items)
    return ComplianceSyncResponse(
        updated=len(changes),
        changes=[ComplianceChangeOut.model_validate(row) for row in changes],
    )
