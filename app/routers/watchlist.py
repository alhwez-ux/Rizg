import asyncio

from fastapi import APIRouter, Request, status

from app.models.screener import FollowedListIn, FollowedListOut, UnderWatchResponse, WatchlistItemIn, WatchlistResponse
from app.services.tickchart_integration import warm_public_quotes

router = APIRouter(prefix="/api/v1/watchlist", tags=["watchlist"])


@router.get("", response_model=WatchlistResponse)
async def get_watchlist(request: Request) -> WatchlistResponse:
    symbols = request.app.state.watchlist.symbols()
    return WatchlistResponse(symbols=symbols, count=len(symbols))


@router.get("/followed", response_model=FollowedListOut)
async def get_followed(request: Request) -> FollowedListOut:
    book = request.app.state.followed
    return FollowedListOut.model_validate(book.snapshot())


@router.put("/followed", response_model=FollowedListOut)
async def save_followed(payload: FollowedListIn, request: Request) -> FollowedListOut:
    book = request.app.state.followed
    saved = book.replace(
        [item.model_dump() for item in payload.companies],
        removed=payload.removed,
        added=payload.added,
        cleared=payload.cleared,
    )
    return FollowedListOut.model_validate(saved)


@router.get("/under-watch", response_model=UnderWatchResponse)
async def get_under_watch(request: Request) -> UnderWatchResponse:
    store = getattr(request.app.state, "under_watch", None)
    feed = getattr(request.app.state, "tickchart", None)
    if feed is not None:
        await warm_public_quotes(feed)
        scanner = getattr(feed, "scan_explosive_watch", None)
        if callable(scanner):
            await asyncio.to_thread(scanner)
    if store is None and feed is not None:
        store = getattr(feed, "under_watch", None)
    getter = getattr(store, "snapshot", None)
    rows = list(getter() or []) if callable(getter) else []
    latest = max((str(row.get("updated_at") or "") for row in rows), default="") or None
    return UnderWatchResponse(success=True, count=len(rows), data=rows, updated_at=latest)


@router.post("", response_model=WatchlistResponse, status_code=status.HTTP_200_OK)
async def add_watchlist_symbol(payload: WatchlistItemIn, request: Request) -> WatchlistResponse:
    symbols = request.app.state.watchlist.add(payload.symbol)
    return WatchlistResponse(symbols=symbols, count=len(symbols))


@router.delete("/{symbol}", response_model=WatchlistResponse)
async def remove_watchlist_symbol(symbol: str, request: Request) -> WatchlistResponse:
    symbols = request.app.state.watchlist.remove(symbol)
    return WatchlistResponse(symbols=symbols, count=len(symbols))
