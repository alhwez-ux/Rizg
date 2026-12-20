"""Session-close and freshness labels for alert dispatch.

Close-recommendation formulas stay in ``eod_scan``. This module only decides
whether a notice may leave as ``توصية إغلاق`` and how a live-session breakout
is titled.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

from app.services.tasi_clock import session_phase

CLOSE_RECOMMENDATION_MARK = "توصية إغلاق"
INTRADAY_PRECLOSE_TITLE = "تنبيه لحظي · قبل الإغلاق"
STALE_ALERT_TAG = "غير محدّث"


def is_close_recommendation_label(title: str | None) -> bool:
    return CLOSE_RECOMMENDATION_MARK in str(title or "")


def is_active_trading_session(moment: datetime | None = None) -> bool:
    return session_phase(moment) == "open"


def session_alert_title(title: str, moment: datetime | None = None) -> str:
    if not is_close_recommendation_label(title):
        return title
    if not is_active_trading_session(moment):
        return title
    return INTRADAY_PRECLOSE_TITLE


def tag_stale_alert_title(title: str) -> str:
    if STALE_ALERT_TAG in title:
        return title
    return f"{title} · {STALE_ALERT_TAG}"


def gate_alert_notices(
    rows: list[dict[str, Any]],
    *,
    quotes_fresh: bool,
    moment: datetime | None = None,
) -> list[dict[str, Any]]:
    """Relabel live-session close notices and hold stale dispatch."""

    phase = session_phase(moment)
    trading = phase in {"preopen", "open", "auction"}
    gated: list[dict[str, Any]] = []
    for row in rows:
        original = str(row.get("title") or "")
        title = session_alert_title(original, moment)
        if phase == "open" and is_close_recommendation_label(title):
            continue
        close_derived = is_close_recommendation_label(original) or title == INTRADAY_PRECLOSE_TITLE
        if trading and not quotes_fresh and close_derived:
            continue
        item = dict(row)
        item["title"] = title
        gated.append(item)
    return gated
