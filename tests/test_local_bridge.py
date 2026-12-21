from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.local_bridge_app import app as bridge_app
from app.services.last_quotes import LastQuoteBook
from app.services.liquidity_engine import LiquidityRadarEngine
from app.services.local_bridge import apply_ingest, current_snapshot, reset_local_bridge_for_tests
from app.services.tickchart_integration import TickChartFeed


class _Broadcaster:
    async def broadcast(self, symbol: str, message: dict) -> None:
        return None

    def subscribed_symbols(self) -> set[str]:
        return set()


def setup_function() -> None:
    reset_local_bridge_for_tests()


def teardown_function() -> None:
    reset_local_bridge_for_tests()


def test_ingest_keeps_ticks_in_memory_and_merges_diffs() -> None:
    first = apply_ingest(
        {
            "tasi": {"price": 10123.45, "change": 10.5, "changePct": 0.1, "turnover": 1_500_000_000},
            "stocks": [{"symbol": "1120", "price": 91.2, "volume": 1000, "turnover": 91_200}],
        }
    )
    assert first["tasi"]["price"] == 10123.45
    assert first["stockCount"] == 1
    second = apply_ingest({"stocks": [{"symbol": "2222", "price": 27.1, "volume": 2000, "turnover": 54_200}], "diff": True})
    symbols = {row["symbol"] for row in second["stocks"]}
    assert symbols == {"1120", "2222"}
    assert current_snapshot()["tasi"]["price"] == 10123.45


def test_local_ingest_http_requires_token_and_stores_diff() -> None:
    client = TestClient(bridge_app)
    denied = client.post("/ingest", json={"tasi": {"price": 10111.0}, "stocks": []})
    assert denied.status_code == 401
    accepted = client.post(
        "/ingest",
        headers={"X-Rizg-Bridge-Token": "rizg-tc-bridge-2026"},
        json={
            "tasi": {"price": 10111.25, "turnover": 2_000_000_000},
            "stocks": [{"symbol": "1120", "price": 90.5, "volume": 10, "turnover": 9050}],
        },
    )
    assert accepted.status_code == 200
    body = accepted.json()
    assert body["tasi"]["price"] == 10111.25
    assert body["mode"] == "local-bridge"
    listed = client.get("/ingest")
    assert listed.status_code == 200
    assert listed.json()["stockCount"] == 1


def test_local_bridge_mode_skips_automatic_sahmk_and_public_polls(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        sahmk_api_key="test-key",
        tickchart_api_key="test-key",
        local_bridge_mode=True,
        enable_mock_feed=False,
    )
    feed = TickChartFeed(
        LiquidityRadarEngine(),
        _Broadcaster(),
        settings,
        quotes=LastQuoteBook(tmp_path / "quotes.json"),
    )
    assert feed.local_bridge_mode is True
    assert feed._needs_sahm_delayed_closes(["1120", "2222"]) is False
    assert feed.refresh_live_session(force=True) == 0
    assert feed.ensure_public_quotes(force=True) == 0
    applied = feed.ingest_local_snapshot([{"symbol": "1120", "price": 88.4, "volume": 1500, "turnover": 132_600}])
    assert applied == 1
    assert feed._quotes.price("1120") == 88.4
    assert (tmp_path / "quotes.json").exists() is False


def test_extension_reads_one_open_net_window_and_posts_local_diffs() -> None:
    root = Path(__file__).resolve().parents[1] / "extension"
    content = (root / "content.js").read_text(encoding="utf-8")
    background = (root / "background.js").read_text(encoding="utf-8")
    manifest = (root / "manifest.json").read_text(encoding="utf-8")
    popup = (root / "popup.js").read_text(encoding="utf-8")
    assert "setInterval" not in content
    assert "window.open" not in content
    assert "window.open" not in background
    assert "tabs.create" not in background
    assert "location.reload" not in content
    assert "all_frames\": false" in manifest
    assert "tickerchart.net" in manifest
    assert "rizg.vercel.app" not in background
    assert "http://127.0.0.1:4000/ingest" in background
    assert "http://127.0.0.1:4000/ingest" in popup
    assert "9957.83" not in content
    assert "35.20" not in content
