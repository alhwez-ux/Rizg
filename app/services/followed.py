from __future__ import annotations

import json
import threading
from pathlib import Path

from app.models.screener import normalize_tasi_symbol
from app.services.shariah import is_debt_instrument, is_prohibited, is_unlisted_symbol

_DEFAULT_PATH = Path("data/followed.json")
_MAX_SYMBOLS = 500


class FollowedCompanies:
    """The single user's radar follow-list, shared by every device."""

    def __init__(self, path: Path | None = None, *, max_symbols: int = _MAX_SYMBOLS) -> None:
        self._path = path or _DEFAULT_PATH
        self._max = max_symbols
        self._guard = threading.RLock()
        self._saved = False
        self._companies: list[dict[str, str]] = []
        self._removed: list[str] = []
        self._load()

    def snapshot(self) -> dict[str, object]:
        with self._guard:
            companies = _clean(self._companies, self._max)
            return {
                "saved": self._saved,
                "companies": [dict(item) for item in companies],
                "removed": list(self._removed),
            }

    def replace(
        self,
        companies: list[dict[str, str]],
        removed: list[str] | None = None,
        added: list[str] | None = None,
        cleared: bool = False,
    ) -> dict[str, object]:
        """Keep every stored name unless this save explicitly deletes it.

        A shorter company list is not a delete. ``removed`` and ``cleared`` are
        the only ways a name leaves the book. ``added`` puts a deleted name back.
        """
        cleaned = _clean(companies, self._max)
        explicit_removed = _symbols(removed)
        explicit_added = set(_symbols(added))
        with self._guard:
            gone = set(self._removed)
            if cleared:
                gone.update(item["symbol"] for item in self._companies)
            gone.update(explicit_removed)
            gone.difference_update(explicit_added)
            ordered: list[dict[str, str]] = []
            seen: set[str] = set()
            for item in cleaned:
                symbol = item["symbol"]
                if symbol in seen or (symbol in gone and symbol not in explicit_added):
                    continue
                seen.add(symbol)
                ordered.append(item)
            if not cleared:
                for item in self._companies:
                    symbol = item["symbol"]
                    if symbol in seen or symbol in gone:
                        continue
                    seen.add(symbol)
                    ordered.append(dict(item))
            self._companies = ordered[: self._max]
            kept = {item["symbol"] for item in self._companies}
            self._removed = sorted(symbol for symbol in gone if symbol not in kept)
            self._saved = True
            self._save()
            return self.snapshot()

    def _load(self) -> None:
        if not self._path.exists():
            return
        try:
            payload = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return
        if not isinstance(payload, dict):
            return
        raw = payload.get("companies")
        if not isinstance(raw, list):
            return
        self._companies = _clean(raw, self._max)
        kept = {item["symbol"] for item in self._companies}
        self._removed = [symbol for symbol in _symbols(payload.get("removed")) if symbol not in kept]
        self._saved = True

    def _save(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._path.write_text(
            json.dumps(
                {"saved": True, "companies": self._companies, "removed": self._removed},
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )


def _symbols(values: object) -> list[str]:
    if not isinstance(values, list):
        return []
    cleaned: list[str] = []
    seen: set[str] = set()
    for value in values:
        try:
            symbol = normalize_tasi_symbol(str(value))
        except ValueError:
            continue
        if symbol in seen:
            continue
        seen.add(symbol)
        cleaned.append(symbol)
    return cleaned


def _clean(companies: list[dict[str, str]], limit: int) -> list[dict[str, str]]:
    cleaned: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in companies:
        if not isinstance(item, dict):
            continue
        try:
            symbol = normalize_tasi_symbol(str(item.get("symbol") or ""))
        except ValueError:
            continue
        if (
            is_unlisted_symbol(symbol)
            or is_prohibited(symbol)
            or is_debt_instrument(symbol, str(item.get("name") or ""))
            or symbol in seen
        ):
            continue
        seen.add(symbol)
        name = str(item.get("name") or item.get("symbolName") or "").strip()
        cleaned.append({"symbol": symbol, "name": name or symbol})
        if len(cleaned) >= limit:
            break
    return cleaned
