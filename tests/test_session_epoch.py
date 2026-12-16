from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import session_gate
from app.services.session_epoch import GATE, SessionEpoch


def test_revoke_advances_and_persists(tmp_path, monkeypatch) -> None:
    path = tmp_path / "session_epoch.json"
    store = SessionEpoch(path)
    monkeypatch.setattr(session_gate, "_store", store)
    app = FastAPI()
    app.include_router(session_gate.router)
    client = TestClient(app)

    assert client.get("/api/v1/session/epoch").json() == {"epoch": 0}
    denied = client.post("/api/v1/session/revoke")
    assert denied.status_code == 401
    assert store.current() == 0

    moved = client.post("/api/v1/session/revoke", headers={"x-rizg-gate": GATE})
    assert moved.status_code == 200
    assert moved.json() == {"epoch": 1}
    assert SessionEpoch(path).current() == 1

    again = client.post("/api/v1/session/revoke", headers={"x-rizg-gate": "nope"})
    assert again.status_code == 401
    assert store.current() == 1
