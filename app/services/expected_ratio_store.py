"""Saved post-close forecast used by the next session's opening monitor."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any, Mapping

from app.services.expected_ratios import FORMULA_VERSION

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
        if not symbol or not trigger or _blocked(symbol, item.get("shariah_status"), item.get("name")):
            continue
        factors = item.get("factors") if isinstance(item.get("factors"), Mapping) else {}
        rows.append(
            {
                "symbol": symbol,
                "name": str(item.get("name") or symbol),
                "trigger_price": trigger,
                "confidence": int(item.get("confidence") or 0),
                "shariah_status": item.get("shariah_status"),
                "shariah_label": str(item.get("shariah_label") or ""),
                "session_date": str(item.get("session_date") or session_date)[:10],
                "factors": {
                    key: float(factors[key])
                    for key in ("clv", "rvol", "vcp", "proximity", "fundamental")
                    if _finite(factors.get(key))
                },
            }
        )
    body = {
        "formula_version": FORMULA_VERSION,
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
    if payload.get("formula_version") != FORMULA_VERSION:
        return None
    payload["rows"] = [
        row
        for row in payload["rows"]
        if isinstance(row, dict) and not _blocked(str(row.get("symbol") or ""), row.get("shariah_status"), row.get("name"))
    ]
    return payload


def _blocked(symbol: str, status: object, name: object = None) -> bool:
    from app.services.shariah import is_debt_instrument, is_prohibited

    if is_prohibited(symbol) or is_debt_instrument(symbol, None if name is None else str(name)):
        return True
    label = str(status or "").strip().upper()
    return label in {"PROHIBITED", "HARAM", "محرم", "محرّم"}


def _finite(value: object) -> bool:
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return False
    return number == number and abs(number) != float("inf")
