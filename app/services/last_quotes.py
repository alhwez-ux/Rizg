"""Persist last TickChart prints and rolling daily close/volume history."""

from __future__ import annotations

import json
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.tasi_clock import latest_completed_session, now_riyadh, session_phase

_DEFAULT_PATH = Path("data/tickchart_last_quotes.json")
_BUNDLED_TAPE = Path(__file__).resolve().parents[1] / "data" / "tasi_close_tape.json"
_HISTORY_LIMIT = 90
TICKERCHART_SOURCE = "tickerchart"
YAHOO_SOURCE = "yahoo"


class LastQuoteBook:
    def __init__(self, path: Path | None = None) -> None:
        self._path = path or _DEFAULT_PATH
        self._guard = threading.RLock()
        self._quotes: dict[str, dict[str, Any]] = {}
        self._history: dict[str, list[dict[str, Any]]] = {}
        self._dirty = False
        self._load()
        if path is None and not self._quotes:
            self.seed_bundled_tape()

    @property
    def path(self) -> Path:
        return self._path

    def remember(
        self,
        symbol: str,
        price: Any,
        *,
        volume: Any = None,
        session_date: date | None = None,
        market_time: Any = None,
        persist: bool = True,
    ) -> None:
        self.apply_closes(
            [
                {
                    "symbol": symbol,
                    "last_price": price,
                    "volume": volume,
                    "session_date": session_date,
                    "market_time": market_time,
                }
            ],
            accumulate_volume=True,
            persist=persist,
        )

    def apply_closes(
        self,
        rows: list[dict[str, Any]],
        *,
        accumulate_volume: bool = False,
        persist: bool = True,
    ) -> int:
        """Store last-close quotes in one write. Volume is replaced unless accumulating prints."""

        applied = 0
        day_default = now_riyadh().date()
        with self._guard:
            for item in rows:
                ticker, number, extras = _close_row(item)
                if not ticker or number is None:
                    continue
                qty = extras.get("volume")
                session_date = extras.pop("session_date", None)
                if isinstance(session_date, date):
                    day = session_date.isoformat()
                    dated = True
                elif session_date:
                    day = str(session_date)[:10]
                    dated = len(day) >= 10
                else:
                    day = day_default.isoformat()
                    dated = False
                previous = self._quotes.get(ticker) or {}
                if not dated and previous.get("close_source") == "session":
                    continue
                stored_time = _market_clock(previous.get("market_time"))
                incoming_time = _market_clock(extras.get("market_time"))
                same_session = str(previous.get("session_date") or "")[:10] == day
                if same_session and stored_time is not None and (incoming_time is None or incoming_time < stored_time):
                    continue
                row: dict[str, Any] = {
                    "symbol": ticker,
                    "last_price": number,
                    "session_date": day,
                    "at": datetime.now(timezone.utc).isoformat(),
                }
                if qty and qty > 0:
                    row["volume"] = qty
                extra_keys = (
                    "value_traded",
                    "change_percent",
                    "prev_close",
                    "high",
                    "low",
                    "open",
                    "liquidity_flow",
                )
                new_session = bool(dated and str(previous.get("session_date") or "")[:10] not in {"", day})
                for key in extra_keys:
                    value = extras.get(key)
                    if value is not None:
                        row[key] = value
                    elif not new_session and previous.get(key) is not None:
                        row[key] = previous[key]
                if extras.get("net_flow") is not None:
                    row["net_flow"] = extras.get("net_flow")
                elif not new_session and previous.get("net_flow") is not None:
                    row["net_flow"] = previous["net_flow"]
                if dated:
                    row["close_source"] = "session"
                elif previous.get("close_source"):
                    row["close_source"] = previous["close_source"]
                if incoming_time is not None:
                    row["market_time"] = incoming_time.astimezone(timezone.utc).isoformat()
                elif not new_session and previous.get("market_time"):
                    row["market_time"] = previous["market_time"]
                if accumulate_volume:
                    prev_volume = previous.get("volume")
                    if qty and qty > 0:
                        row["volume"] = float(prev_volume or 0) + qty if prev_volume else qty
                    elif prev_volume:
                        row["volume"] = prev_volume
                elif row.get("volume") is None and previous.get("volume") is not None:
                    row["volume"] = previous["volume"]
                _fit_session_range(row, previous, number, new_session=new_session)
                self._quotes[ticker] = row
                applied += 1
                if not dated:
                    continue
                bars = list(self._history.get(ticker) or [])
                if bars and str(bars[-1].get("date")) == day:
                    bars[-1]["close"] = number
                    if qty and qty > 0:
                        current = float(bars[-1].get("volume") or 0)
                        bars[-1]["volume"] = current + qty if accumulate_volume else qty
                else:
                    bars.append({"date": day, "close": number, "volume": qty if qty and qty > 0 else 0.0})
                if item.get("source") == TICKERCHART_SOURCE:
                    bars[-1]["source"] = TICKERCHART_SOURCE
                    for key in ("open", "high", "low"):
                        value = _positive(row.get(key))
                        if value is not None:
                            bars[-1][key] = value
                self._history[ticker] = bars[-_HISTORY_LIMIT:]
            if applied:
                self._dirty = True
                if persist:
                    self._save_locked()
        return applied

    def flush(self) -> None:
        with self._guard:
            if self._dirty:
                self._save_locked()

    def get(self, symbol: str) -> dict[str, Any] | None:
        ticker = str(symbol or "").strip().upper()
        with self._guard:
            row = self._quotes.get(ticker)
            return dict(row) if row else None

    def price(self, symbol: str) -> float | None:
        row = self.get(symbol)
        if not row:
            return None
        try:
            number = float(row.get("last_price"))
        except (TypeError, ValueError):
            return None
        return number if number > 0 else None

    def is_session_print(self, symbol: str, *, day: date | None = None) -> bool:
        """True only for a dated print stored for today's session."""

        row = self.get(symbol)
        if not row or row.get("close_source") != "session":
            return False
        today = (day or now_riyadh().date()).isoformat()
        return str(row.get("session_date") or "")[:10] == today

    def session_last(self, symbol: str, *, day: date | None = None) -> float | None:
        """Last traded price stored for today's session, not an older completed close."""

        row = self.get(symbol)
        if not row:
            return None
        session_day = str(row.get("session_date") or "")[:10]
        today = (day or now_riyadh().date()).isoformat()
        if session_day != today:
            return None
        return _positive(row.get("last_price"))

    def session_change(self, symbol: str, price: Any) -> float | None:
        """Percent move from the previous measured session close to this price."""

        current = _positive(price)
        previous = self.previous_session_close(symbol, current)
        if current is None or previous is None or previous <= 0:
            return None
        return round(((current - previous) / previous) * 100, 4)

    def previous_session_close(self, symbol: str, price: Any = None) -> float | None:
        """Close of the trading session immediately before the price being shown.

        An older bar is never used as yesterday, and a repeated price is not matched
        back to the last time that same print appeared.
        """

        current = _positive(price)
        row = self.get(symbol) or {}
        ordered = _dated_closes(self.close_history(symbol))
        shown_day = ""
        if ordered and current is not None and _same_price(ordered[-1][1], current):
            shown_day = ordered[-1][0]
        if len(shown_day) < 10:
            shown_day = str(row.get("session_date") or "")[:10]
        if len(shown_day) < 10 or not ordered:
            return None if ordered else _positive(row.get("prev_close"))
        earlier = [(day, close) for day, close in ordered if day < shown_day]
        if not earlier:
            return None
        prev_day, prev_close = earlier[-1]
        expected = _previous_trading_day(date.fromisoformat(shown_day)).isoformat()
        if prev_day != expected:
            return None
        return prev_close

    def stale_snapshot(self, symbol: str) -> dict[str, Any]:
        """`قراءة محفوظة` when the stored print predates the last completed TASI session."""

        row = self.get(symbol) or {}
        read_date = str(row.get("session_date") or "")[:10] or None
        if read_date is None or len(read_date) < 10:
            return {"is_stale_snapshot": False, "read_date": read_date}
        stale = read_date < latest_completed_session().isoformat()
        return {"is_stale_snapshot": stale, "read_date": read_date}

    def display_price(self, symbol: str) -> float | None:
        """Price shown across the platform: today's print while the session is on, otherwise the completed close."""

        if session_phase() in {"preopen", "open", "auction"}:
            current = self.session_last(symbol)
            if current:
                return current
        return self.official_close(symbol) or self.price(symbol)

    def official_close(self, symbol: str) -> float | None:
        """Newest daily close on or before the last completed TASI session."""

        ticker = str(symbol or "").strip().upper()
        cutoff = latest_completed_session().isoformat()
        with self._guard:
            quote = dict(self._quotes.get(ticker) or {})
            bars = [dict(row) for row in self._history.get(ticker) or []]
        best_price: float | None = None
        best_day = ""
        quote_price = _positive(quote.get("last_price"))
        quote_day = str(quote.get("session_date") or "")[:10]
        if quote_price is not None and quote_day and quote_day <= cutoff:
            best_price = quote_price
            best_day = quote_day
        for bar in bars:
            bar_day = str(bar.get("date") or "")[:10]
            bar_price = _positive(bar.get("close"))
            if bar_price is None or not bar_day or bar_day > cutoff:
                continue
            if not best_day or bar_day >= best_day:
                best_price = bar_price
                best_day = bar_day
        return best_price

    def snapshot(self) -> list[dict[str, Any]]:
        with self._guard:
            return [dict(row) for row in self._quotes.values()]

    def close_history(self, symbol: str) -> list[dict[str, Any]]:
        ticker = str(symbol or "").strip().upper()
        with self._guard:
            return [dict(row) for row in self._history.get(ticker) or []]

    def history_snapshot(self) -> dict[str, list[dict[str, Any]]]:
        with self._guard:
            return {ticker: [dict(bar) for bar in bars] for ticker, bars in self._history.items()}

    def fingerprint(self) -> str:
        with self._guard:
            bars = sum(len(series) for series in self._history.values())
            latest = max((str(row.get("at") or "") for row in self._quotes.values()), default="")
            return f"{len(self._quotes)}:{bars}:{latest}"

    def merge_history(self, bars: list[dict[str, Any]], *, keep_today: bool = True) -> int:
        """Merge dated close/volume bars without replacing today's live quote."""

        today = now_riyadh().date().isoformat()
        applied = 0
        with self._guard:
            grouped: dict[str, list[dict[str, Any]]] = {}
            for item in bars:
                ticker = str(item.get("symbol") or "").strip().upper()
                if not is_tasi_main_symbol(ticker):
                    continue
                close = _positive(item.get("close") or item.get("last_price") or item.get("price"))
                day_raw = item.get("date") or item.get("session_date")
                day = day_raw.isoformat() if isinstance(day_raw, date) else str(day_raw or "").strip()[:10]
                if not ticker or close is None or len(day) < 10:
                    continue
                if keep_today and day >= today:
                    continue
                volume = _positive(item.get("volume") or item.get("session_volume")) or 0.0
                stored = {"date": day, "close": round(close, 2), "volume": round(volume)}
                for key in ("open", "high", "low"):
                    value = _positive(item.get(key))
                    if value is not None:
                        stored[key] = round(value, 2)
                if item.get("source") in {TICKERCHART_SOURCE, YAHOO_SOURCE}:
                    stored["source"] = item["source"]
                grouped.setdefault(ticker, []).append(stored)
            for ticker, incoming in grouped.items():
                current = {
                    str(row.get("date")): dict(row)
                    for row in self._history.get(ticker) or []
                    if isinstance(row, dict) and row.get("date")
                }
                for bar in incoming:
                    previous = current.get(bar["date"]) or {}
                    # A TickerChart session bar is the record; a public daily bar never replaces it.
                    if previous.get("source") == TICKERCHART_SOURCE and bar.get("source") != TICKERCHART_SOURCE:
                        continue
                    merged = {**previous, **bar}
                    for key in ("open", "high", "low"):
                        if key not in bar and previous.get(key) is not None:
                            merged[key] = previous[key]
                    current[bar["date"]] = merged
                    applied += 1
                ordered = sorted(current.values(), key=lambda row: str(row.get("date") or ""))
                self._history[ticker] = ordered[-_HISTORY_LIMIT:]
            if applied:
                self._dirty = True
                self._save_locked()
        return applied

    def seed_bundled_tape(self, path: Path | None = None) -> int:
        """Load the shipped TASI close book when the live file is empty (Render/boot)."""

        tape_path = path or _BUNDLED_TAPE
        if not tape_path.exists():
            return 0
        try:
            payload = json.loads(tape_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return 0
        quotes = payload.get("quotes") if isinstance(payload, dict) else None
        history = payload.get("history") if isinstance(payload, dict) else None
        if not isinstance(quotes, dict):
            return 0
        rows: list[dict[str, Any]] = []
        bars: list[dict[str, Any]] = []
        for raw_symbol, item in quotes.items():
            ticker = str(raw_symbol or "").strip().upper()
            if not is_tasi_main_symbol(ticker) or not isinstance(item, dict):
                continue
            row = dict(item)
            row["symbol"] = ticker
            rows.append(row)
        if isinstance(history, dict):
            for raw_symbol, series in history.items():
                ticker = str(raw_symbol or "").strip().upper()
                if not is_tasi_main_symbol(ticker) or not isinstance(series, list):
                    continue
                for bar in series:
                    if isinstance(bar, dict):
                        bars.append({**bar, "symbol": ticker})
        applied = self.apply_closes(rows) if rows else 0
        self.merge_history(bars, keep_today=True)
        return applied

    def _load(self) -> None:
        if not self._path.exists():
            return
        try:
            payload = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return
        rows = payload.get("quotes") if isinstance(payload, dict) else payload
        history = payload.get("history") if isinstance(payload, dict) else {}
        if isinstance(rows, dict):
            for key, value in rows.items():
                if isinstance(value, dict) and value.get("last_price"):
                    self._quotes[str(key).upper()] = dict(value)
        if isinstance(history, dict):
            for key, bars in history.items():
                if isinstance(bars, list):
                    self._history[str(key).upper()] = [dict(bar) for bar in bars if isinstance(bar, dict)]

    def _save(self) -> None:
        with self._guard:
            self._save_locked()

    def _save_locked(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"quotes": self._quotes, "history": self._history}
        tmp = self._path.with_suffix(self._path.suffix + ".tmp")
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self._path)
        self._dirty = False


