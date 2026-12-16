"""Cross-device session generation. The dashboard reads it and logout advances it."""

from __future__ import annotations

import hmac

from fastapi import APIRouter, Header, HTTPException

from app.services.session_epoch import GATE, SessionEpoch

router = APIRouter(prefix="/api/v1/session", tags=["session"])
_store = SessionEpoch()


def bind_session_epoch(store: SessionEpoch) -> None:
    global _store
    _store = store


def _gate_ok(provided: str | None) -> bool:
    token = provided or ""
    if len(token) != len(GATE):
        return False
    return hmac.compare_digest(token, GATE)


@router.get("/epoch")
def read_epoch() -> dict[str, int]:
    return {"epoch": _store.current()}


@router.post("/revoke")
def revoke_sessions(x_rizg_gate: str | None = Header(default=None)) -> dict[str, int]:
    if not _gate_ok(x_rizg_gate):
        raise HTTPException(status_code=401, detail="unauthorized")
    return {"epoch": _store.revoke()}
