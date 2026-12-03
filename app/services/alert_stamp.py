"""One Asia/Riyadh emit instant per alert, reused on later polls."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from app.services.tasi_clock import TASI_TZ, now_riyadh

_SURGE_ID = re.compile(r"^surge-[A-Z0-9]+-(\d+)$")


class AlertEmitClock:
    """Remember the first emit time for a stable alert key.

    Surge ids already embed the unix emit instant, so those are never restamped.
    Other notices are keyed by id plus the Riyadh session day. A notice with no
    id uses symbol, kind, and that session day so a refresh cannot mint a new clock.
    """

    def __init__(self) -> None:
        self._seen: dict[str, str] = {}

    def stamp_all(self, notices: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [self.stamp(notice) for notice in notices]

    def stamp(self, notice: dict[str, Any]) -> dict[str, Any]:
        row = dict(notice)
        notice_id = str(row.get("id") or "").strip()
        surge = _SURGE_ID.match(notice_id)
        if surge:
            moment = datetime.fromtimestamp(int(surge.group(1)), tz=TASI_TZ).replace(microsecond=0)
            row["at"] = moment.isoformat()
            self._seen[notice_id] = row["at"]
            return row
        key = _emit_key(row, notice_id)
        if not notice_id:
            row["id"] = key.split("@", 1)[0]
        stored = self._seen.get(key)
        if stored is None:
            stored = _fixed_iso(row.get("at")) or now_riyadh().replace(microsecond=0).isoformat()
            self._seen[key] = stored
        row["at"] = stored
        return row


def _emit_key(notice: dict[str, Any], notice_id: str) -> str:
    session = now_riyadh().date().isoformat()
    if notice_id:
        return f"{notice_id}@{session}"
    symbol = str(notice.get("symbol") or "").strip().upper()
    kind = str(notice.get("kind") or "").strip() or "opportunity"
    return f"{kind}-{symbol}@{session}"


def _fixed_iso(value: Any) -> str | None:
    text = str(value or "").strip()
    if not text:
        return None
    try:
        moment = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=TASI_TZ)
    return moment.astimezone(TASI_TZ).replace(microsecond=0).isoformat()
