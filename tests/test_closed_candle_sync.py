from datetime import date, timedelta

from app.services.history_fallback import history_day, missing_completed_bars, refill_history
from app.services.last_quotes import LastQuoteBook
from app.services.pre_spike_radar import STATUS_BLOCKED, evaluate_pre_spike, scan_pre_spike_radar


def _bar(day: str, close: float) -> dict:
    return {
        "date": day,
        "open": round(close - 0.15, 2),
        "high": round(close + 0.05, 2),
        "low": round(close - 0.20, 2),
        "close": close,
        "volume": 1000.0,
        "complete": True,
    }


def _series(end: date, close: float, sessions: int = 22) -> list[dict]:
    rows = []
    day = end
    made = 0
    while made < sessions:
        if day.weekday() not in {4, 5}:
            rows.append(_bar(day.isoformat(), close))
            made += 1
        day -= timedelta(days=1)
    rows.reverse()
    return rows


class _Feed:
    def __init__(self, book: LastQuoteBook) -> None:
        self._quotes = book

    def daily_closes(self, symbol: str) -> list[dict]:
        return list(self._quotes.close_history(symbol) or [])

    def main_market_symbols(self) -> list[str]:
        return ["1120"]

    def _universe_symbols(self) -> list[str]:
        return ["1120", "1325"]

    def import_close_history(self, bars: list[dict]) -> int:
        return self._quotes.merge_history(bars, keep_today=False)


def test_closed_scan_uses_candle_close_when_cached_quote_is_stale(monkeypatch) -> None:
    monkeypatch.setattr("app.services.pre_spike_radar.session_phase", lambda moment=None: "weekend")
    monkeypatch.setattr(
        "app.services.pre_spike_radar.latest_completed_session",
        lambda moment=None: date(2026, 12, 31),
    )
    bars = _series(date(2026, 12, 31), 58.70)
    reading = evaluate_pre_spike(
        "1120",
        bars,
        {"last_price": 60.20, "session_date": "2026-10-21", "daily_history": bars},
    )
    assert reading is None or reading["last_price"] == 58.70
    if reading is not None:
        assert reading.get("note") != "السعر المعروض لا يطابق إغلاق الشمعة المعتمدة"


def test_closed_scan_still_blocks_when_candles_lag_the_close(monkeypatch) -> None:
    monkeypatch.setattr("app.services.pre_spike_radar.session_phase", lambda moment=None: "weekend")
    monkeypatch.setattr(
        "app.services.pre_spike_radar.latest_completed_session",
        lambda moment=None: date(2026, 12, 31),
    )
    bars = _series(date(2026, 12, 29), 58.20)
    reading = evaluate_pre_spike(
        "1120",
        bars,
        {"last_price": 60.20, "daily_history": bars},
    )
    assert reading is not None
    assert reading["status"] == "BLOCKED_BASIS"
    assert reading["last_price"] == 58.20
    assert reading.get("note") == "سجل الشموع لا يغطي جلسة الإغلاق المعتمدة"


