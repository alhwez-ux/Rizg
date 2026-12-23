"""Cross-device paper portfolio store.

Each record is keyed by ``open:<id>`` or ``closed:<id>`` and carries ``updatedAt`` (ms), ``rev`` and an
optional ``deletedAt`` tombstone. The newer stamp wins; on a tie the higher rev wins, then the tombstone,
so a stale device can never resurrect a deleted lot.
"""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

STORE_PATH = Path(__file__).resolve().parents[2] / "data" / "portfolio_sync.json"
TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000

_lock = threading.Lock()


def _stamp(record: dict[str, Any]) -> tuple[float, int, int]:
    updated = float(record.get("updatedAt") or 0)
    deleted = float(record.get("deletedAt") or 0)
    return (max(updated, deleted), int(record.get("rev") or 0), 1 if deleted else 0)


def _valid(record: Any) -> bool:
    return isinstance(record, dict) and (isinstance(record.get("data"), dict) or record.get("deletedAt"))


def merge_docs(stored: dict[str, Any], incoming: dict[str, Any]) -> tuple[dict[str, Any], int]:
    """Merge ``incoming`` into ``stored``. Returns the merged doc and how many incoming edits lost."""
    records: dict[str, Any] = dict(stored.get("records") or {})
    conflicts = 0
    for key, record in (incoming.get("records") or {}).items():
        if not _valid(record):
            continue
        prior = records.get(key)
        if prior is None or _stamp(record) > _stamp(prior):
            records[key] = record
        elif _stamp(record) < _stamp(prior) and record != prior:
            conflicts += 1
    capital = stored.get("capital")
    offered = incoming.get("capital")
    if isinstance(offered, dict) and (
        not isinstance(capital, dict) or float(offered.get("updatedAt") or 0) > float(capital.get("updatedAt") or 0)
    ):
        capital = offered
    return {"capital": capital, "records": records}, conflicts


def _prune(doc: dict[str, Any], now_ms: float) -> dict[str, Any]:
    records = {
        key: record
        for key, record in doc["records"].items()
        if not record.get("deletedAt") or now_ms - float(record["deletedAt"]) < TOMBSTONE_TTL_MS
    }
    return {**doc, "records": records}


def read_state(path: Path = STORE_PATH) -> dict[str, Any]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = {}
    doc = raw.get("doc") if isinstance(raw, dict) else None
    return {
        "rev": int(raw.get("rev") or 0) if isinstance(raw, dict) else 0,
        "doc": doc if isinstance(doc, dict) else {"capital": None, "records": {}},
    }


def apply_push(incoming: dict[str, Any], now_ms: float, path: Path = STORE_PATH) -> dict[str, Any]:
    with _lock:
        state = read_state(path)
        merged, conflicts = merge_docs(state["doc"], incoming)
        merged = _prune(merged, now_ms)
        changed = merged != state["doc"]
        rev = state["rev"] + 1 if changed else state["rev"]
        if changed:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps({"rev": rev, "doc": merged}, ensure_ascii=False), encoding="utf-8")
            tmp.replace(path)
        return {"rev": rev, "doc": merged, "conflicts": conflicts}