_RANGE_BAND = 0.10


def _plausible_session_print(value: float | None, price: float | None) -> bool:
    if value is None or value <= 0:
        return False
    if price is None or price <= 0:
        return True
    return price * (1 - _RANGE_BAND) <= value <= price * (1 + _RANGE_BAND)


def _fit_session_range(row: dict[str, Any], previous: dict[str, Any], price: float, *, new_session: bool) -> None:
    """Keep the widest same-session high and low. A print far from the last price is dropped."""

    kept_high = None if new_session else _positive(previous.get("high"))
    kept_low = None if new_session else _positive(previous.get("low"))
    high = _session_extreme(_positive(row.get("high")), kept_high, price, higher=True)
    low = _session_extreme(_positive(row.get("low")), kept_low, price, higher=False)
    if high is None:
        row.pop("high", None)
    else:
        row["high"] = high
    if low is None:
        row.pop("low", None)
    else:
        row["low"] = low


def _session_extreme(incoming: float | None, kept: float | None, price: float, *, higher: bool) -> float | None:
    published = [value for value in (incoming, kept) if value is not None and value > 0]
    if not published:
        return None
    values = [value for value in (*published, price) if _plausible_session_print(value, price)]
    if not values:
        return None
    return max(values) if higher else min(values)


def _close_row(item: dict[str, Any]) -> tuple[str, float | None, dict[str, Any]]:
    ticker = str(item.get("symbol") or "").strip().upper()
    price = _positive(item.get("last_price") or item.get("close") or item.get("price"))
    extras: dict[str, Any] = {
        "volume": _positive(item.get("volume") or item.get("session_volume")),
        "value_traded": _positive(item.get("value_traded") or item.get("session_value")),
        "change_percent": _number(item.get("change_percent") or item.get("price_change_pct")),
        "net_flow": _number(item.get("net_flow")),
        "prev_close": _positive(item.get("prev_close")),
        "high": _positive(item.get("high") or item.get("session_high")),
        "low": _positive(item.get("low") or item.get("session_low")),
        "open": _positive(item.get("open") or item.get("session_open")),
        "liquidity_flow": _number(item.get("liquidity_flow")),
        "session_date": item.get("session_date"),
        "market_time": item.get("market_time"),
    }
    return ticker, price, extras


def _previous_trading_day(day: date) -> date:
    cursor = day - timedelta(days=1)
    while cursor.weekday() in {4, 5}:
        cursor -= timedelta(days=1)
    return cursor


def _dated_closes(history: list[dict[str, Any]]) -> list[tuple[str, float]]:
    ordered: list[tuple[str, float]] = []
    for bar in history:
        day = str(bar.get("date") or "")[:10]
        close = _positive(bar.get("close"))
        if close is None or len(day) < 10:
            continue
        ordered.append((day, close))
    ordered.sort(key=lambda item: item[0])
    return ordered


def _market_clock(value: Any) -> datetime | None:
    """Exchange time of a print. A missing stamp is not treated as 'now'."""

    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, (int, float)) and value > 1_000_000_000:
        return datetime.fromtimestamp(float(value), tz=timezone.utc)
    if isinstance(value, str) and value.strip():
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    return None


def _same_price(left: float, right: float) -> bool:
    return abs(left - right) <= max(abs(right) * 0.0001, 0.0001)


def _positive(value: Any) -> float | None:
    number = _number(value)
    return number if number is not None and number > 0 else None


def _number(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or abs(number) == float("inf"):
        return None
    return number
