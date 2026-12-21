"""Published TASI session value traded, in SAR. Display only.

The stock book never carries this figure: official prints store share counts,
and summing price times volume under-counts the session. The market summary
``value`` is the published قيمة التداول. It is read for the liquidity badge
and never written back into a quote or a signal.
"""

from __future__ import annotations

import threading
import time

import httpx

from app.core.config import get_settings
from app.services.sahm_data_provider import resolve_sahm_api_key, sahm_auth_headers

_SAHMK_SUMMARY = "https://api.sahmk.sa/api/v1/market/summary/"
_CACHE_SECONDS = 15 * 60
_lock = threading.Lock()
_cached: tuple[float, float] | None = None


def turnover_from_summary(payload: object) -> float | None:
    """The session value traded, when the summary actually published one."""

    if not isinstance(payload, dict):
        return None
    try:
        value = float(payload.get("value"))
    except (TypeError, ValueError):
        return None
    if value != value or value < 1_000_000:
        return None
    return value


def published_session_turnover(*, manual: bool = False) -> float | None:
    """Cached published turnover. Missing key or a failed read keeps the last print."""

    global _cached
    from app.services.local_bridge import local_bridge_enabled, local_tasi_turnover

    if local_bridge_enabled() and not manual:
        live = local_tasi_turnover()
        if live is not None:
            return live
        with _lock:
            return _cached[1] if _cached is not None else None
    now = time.monotonic()
    with _lock:
        if _cached is not None and now - _cached[0] < _CACHE_SECONDS:
            return _cached[1]
    value = _fetch_summary_value()
    with _lock:
        if value is None:
            return _cached[1] if _cached is not None else None
        _cached = (now, value)
        return value


def _fetch_summary_value() -> float | None:
    settings = get_settings()
    key = resolve_sahm_api_key(settings)
    if not key:
        return None
    configured = str(settings.sahmk_rest_url or "").rstrip("/")
    urls = [_SAHMK_SUMMARY]
    if configured:
        candidate = f"{configured}/market/summary/"
        if candidate not in urls:
            urls.append(candidate)
    headers = sahm_auth_headers(key)
    for url in urls:
        try:
            response = httpx.get(
                url,
                params={"index": "TASI"},
                headers=headers,
                timeout=8.0,
            )
        except httpx.HTTPError:
            continue
        if response.status_code != 200:
            continue
        try:
            payload = response.json()
        except ValueError:
            continue
        value = turnover_from_summary(payload)
        if value is not None:
            return value
    return None
