"""Saved post-close forecast used by the next session's opening monitor."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any, Mapping

_DEFAULT_PATH = Path("data/expected_ratio_snapshot.json")
_GUARD = threading.RLock()


def save_expected_snapshot(payload: Mapping[str, Any], path: Path | None = None) -> None:
    rows: list[dict[str, Any]] = []
    session_date = str(payload.get("session_date") or "")[:10]
    for item in payload.get("data") or []:
        if not isinstance(item, Mapping):
            continue
        symbol = str(item.get("symbol") or "").strip().upper()
        trigger = str(item.get("trigger_price") or "").strip()
        if not symbol or not trigger or _blocked(symbol, item.get("shariah_status")):
            continue
        rows.append(
            {
                "symbol": symbol,
                "name": str(item.get("name") or symbol),
                "trigger_price": trigger,
                "confidence": int(item.get("confidence") or 0),
                "shariah_status": item.get("shariah_status"),
                "shariah_label": str(item.get("shariah_label") or ""),
                "session_date": str(item.get("session_date") or session_date)[:10],
            }
        )
    body = {
        "session_date": session_date,
        "saved_at": str(payload.get("scanned_at") or ""),
        "rows": rows,
    }
    target = path or _DEFAULT_PATH
    with _GUARD:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(body, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def load_expected_snapshot(path: Path | None = None) -> dict[str, Any] | None:
    target = path or _DEFAULT_PATH
    with _GUARD:
        try:
            payload = json.loads(target.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return None
    if not isinstance(payload, dict) or not isinstance(payload.get("rows"), list):
        return None
    payload["rows"] = [
        row
        for row in payload["rows"]
        if isinstance(row, dict) and not _blocked(str(row.get("symbol") or ""), row.get("shariah_status"))
    ]
    return payload


def _blocked(symbol: str, status: object) -> bool:
    from app.services.shariah import is_prohibited

    if is_prohibited(symbol):
        return True
    label = str(status or "").strip().upper()
    return label in {"PROHIBITED", "HARAM", "محرم", "محرّم"}
