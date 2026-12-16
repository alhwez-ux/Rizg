"""Shared login generation. Logout advances it so every older device session dies."""

from __future__ import annotations

import json
import threading
from pathlib import Path

# Same gate the Next.js server sends. A public caller cannot advance the generation.
GATE = "rizg-personal-gate-v1"
_DEFAULT_PATH = Path("data/session_epoch.json")


class SessionEpoch:
    def __init__(self, path: Path | None = None) -> None:
        self._path = path or _DEFAULT_PATH
        self._guard = threading.Lock()
        self._epoch = 0

    def current(self) -> int:
        with self._guard:
            self._load()
            return self._epoch

    def revoke(self) -> int:
        with self._guard:
            self._load()
            self._epoch += 1
            self._save()
            return self._epoch

    def _load(self) -> None:
        if not self._path.exists():
            self._epoch = 0
            return
        try:
            payload = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            self._epoch = 0
            return
        raw = payload.get("epoch") if isinstance(payload, dict) else None
        if isinstance(raw, int) and not isinstance(raw, bool) and raw >= 0:
            self._epoch = raw
            return
        self._epoch = 0

    def _save(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._path.write_text(json.dumps({"epoch": self._epoch}), encoding="utf-8")
