"""Local TickerChart bridge: one open window, diff ingest, plus a last-known-good snapshot on disk."""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

LOCAL_BRIDGE_HOST = "127.0.0.1"
LOCAL_BRIDGE_PORT = 4000
LOCAL_INGEST_PATH = "/ingest"
DEFAULT_BRIDGE_TOKEN = "rizg-tc-bridge-2026"
LIVE_FEED_SOURCE = "tickerchart-web"
# The extension re-sends every visible quote each 90s; one missed sync still stays live.
LIVE_FEED_MAX_AGE_MS = 150_000
LIVE_FEED_SESSION_HOLD_MS = 180_000

SOURCE_LIVE = "live"
SOURCE_CACHED_CLOSED = "cached_closed"
SOURCE_AWAITING = "awaiting_first_ingest"
CACHED_CLOSED_LABEL = "آخر قراءة محفوظة · المصدر مغلق"
PERSIST_MIN_INTERVAL_S = 2.0
# Heartbeats alone cannot keep a snapshot live once the last real print is older than this.
HEARTBEAT_MAX_DATA_AGE_MS = 600_000
DEFAULT_CLOUD_RELAY_URL = "https://rizg.vercel.app/api/live-feed"
# The web feed drops to fallback 30s after its last push, so a live snapshot is re-sent inside that window.
CLOUD_RELAY_INTERVAL_S = 15.0

_lock = threading.RLock()
_snapshot: dict[str, Any] | None = None
_feed: Any = None
_server_thread: threading.Thread | None = None
_server: Any = None
_persist_path: Path | None = Path(
    os.environ.get("RIZG_BRIDGE_SNAPSHOT_PATH")
    or Path(__file__).resolve().parents[2] / "data" / "bridge_last_known.json"
)
_persisted_at = 0.0
_relay_thread: threading.Thread | None = None
_relay_stop = threading.Event()
_daily_thread: threading.Thread | None = None
_daily_stop = threading.Event()


def set_persist_path(path: Path | str | None) -> None:
    global _persist_path, _persisted_at
    with _lock:
        _persist_path = Path(path) if path else None
        _persisted_at = 0.0


