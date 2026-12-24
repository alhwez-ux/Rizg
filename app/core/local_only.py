"""Process-wide network guard for local-only development.

When active, every outbound connection must resolve to the loopback interface
(127.0.0.1 / ::1 / localhost). Sahmk, Telegram, Yahoo, Google News, Saudi
Exchange, Vercel, and Render are refused at name resolution, so no paid or
cloud endpoint can be reached from the bridge, FastAPI, or tests — including
code added later. Set ``RIZG_ALLOW_EXTERNAL=1`` to lift it deliberately.

The exceptions go through ``external_permit``: Yahoo's chart host, opened only on
the thread filling the Ichimoku OHLC cache, and the Rizg web host, opened only on
the bridge relay thread that copies live TickerChart prints to the cloud feed, and
the web backend host, opened only while publishing a session's TickerChart close.
"""

from __future__ import annotations

import logging
import os
import socket
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

logger = logging.getLogger(__name__)

LOOPBACK_HOSTS = frozenset({"127.0.0.1", "::1", "localhost", "0.0.0.0", ""})

_lock = threading.Lock()
_installed = False
_original_getaddrinfo = socket.getaddrinfo
_original_create_connection = socket.create_connection
_refused: set[str] = set()
_permits = threading.local()
# Hosts a permit may open: Yahoo's daily chart for the Ichimoku OHLC cache, the Rizg web live feed,
# and the web backend that receives each session's TickerChart close.
PERMITTABLE_HOSTS = frozenset({"query1.finance.yahoo.com", "rizg.vercel.app", "rizg-backend.onrender.com"})


class ExternalNetworkBlocked(socket.gaierror):
    """Raised instead of resolving a non-loopback host while local-only mode is on."""


def external_allowed() -> bool:
    return os.environ.get("RIZG_ALLOW_EXTERNAL", "").strip().lower() in {"1", "true", "yes", "on"}


def _host_text(host: Any) -> str:
    if isinstance(host, bytes):
        host = host.decode("ascii", "ignore")
    return str(host or "").strip().lower().strip("[]")


def is_loopback(host: Any) -> bool:
    text = _host_text(host)
    return text in LOOPBACK_HOSTS or text.startswith("127.") or text.endswith(".localhost")


def _permitted(host: Any) -> bool:
    return _host_text(host) in getattr(_permits, "hosts", frozenset())


@contextmanager
def external_permit(host: str) -> Iterator[None]:
    """Let only this thread reach one permittable host for the duration of the block."""

    text = _host_text(host)
    if text not in PERMITTABLE_HOSTS:
        raise ValueError(f"{text} cannot be permitted in local-only mode")
    previous = getattr(_permits, "hosts", frozenset())
    _permits.hosts = previous | {text}
    try:
        yield
    finally:
        _permits.hosts = previous


def _refuse(host: str) -> None:
    with _lock:
        first = host not in _refused
        _refused.add(host)
    if first:
        logger.warning("local-only mode: refused outbound connection to %s", host)
    raise ExternalNetworkBlocked(socket.EAI_NONAME, f"local-only mode: {host} is not loopback")


def _guarded_getaddrinfo(host: Any, *args: Any, **kwargs: Any):
    if not is_loopback(host) and not _permitted(host):
        _refuse(_host_text(host))
    return _original_getaddrinfo(host, *args, **kwargs)


def _guarded_create_connection(address: Any, *args: Any, **kwargs: Any):
    host = address[0] if isinstance(address, tuple) and address else address
    if not is_loopback(host) and not _permitted(host):
        _refuse(_host_text(host))
    return _original_create_connection(address, *args, **kwargs)


def install_local_only_guard() -> bool:
    """Refuse every non-loopback connection in this process. Returns True when the guard is active."""

    global _installed
    if external_allowed():
        return False
    with _lock:
        if _installed:
            return True
        socket.getaddrinfo = _guarded_getaddrinfo
        socket.create_connection = _guarded_create_connection
        _installed = True
    logger.info("local-only mode: outbound network limited to 127.0.0.1 / localhost")
    return True


def uninstall_local_only_guard() -> None:
    global _installed
    with _lock:
        socket.getaddrinfo = _original_getaddrinfo
        socket.create_connection = _original_create_connection
        _installed = False


def refused_hosts() -> list[str]:
    with _lock:
        return sorted(_refused)
