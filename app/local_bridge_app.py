"""HTTP listener for the already-open TickerChart Net window."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI, Header, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.services.local_bridge import apply_ingest, bridge_token_matches, live_payload

app = FastAPI(title="Rizg local TickerChart bridge", docs_url=None, redoc_url=None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def _token_from(request: Request, header_token: str | None, authorization: str | None) -> str:
    if header_token and header_token.strip():
        return header_token.strip()
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return str(request.query_params.get("token") or "").strip()


@app.get("/health")
async def health() -> dict[str, Any]:
    payload = live_payload()
    payload["status"] = "ok"
    return payload


@app.get("/ingest")
async def read_ingest() -> dict[str, Any]:
    return live_payload()


@app.post("/ingest")
async def write_ingest(
    request: Request,
    x_rizg_bridge_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> JSONResponse:
    payload = await request.json()
    body = payload if isinstance(payload, dict) else {}
    offered = _token_from(request, x_rizg_bridge_token, authorization) or str(body.get("token") or "")
    if not bridge_token_matches(offered):
        return JSONResponse({"ok": False, "message": "unauthorized"}, status_code=401)
    if body.get("heartbeat") and not body.get("tasi") and not body.get("stocks"):
        result = apply_ingest({"heartbeat": True})
        return JSONResponse(result)
    result = apply_ingest(body)
    if not result.get("tasi") and not result.get("stocks"):
        return JSONResponse({"ok": False, "message": "empty_feed"}, status_code=422)
    return JSONResponse(result)


@app.post("/sahmk/fallback")
async def sahmk_manual_fallback(
    request: Request,
    x_rizg_bridge_token: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
) -> JSONResponse:
    """Manual Sahmk fallback. Automatic/background Sahmk calls stay off in local-bridge mode."""

    payload = await request.json() if request.headers.get("content-type", "").startswith("application/json") else {}
    body = payload if isinstance(payload, dict) else {}
    offered = _token_from(request, x_rizg_bridge_token, authorization) or str(body.get("token") or "")
    if not bridge_token_matches(offered):
        return JSONResponse({"ok": False, "message": "unauthorized"}, status_code=401)
    from app.services.local_bridge import current_snapshot
    from app.services.session_turnover import published_session_turnover

    turnover = published_session_turnover(manual=True)
    delayed = 0
    from app.services.local_bridge import bound_feed

    feed = bound_feed()
    puller = getattr(feed, "pull_session", None)
    if callable(puller):
        result = await puller(manual=True)
        delayed = int(result.get("delayed_closes") or 0)
    snapshot = current_snapshot()
    return JSONResponse(
        {
            "ok": True,
            "mode": "manual-fallback",
            "session_turnover": turnover,
            "delayed_closes": delayed,
            "live": live_payload(snapshot),
        }
    )