def test_refill_imports_missing_close_days_and_aligns_quote(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr("app.services.history_fallback.latest_completed_session", lambda moment=None: date(2026, 12, 31))
    monkeypatch.setattr("app.services.history_fallback._closed_like", lambda: True)
    book = LastQuoteBook(tmp_path / "quotes.json")
    book.merge_history(
        [
            {
                "symbol": "1120",
                "date": "2026-12-29",
                "open": 58.5,
                "high": 58.65,
                "low": 58.15,
                "close": 58.2,
                "volume": 10,
                "source": "tickerchart",
            },
        ],
        keep_today=False,
    )
    book.apply_closes([{"symbol": "1120", "last_price": 60.2, "session_date": "2026-10-21"}])
    book.merge_history(
        [
            {
                "symbol": "1325",
                "date": "2026-12-29",
                "open": 2.93,
                "high": 2.98,
                "low": 2.90,
                "close": 2.94,
                "volume": 10,
                "source": "tickerchart",
            },
        ],
        keep_today=False,
    )
    feed = _Feed(book)

    asked: list[str] = []

    def fetcher(symbols, completed=None):
        del completed
        asked.extend(str(symbol) for symbol in symbols)
        rows = [
            {
                "symbol": "1120",
                "date": "2026-12-29",
                "open": 58.5,
                "high": 58.65,
                "low": 57.75,
                "close": 57.95,
                "volume": 11,
                "source": "yahoo",
            },
            {
                "symbol": "1120",
                "date": "2026-12-30",
                "close": 58.55,
                "volume": 12,
                "source": "yahoo",
            },
            {
                "symbol": "1120",
                "date": "2026-12-30",
                "open": 58.15,
                "high": 58.8,
                "low": 58.05,
                "close": 58.55,
                "volume": 12,
                "source": "yahoo",
            },
            {
                "symbol": "1120",
                "date": "2026-12-31",
                "open": 58.5,
                "high": 58.7,
                "low": 58.15,
                "close": 58.7,
                "volume": 13,
                "source": "yahoo",
            },
        ]
        if "1325" in asked:
            rows.extend(
                [
                    {
                        "symbol": "1325",
                        "date": "2026-12-30",
                        "open": 2.94,
                        "high": 2.99,
                        "low": 2.92,
                        "close": 2.96,
                        "volume": 14,
                        "source": "yahoo",
                    },
                    {
                        "symbol": "1325",
                        "date": "2026-12-31",
                        "open": 2.96,
                        "high": 3.00,
                        "low": 2.94,
                        "close": 2.98,
                        "volume": 15,
                        "source": "yahoo",
                    },
                ]
            )
        return rows

    imported = refill_history(feed, fetcher=fetcher)
    assert "1325" in asked
    assert imported >= 2
    assert history_day(feed) == "2026-12-31"
    quote = book.get("1120") or {}
    assert float(quote.get("last_price")) == 58.7
    assert str(quote.get("session_date"))[:10] == "2026-12-31"
    steel = [bar for bar in feed.daily_closes("1325") if str(bar.get("date"))[:10] == "2026-12-31"]
    assert steel and float(steel[0]["close"]) == 2.98
    kept = missing_completed_bars(feed, fetcher(["1120"]), date(2026, 12, 31))
    assert kept == []
    dec29 = [bar for bar in feed.daily_closes("1120") if str(bar.get("date"))[:10] == "2026-12-29"]
    assert dec29 and float(dec29[0]["close"]) == 58.2


def test_closed_scan_reports_session_basis_and_status_counts(monkeypatch) -> None:
    monkeypatch.setattr("app.services.pre_spike_radar.session_phase", lambda moment=None: "weekend")
    monkeypatch.setattr(
        "app.services.pre_spike_radar.latest_completed_session",
        lambda moment=None: date(2026, 12, 31),
    )
    ready_bars = _series(date(2026, 12, 31), 58.70)
    blocked_bars = _series(date(2026, 12, 29), 58.20)
    payload = scan_pre_spike_radar(
        snapshots=[
            {"symbol": "1120", "name": "الراجحي", "history": ready_bars, "daily_history": ready_bars, "last_price": 60.20},
            {"symbol": "2222", "name": "أرامكو السعودية", "history": blocked_bars, "daily_history": blocked_bars, "last_price": 26.44},
        ]
    )
    assert payload["session_date"] == "2026-12-31"
    assert payload["data_as_of"] == "2026-12-31"
    counts = payload["status_counts"]
    assert counts[STATUS_BLOCKED] == 1
    assert counts["PRE_SPIKE_READY"] + counts["WATCH"] + counts["TRAP_WARNING"] + counts[STATUS_BLOCKED] == payload["count"]
    blocked = [row for row in payload["data"] if row["status"] == STATUS_BLOCKED]
    assert blocked and blocked[0]["symbol"] == "2222"
    rajhi = next(row for row in payload["data"] if row["symbol"] == "1120")
    assert rajhi["last_price"] == 58.70
    assert rajhi["status"] != STATUS_BLOCKED
