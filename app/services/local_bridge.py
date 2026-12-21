"""In-memory local TickerChart bridge: one open window, diff ingest, no disk writes."""

from __future__ import annotations

import logging
import threading
from datetime import datetime, timezone
from typing import Any

logger = logging.getLogger(__name__)

LOCAL_BRIDGE_HOST = "127.0.0.1"
LOCAL_BRIDGE_PORT = 4000
LOCAL_INGEST_PATH = "/ingest"
DEFAULT_BRIDGE_TOKEN = "rizg-tc-bridge-2026"
LIVE_FEED_SOURCE = "tickerchart-web"
LIVE_FEED_MAX_AGE_MS = 30_000

_lock = threading.RLock()
_snapshot: dict[str, Any] | None = None
_feed: Any = None
_server_thread: threading.Thread | None = None
_server: Any = None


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
    global _snapshot, _feed
    with _lock:
        _snapshot = None
        _feed = None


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


def snapshot_is_fresh(snapshot: dict[str, Any] | None, now: datetime | None = None) -> bool:
    age = snapshot_age_ms(snapshot, now)
    return age is not None and age <= LIVE_FEED_MAX_AGE_MS


def live_payload(snapshot: dict[str, Any] | None = None) -> dict[str, Any]:
    body = snapshot if snapshot is not None else current_snapshot()
    now = datetime.now(timezone.utc)
    live = snapshot_is_fresh(body, now)
    stocks = list((body or {}).get("stocks") or [])
    tasi = (body or {}).get("tasi")
    expected = (body or {}).get("expectedCount")
    stock_count = len(stocks)
    floor = 80
    if isinstance(expected, (int, float)) and expected > 0:
        floor = min(int(expected), max(80, round(float(expected) * 0.45)))
    incomplete = bool(live and ((expected and stock_count < floor) or (not expected and 0 < stock_count < 80)))
    return {
        "ok": True,
        "live": live,
        "fallback": not live,
        "source": LIVE_FEED_SOURCE if live else None,
        "ageMs": snapshot_age_ms(body, now),
        "receivedAt": None if body is None else body.get("receivedAt"),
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
        snapshot = {
            "source": LIVE_FEED_SOURCE,
            "receivedAt": datetime.now(timezone.utc).isoformat(),
            "tasi": tasi,
            "stocks": stocks,
            "fidelity": _fidelity(body.get("fidelity") or (previous or {}).get("fidelity")),
            "expectedCount": _expected_count(body, tasi) or (previous or {}).get("expectedCount"),
        }
        _snapshot = snapshot
        feed = _feed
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
        thread = threading.Thread(target=server.run, name="rizg-local-bridge", daemon=True)
        _server = server
        _server_thread = thread
        thread.start()
        logger.info("local bridge ingest listening on http://%s:%s%s", host, port, LOCAL_INGEST_PATH)
        return True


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