def _persist(snapshot: dict[str, Any], *, force: bool = False) -> None:
    """Atomically write the last valid snapshot so a bridge restart or closed tab keeps the last reading."""

    global _persisted_at
    path = _persist_path
    if path is None:
        return
    now = time.monotonic()
    if not force and now - _persisted_at < PERSIST_MIN_INTERVAL_S:
        return
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(snapshot, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
        _persisted_at = now
    except OSError:
        logger.warning("local bridge could not persist the last-known snapshot", exc_info=True)


def restore_last_known() -> bool:
    """Load the last valid snapshot from disk when memory is empty. It is served as cached_closed, never live."""

    global _snapshot
    path = _persist_path
    if path is None or not path.exists():
        return False
    try:
        body = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return False
    if not isinstance(body, dict) or not body.get("receivedAt"):
        return False
    tasi = _parse_tasi(body.get("tasi")) if isinstance(body.get("tasi"), dict) else None
    if tasi is not None and isinstance(body.get("tasi"), dict):
        tasi["timestamp"] = str(body["tasi"].get("timestamp") or body["receivedAt"])
    stocks = _parse_stocks(body.get("stocks"))
    if tasi is None and not stocks:
        return False
    with _lock:
        if _snapshot is not None:
            return False
        _snapshot = {
            "source": LIVE_FEED_SOURCE,
            "receivedAt": str(body["receivedAt"]),
            "tasi": tasi,
            "stocks": stocks,
            "fidelity": _fidelity(body.get("fidelity")),
            "expectedCount": body.get("expectedCount"),
            "restored": True,
        }
    return True


def local_bridge_enabled(settings: Any | None = None) -> bool:
    if settings is not None:
        return bool(getattr(settings, "local_bridge_mode", False))
    try:
        from app.core.config import get_settings

        return bool(get_settings().local_bridge_mode)
    except Exception:
        return False


def bind_feed(feed: Any) -> None:
    global _feed
    with _lock:
        _feed = feed


def bound_feed() -> Any:
    with _lock:
        return _feed


def current_snapshot() -> dict[str, Any] | None:
    with _lock:
        return None if _snapshot is None else dict(_snapshot)


def reset_local_bridge_for_tests() -> None:
    global _snapshot, _feed, _persist_path, _persisted_at
    with _lock:
        _snapshot = None
        _feed = None
        _persist_path = None
        _persisted_at = 0.0


def snapshot_age_ms(snapshot: dict[str, Any] | None, now: datetime | None = None) -> int | None:
    if not snapshot or not snapshot.get("receivedAt"):
        return None
    try:
        received = datetime.fromisoformat(str(snapshot["receivedAt"]).replace("Z", "+00:00"))
    except ValueError:
        return None
    moment = now or datetime.now(timezone.utc)
    if received.tzinfo is None:
        received = received.replace(tzinfo=timezone.utc)
    return max(0, int((moment - received).total_seconds() * 1000))


def session_hold_active(now: datetime | None = None) -> bool:
    from app.services.tasi_clock import session_phase

    return session_phase(now) in {"preopen", "open", "auction"}


def snapshot_is_fresh(snapshot: dict[str, Any] | None, now: datetime | None = None) -> bool:
    age = snapshot_age_ms(snapshot, now)
    if age is None or (snapshot or {}).get("restored"):
        return False
    data_at = (snapshot or {}).get("dataAt")
    data_age = snapshot_age_ms({"receivedAt": data_at}, now) if data_at else age
    if data_age is not None and data_age > HEARTBEAT_MAX_DATA_AGE_MS:
        return False
    if age <= LIVE_FEED_MAX_AGE_MS:
        return True
    if not session_hold_active(now):
        return False
    body = snapshot or {}
    has_print = bool(body.get("tasi") or body.get("stocks"))
    return has_print and age <= LIVE_FEED_SESSION_HOLD_MS


def live_payload(snapshot: dict[str, Any] | None = None, now: datetime | None = None) -> dict[str, Any]:
    body = snapshot if snapshot is not None else current_snapshot()
    moment = now or datetime.now(timezone.utc)
    live = snapshot_is_fresh(body, moment)
    now = moment
    stocks = list((body or {}).get("stocks") or [])
    tasi = (body or {}).get("tasi")
    expected = (body or {}).get("expectedCount")
    stock_count = len(stocks)
    floor = 80
    if isinstance(expected, (int, float)) and expected > 0:
        floor = min(int(expected), max(80, round(float(expected) * 0.45)))
    incomplete = bool(live and ((expected and stock_count < floor) or (not expected and 0 < stock_count < 80)))
    has_print = bool(tasi or stocks)
    source_state = SOURCE_LIVE if live else SOURCE_CACHED_CLOSED if has_print else SOURCE_AWAITING
    received_at = None if body is None else body.get("receivedAt")
    return {
        "ok": True,
        "live": live,
        "fallback": not live,
        "source": LIVE_FEED_SOURCE if live else None,
        "sourceState": source_state,
        "sourceLabel": CACHED_CLOSED_LABEL if source_state == SOURCE_CACHED_CLOSED else None,
        "lastUpdatedAt": received_at,
        "ageMs": snapshot_age_ms(body, now),
        "receivedAt": received_at,
        "tasi": tasi,
        "stocks": stocks,
        "stockCount": stock_count,
        "expectedCount": expected,
        "incomplete": incomplete,
        "fidelity": (body or {}).get("fidelity") or "watch",
        "mode": "local-bridge",
    }


def apply_ingest(payload: dict[str, Any] | None) -> dict[str, Any]:
    """Merge a diff or full snapshot into memory and push live ticks into the feed."""

    global _snapshot
    body = payload if isinstance(payload, dict) else {}
    incoming_tasi = _parse_tasi(body.get("tasi") if isinstance(body.get("tasi"), dict) else body)
    incoming_stocks = _parse_stocks(body.get("stocks") or body.get("quotes") or body.get("symbols"))
    heartbeat = bool(body.get("heartbeat")) and incoming_tasi is None and not incoming_stocks
    with _lock:
        previous = dict(_snapshot) if _snapshot else None
        if heartbeat and previous is None:
            return live_payload(None)
        stocks = _merge_stocks(list((previous or {}).get("stocks") or []), incoming_stocks)
        tasi = incoming_tasi or (previous or {}).get("tasi")
        if tasi is None and not stocks:
            return live_payload(previous)
        printed = incoming_tasi is not None or bool(incoming_stocks)
        if not printed and (previous or {}).get("restored"):
            return live_payload(previous)
        stamp = datetime.now(timezone.utc).isoformat()
        snapshot = {
            "source": LIVE_FEED_SOURCE,
            "receivedAt": stamp,
            "dataAt": stamp if printed else (previous or {}).get("dataAt") or (previous or {}).get("receivedAt"),
            "tasi": tasi,
            "stocks": stocks,
            "fidelity": _fidelity(body.get("fidelity") or (previous or {}).get("fidelity")),
            "expectedCount": _expected_count(body, tasi) or (previous or {}).get("expectedCount"),
        }
        _snapshot = snapshot
        feed = _feed
        if incoming_tasi is not None or incoming_stocks:
            _persist(snapshot)
    if feed is not None and incoming_stocks:
        try:
            _apply_feed_ticks(feed, incoming_stocks)
        except Exception:
            logger.warning("local bridge feed apply failed", exc_info=True)
    if feed is not None and incoming_tasi:
        marker = getattr(feed, "mark_desktop_live", None)
        if callable(marker):
            marker()
    return live_payload(snapshot)


def local_tasi_turnover() -> float | None:
    snapshot = current_snapshot()
    tasi = snapshot.get("tasi") if snapshot else None
    if not isinstance(tasi, dict):
        return None
    for key in ("turnover", "liquidity"):
        try:
            value = float(tasi.get(key))
        except (TypeError, ValueError):
            continue
        if value > 1000:
            return value
    return None


def cloud_relay_url() -> str:
    """Web live-feed endpoint for relayed prints. An empty RIZG_CLOUD_RELAY_URL turns the relay off."""

    raw = os.environ.get("RIZG_CLOUD_RELAY_URL")
    return DEFAULT_CLOUD_RELAY_URL if raw is None else raw.strip()


def relay_body(snapshot: dict[str, Any] | None, now: datetime | None = None) -> dict[str, Any] | None:
    """The live snapshot as a web live-feed POST body. A cached or restored snapshot is never relayed."""

    if not snapshot or not snapshot_is_fresh(snapshot, now):
        return None
    tasi = snapshot.get("tasi")
    stocks = list(snapshot.get("stocks") or [])
    if not tasi and not stocks:
        return None
    return {
        "tasi": tasi,
        "stocks": stocks,
        "fidelity": snapshot.get("fidelity") or "watch",
        "expectedCount": snapshot.get("expectedCount"),
    }


def relay_once(post: Any, now: datetime | None = None) -> bool:
    """Send the current live snapshot through ``post(url, body, token)``. Returns True when it was sent."""

    url = cloud_relay_url()
    body = relay_body(current_snapshot(), now)
    if not url or body is None:
        return False
    token = (os.environ.get("RIZG_BRIDGE_TOKEN") or DEFAULT_BRIDGE_TOKEN).strip()
    try:
        return bool(post(url, body, token))
    except Exception:
        logger.warning("cloud relay push failed", exc_info=True)
        return False


def _post_live_feed(url: str, body: dict[str, Any], token: str) -> bool:
    from urllib.parse import urlparse

    import httpx

    from app.core.local_only import external_permit

    host = urlparse(url).hostname or ""
    with external_permit(host):
        response = httpx.post(
            url,
            json=body,
            headers={"X-Rizg-Bridge-Token": token},
            timeout=8.0,
        )
    if response.status_code >= 400:
        logger.warning("cloud relay rejected: status=%s", response.status_code)
        return False
    return True


def start_daily_close_publisher() -> bool:
    """Keep the web backend's daily history filled from the local TickerChart close book."""

    global _daily_thread
    with _lock:
        if _daily_thread is not None and _daily_thread.is_alive():
            return True
        _daily_stop.clear()

        def run() -> None:
            async def main() -> None:
                import asyncio

                from app.core.config import settings
                from app.services.tickchart_daily import run_daily_close_publisher

                stop = asyncio.Event()

                async def watch() -> None:
                    while not _daily_stop.is_set():
                        await asyncio.sleep(0.5)
                    stop.set()

                root = Path(__file__).resolve().parents[2] / "data" / "ohlc_cache"
                token = str(settings.tickchart_ingest_token or "").strip()
                await asyncio.gather(
                    watch(),
                    run_daily_close_publisher(stop, ohlc_root=root, token=token),
                )

            try:
                import asyncio

                asyncio.run(main())
            except Exception:
                logger.warning("daily close publisher stopped", exc_info=True)

        _daily_thread = threading.Thread(target=run, name="rizg-daily-close", daemon=True)
        _daily_thread.start()
    logger.info("daily close publisher watching the local TickerChart book")
    return True


def stop_daily_close_publisher() -> None:
    global _daily_thread
    thread = _daily_thread
    _daily_thread = None
    _daily_stop.set()
    if thread is not None and thread.is_alive():
        thread.join(timeout=2.0)


def start_cloud_relay(*, interval_s: float = CLOUD_RELAY_INTERVAL_S) -> bool:
    """Copy live bridge prints to the web feed on one daemon thread. Ingest on :4000 is unaffected."""

    global _relay_thread
    start_daily_close_publisher()
    if not cloud_relay_url():
        return False
    with _lock:
        if _relay_thread is not None and _relay_thread.is_alive():
            return True
        _relay_stop.clear()

        def run() -> None:
            while not _relay_stop.is_set():
                relay_once(_post_live_feed)
                _relay_stop.wait(interval_s)

        _relay_thread = threading.Thread(target=run, name="rizg-cloud-relay", daemon=True)
        _relay_thread.start()
    logger.info("cloud relay pushing live bridge prints to %s", cloud_relay_url())
    return True


def stop_cloud_relay() -> None:
    global _relay_thread
    thread = _relay_thread
    _relay_thread = None
    _relay_stop.set()
    stop_daily_close_publisher()
    if thread is not None and thread.is_alive():
        thread.join(timeout=2.0)


def start_local_bridge_server(*, host: str = LOCAL_BRIDGE_HOST, port: int = LOCAL_BRIDGE_PORT) -> bool:
    """Bind the ingest listener once. Returns False when the port is already taken."""

    global _server_thread, _server
    with _lock:
        if _server_thread is not None and _server_thread.is_alive():
            return True
        try:
            import uvicorn
        except Exception:
            logger.warning("uvicorn is required for the local ingest listener")
            return False
        config = uvicorn.Config(
            "app.local_bridge_app:app",
            host=host,
            port=port,
            log_level="warning",
            access_log=False,
        )
        server = uvicorn.Server(config)
        import socket

        probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            probe.bind((host, port))
        except OSError:
            logger.warning("local bridge ingest could not bind http://%s:%s%s", host, port, LOCAL_INGEST_PATH)
            return False
        finally:
            probe.close()
        thread = threading.Thread(target=server.run, name="rizg-local-bridge", daemon=True)
        _server = server
        _server_thread = thread
        thread.start()
        logger.info("local bridge ingest listening on http://%s:%s%s", host, port, LOCAL_INGEST_PATH)
        return True


async def sync_external_bridge(stop: Any, *, host: str = LOCAL_BRIDGE_HOST, port: int = LOCAL_BRIDGE_PORT) -> None:
    """Copy the standalone :4000 snapshot into this process when the port is already taken."""

    import asyncio

    import httpx

    url = f"http://{host}:{port}{LOCAL_INGEST_PATH}"
    last_stamp = None
    async with httpx.AsyncClient(timeout=2.0) as client:
        while not stop.is_set():
            try:
                response = await client.get(url)
                body = response.json() if response.status_code == 200 else None
            except Exception:
                body = None
            if isinstance(body, dict):
                stamp = body.get("receivedAt")
                stocks = body.get("stocks") if isinstance(body.get("stocks"), list) else []
                tasi = body.get("tasi") if isinstance(body.get("tasi"), dict) else None
                if stamp and stamp != last_stamp and (tasi or stocks):
                    apply_ingest(
                        {
                            "tasi": tasi,
                            "stocks": stocks,
                            "fidelity": body.get("fidelity"),
                            "expectedCount": body.get("expectedCount"),
                        }
                    )
                    last_stamp = stamp
            try:
                await asyncio.wait_for(stop.wait(), timeout=0.5)
            except TimeoutError:
                continue


def stop_local_bridge_server() -> None:
    global _server, _server_thread
    server = _server
    thread = _server_thread
    _server = None
    _server_thread = None
    if server is not None:
        server.should_exit = True
    if thread is not None and thread.is_alive():
        thread.join(timeout=2.0)


def _apply_feed_ticks(feed: Any, stocks: list[dict[str, Any]]) -> None:
    rows = []
    for row in stocks:
        price = row.get("price")
        if price is None:
            continue
        rows.append(
            {
                "symbol": row.get("symbol"),
                "price": price,
                "last_price": price,
                "volume": row.get("volume"),
                "session_volume": row.get("volume"),
                "value_traded": row.get("turnover"),
                "change_percent": row.get("changePct"),
                "open": row.get("open"),
                "high": row.get("high"),
                "low": row.get("low"),
            }
        )
    ingest = getattr(feed, "ingest_local_snapshot", None)
    if callable(ingest):
        ingest(rows)
        return
    quotes = getattr(feed, "_quotes", None)
    apply = getattr(quotes, "apply_closes", None)
    if callable(apply) and rows:
        apply(rows, persist=False)


def _merge_stocks(previous: list[dict[str, Any]], incoming: list[dict[str, Any]]) -> list[dict[str, Any]]:
    merged = {str(row.get("symbol")): dict(row) for row in previous if row.get("symbol")}
    for row in incoming:
        symbol = str(row.get("symbol") or "")
        if symbol:
            merged[symbol] = dict(row)
    return list(merged.values())


def _parse_stocks(raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        symbol = str(item.get("symbol") or item.get("ticker") or "").strip().upper()
        price = _finite(item.get("price") if item.get("price") is not None else item.get("last") or item.get("last_price"))
        if not symbol.isdigit() or len(symbol) != 4 or price is None or price <= 0 or symbol in seen:
            continue
        seen.add(symbol)
        name = str(item.get("name") or item.get("company") or "").strip()
        rows.append(
            {
                "symbol": symbol,
                "name": name or None,
                "price": price,
                "change": _finite(item.get("change") if item.get("change") is not None else item.get("price_change")),
                "changePct": _finite(
                    item.get("changePct")
                    if item.get("changePct") is not None
                    else item.get("change_pct") or item.get("price_change_pct")
                ),
                "volume": _positive(item.get("volume")),
                "turnover": _turnover(item.get("turnover") or item.get("value") or item.get("value_traded") or item.get("amount")),
                "trades": _positive(item.get("trades") or item.get("contracts")),
                "open": _positive(item.get("open") or item.get("open_price")),
                "high": _positive(item.get("high") or item.get("high_price") or item.get("session_high")),
                "low": _positive(item.get("low") or item.get("low_price") or item.get("session_low")),
            }
        )
        if len(rows) >= 500:
            break
    return rows


def _parse_tasi(raw: Any) -> dict[str, Any] | None:
    if not isinstance(raw, dict):
        return None
    price = _finite(raw.get("price") if raw.get("price") is not None else raw.get("value") or raw.get("last"))
    # A down-day reader can mark the index level negative. The level itself stays positive.
    if price is not None and price < 0:
        price = abs(price)
    if price is None or not (1000 < price < 30000):
        return None
    turnover = _turnover(raw.get("turnover") or raw.get("value_traded") or raw.get("valueTraded") or raw.get("amount") or raw.get("liquidity"))
    return {
        "price": price,
        "change": _finite(raw.get("change")),
        "changePct": _finite(raw.get("changePct") if raw.get("changePct") is not None else raw.get("change_pct") or raw.get("changePercent") or raw.get("change_percent")),
        "liquidity": turnover,
        "turnover": turnover,
        "volume": _positive(raw.get("volume") or raw.get("traded_volume")),
        "trades": _positive(raw.get("trades") or raw.get("contracts")),
        "advances": _count(raw.get("advances") if raw.get("advances") is not None else raw.get("gainers")),
        "declines": _count(raw.get("declines") if raw.get("declines") is not None else raw.get("losers")),
        "unchanged": _count(raw.get("unchanged")),
        "marketFlowPct": _flow(raw.get("marketFlowPct") if raw.get("marketFlowPct") is not None else raw.get("market_flow_pct") or raw.get("flowPct")),
        "timestamp": str(raw.get("timestamp") or datetime.now(timezone.utc).isoformat()),
    }


def _expected_count(body: dict[str, Any], tasi: dict[str, Any] | None) -> int | None:
    direct = _finite(body.get("expectedCount") if body.get("expectedCount") is not None else body.get("expected_count"))
    if direct is not None and direct > 0:
        return int(direct)
    if not tasi:
        return None
    parts = [tasi.get("advances"), tasi.get("declines"), tasi.get("unchanged")]
    if all(value is None for value in parts):
        return None
    total = sum(int(value or 0) for value in parts)
    return total if total > 0 else None


def _fidelity(value: Any) -> str:
    raw = str(value or "").strip().lower()
    return raw if raw in {"trades", "depth"} else "watch"


def _finite(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(str(value).replace(",", "").replace("%", ""))
    except (TypeError, ValueError):
        return None
    if number != number or abs(number) == float("inf"):
        return None
    return number


def _positive(value: Any) -> float | None:
    number = _finite(value)
    return number if number is not None and number > 0 else None


def _turnover(value: Any) -> float | None:
    number = _finite(value)
    return number if number is not None and number > 1000 else None


def _flow(value: Any) -> float | None:
    number = _finite(value)
    if number is None or number < 0 or number > 100:
        return None
    return number


def _count(value: Any) -> int | None:
    number = _finite(value)
    return int(number) if number is not None and number >= 0 else None


def bridge_token_matches(offered: str | None) -> bool:
    import os

    expected = (os.environ.get("RIZG_BRIDGE_TOKEN") or DEFAULT_BRIDGE_TOKEN).strip()
    token = str(offered or "").strip()
    return bool(expected) and token == expected
