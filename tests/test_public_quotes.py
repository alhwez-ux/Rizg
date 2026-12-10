from datetime import date
from decimal import Decimal
from pathlib import Path

import httpx

from app.core.config import Settings
from app.services.last_quotes import LastQuoteBook
from app.services.liquidity_engine import LiquidityRadarEngine
from app.services.tickchart_integration import TickChartFeed


class _Broadcaster:
    async def broadcast(self, symbol: str, message: dict) -> None:
        del symbol, message

    def subscribed_symbols(self) -> set[str]:
        return set()


def _feed(tmp_path: Path) -> TickChartFeed:
    settings = Settings(
        _env_file=None,
        tickchart_api_key="test-key",
        sahmk_api_key="test-key",
        enable_mock_feed=False,
    )
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda _request: httpx.Response(200, json={})))
    return TickChartFeed(
        LiquidityRadarEngine(),
        _Broadcaster(),
        settings,
        client=client,
        quotes=LastQuoteBook(tmp_path / "quotes.json"),
    )


def test_a_partial_session_range_widens_and_an_outlier_high_is_dropped(tmp_path: Path) -> None:
    book = LastQuoteBook(tmp_path / "range.json")
    day = date(2026, 12, 6)
    book.apply_closes(
        [
            {
                "symbol": "6012",
                "last_price": 13.06,
                "high": 13.06,
                "low": 13.03,
                "open": 13.06,
                "session_date": day,
                "change_percent": -0.23,
            }
        ]
    )
    book.apply_closes(
        [
            {
                "symbol": "6012",
                "last_price": 13.29,
                "high": 16.28,
                "low": 12.88,
                "session_date": day,
                "change_percent": 0.93,
            }
        ]
    )
    row = book.get("6012") or {}
    assert row["high"] == 13.29
    assert row["low"] == 12.88
    assert row["open"] == 13.06
    assert row["change_percent"] == 0.93
    book.apply_closes(
        [
            {
                "symbol": "6012",
                "last_price": 13.20,
                "high": 13.49,
                "low": 13.10,
                "session_date": day,
            }
        ]
    )
    widened = book.get("6012") or {}
    assert widened["high"] == 13.49
    assert widened["low"] == 12.88


def test_public_quotes_fill_price_and_session_value(tmp_path: Path) -> None:
    feed = _feed(tmp_path)

    def fetcher(symbols, sessions=10):
        del symbols, sessions
        return (
            [{"symbol": "1120", "date": "2026-09-28", "close": 90.0, "volume": 800_000}],
            [
                {
                    "symbol": "1120",
                    "last_price": 96.5,
                    "volume": 1_000_000,
                    "change_percent": 1.5,
                    "net_flow": 1_500_000,
                    "session_date": date(2026, 9, 29),
                }
            ],
        )

    applied = feed.ensure_public_quotes(fetcher=fetcher)
    assert applied == 1
    assert feed._quotes.price("1120") == 96.5
    row = next(item for item in feed.market_rows() if item["symbol"] == "1120")
    assert row["last_price"] == 96.5
    assert row["value_traded"] == 96.5 * 1_000_000
    assert row["net_flow"] == 1_500_000
    tape = next(item for item in feed.quote_tape() if item["symbol"] == "1120")
    assert tape["last_price"] == 96.5
    assert tape["value_traded"] > 0


def test_newer_daily_bar_replaces_a_stale_print(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "closed")
    feed = _feed(tmp_path)
    feed._quotes.apply_closes(
        [{"symbol": "4263", "last_price": 171.5, "session_date": date(2026, 9, 14), "volume": 100}]
    )
    feed._quotes.merge_history(
        [{"symbol": "4263", "date": "2026-10-01", "close": 167.4, "volume": 50_000}],
        keep_today=False,
    )
    feed._engine.process_trade("4263", Decimal("171.50"), Decimal("10"))
    assert feed._quotes.official_close("4263") == 167.4
    report = feed.radar_report("4263")
    assert report["last_price"] == 167.4
    assert report["quote_mode"] == "last_close"
    assert report["entry"] is False


def test_dated_session_close_survives_a_later_print(tmp_path: Path, monkeypatch) -> None:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tuesday = datetime(2026, 10, 6, 0, 31, tzinfo=ZoneInfo("Asia/Riyadh"))
    monkeypatch.setattr("app.services.last_quotes.now_riyadh", lambda moment=None: tuesday)
    monkeypatch.setattr("app.services.tasi_clock.now_riyadh", lambda moment=None: tuesday)
    feed = _feed(tmp_path)
    feed._quotes.apply_closes(
        [{"symbol": "4263", "last_price": 173.0, "session_date": date(2026, 10, 5), "volume": 269_236}]
    )
    feed._quotes.apply_closes([{"symbol": "4263", "last_price": 169.0, "volume": 10}])
    assert feed._quotes.price("4263") == 173.0
    feed._quotes.apply_closes(
        [{"symbol": "4263", "last_price": 169.0, "session_date": date(2026, 10, 6), "volume": 10}]
    )
    assert feed._quotes.official_close("4263") == 173.0
    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "closed")
    feed._engine.process_trade("4263", Decimal("169"), Decimal("10"))
    assert feed.radar_report("4263")["last_price"] == 173.0


def test_open_session_uses_todays_price_not_the_prior_close(tmp_path: Path, monkeypatch) -> None:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    tuesday = datetime(2026, 10, 6, 12, 48, tzinfo=ZoneInfo("Asia/Riyadh"))
    monkeypatch.setattr("app.services.last_quotes.now_riyadh", lambda moment=None: tuesday)
    monkeypatch.setattr("app.services.tasi_clock.now_riyadh", lambda moment=None: tuesday)
    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "open")
    feed = _feed(tmp_path)
    feed._quotes.apply_closes(
        [{"symbol": "1140", "last_price": 23.42, "session_date": date(2026, 10, 5), "volume": 1_000}]
    )
    feed._quotes.apply_closes(
        [{"symbol": "1140", "last_price": 23.60, "session_date": date(2026, 10, 6), "volume": 2_000}]
    )
    feed._quotes.apply_closes(
        [{"symbol": "1831", "last_price": 4.03, "session_date": date(2026, 10, 5), "volume": 1_000}]
    )
    feed._quotes.apply_closes(
        [{"symbol": "1831", "last_price": 4.07, "session_date": date(2026, 10, 6), "volume": 2_000}]
    )
    bilad = feed.radar_report("1140")
    maharah = feed.radar_report("1831")
    assert bilad["last_price"] == 23.60
    assert maharah["last_price"] == 4.07
    tape = {row["symbol"]: row["last_price"] for row in feed.quote_tape()}
    assert tape["1140"] == 23.60
    assert tape["1831"] == 4.07
    assert feed._stored_market_row("1140")["last_price"] == 23.60
    assert feed._quotes.official_close("1140") == 23.42
    assert feed._quotes.official_close("1831") == 4.03
    monkeypatch.setattr("app.services.last_quotes.session_phase", lambda moment=None: "closed")
    assert feed._quotes.display_price("1140") == 23.42


def test_stale_tape_cannot_replace_todays_print_or_invent_the_daily_change(tmp_path: Path, monkeypatch) -> None:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    thursday = datetime(2026, 10, 15, 13, 40, tzinfo=ZoneInfo("Asia/Riyadh"))
    monkeypatch.setattr("app.services.last_quotes.now_riyadh", lambda moment=None: thursday)
    monkeypatch.setattr("app.services.tasi_clock.now_riyadh", lambda moment=None: thursday)
    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "open")
    feed = _feed(tmp_path)
    feed._quotes.merge_history(
        [
            {"symbol": "4263", "date": "2026-10-13", "close": 165.90, "volume": 100},
            {"symbol": "4263", "date": "2026-10-14", "close": 154.90, "volume": 100},
        ],
        keep_today=False,
    )
    feed._quotes.apply_closes(
        [{"symbol": "4263", "last_price": 157.6, "session_date": date(2026, 10, 15), "volume": 1_000}]
    )
    feed._engine.process_trade("4263", Decimal("165.90"), Decimal("10"))
    report = feed.radar_report("4263")
    assert report["last_price"] == 157.6
    assert report["quote_mode"] == "live"
    assert report["change_percent"] == round(((157.6 - 154.90) / 154.90) * 100, 4)
    assert abs(report["change_percent"]) < 3
    assert report["vwap"] is None
    assert report["atr"] is None
    assert report["net_flow"] == 0
    assert report["entry"] is False


def test_closed_session_does_not_keep_another_sessions_vwap_or_flow(tmp_path: Path, monkeypatch) -> None:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    after_close = datetime(2026, 10, 15, 16, 5, tzinfo=ZoneInfo("Asia/Riyadh"))
    monkeypatch.setattr("app.services.last_quotes.now_riyadh", lambda moment=None: after_close)
    monkeypatch.setattr("app.services.tasi_clock.now_riyadh", lambda moment=None: after_close)
    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "closed")
    feed = _feed(tmp_path)
    feed._quotes.merge_history(
        [
            {"symbol": "4263", "date": "2026-10-14", "close": 154.90, "volume": 100},
            {"symbol": "4263", "date": "2026-10-15", "close": 159.90, "volume": 302_195},
        ],
        keep_today=False,
    )
    feed._quotes.apply_closes(
        [{"symbol": "4263", "last_price": 159.90, "session_date": date(2026, 10, 15), "volume": 302_195, "net_flow": 4_204_892}]
    )
    feed._engine.process_trade("4263", Decimal("169.30"), Decimal("10"))
    report = feed.radar_report("4263")
    assert report["last_price"] == 159.90
    assert report["change_percent"] == round(((159.90 - 154.90) / 154.90) * 100, 4)
    assert report["vwap"] is None
    assert report["atr"] is None
    assert report["session_high"] is None
    assert report["net_flow"] == 0
    assert report["entry"] is False


def test_daily_change_uses_the_adjacent_session_not_an_older_equal_price(tmp_path: Path) -> None:
    book = LastQuoteBook(tmp_path / "quotes.json")
    book.merge_history(
        [
            {"symbol": "4263", "date": "2026-10-13", "close": 157.6, "volume": 100},
            {"symbol": "4263", "date": "2026-10-14", "close": 154.90, "volume": 100},
        ],
        keep_today=False,
    )
    book.apply_closes(
        [
            {
                "symbol": "4263",
                "last_price": 157.6,
                "session_date": date(2026, 10, 15),
                "change_percent": 7.1,
                "prev_close": 170.5,
                "volume": 1_000,
            }
        ]
    )
    assert book.previous_session_close("4263", 157.6) == 154.90
    assert book.session_change("4263", 157.6) == round(((157.6 - 154.90) / 154.90) * 100, 4)


def test_a_missing_prior_session_does_not_invent_the_daily_change(tmp_path: Path, monkeypatch) -> None:
    from datetime import datetime
    from zoneinfo import ZoneInfo

    thursday = datetime(2026, 10, 15, 13, 40, tzinfo=ZoneInfo("Asia/Riyadh"))
    monkeypatch.setattr("app.services.last_quotes.now_riyadh", lambda moment=None: thursday)
    monkeypatch.setattr("app.services.tasi_clock.now_riyadh", lambda moment=None: thursday)
    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "open")
    feed = _feed(tmp_path)
    feed._quotes.merge_history(
        [{"symbol": "4263", "date": "2026-10-13", "close": 165.90, "volume": 100}],
        keep_today=False,
    )
    feed._quotes.apply_closes(
        [
            {
                "symbol": "4263",
                "last_price": 157.6,
                "session_date": date(2026, 10, 15),
                "change_percent": 7.1,
                "prev_close": 170.5,
                "volume": 1_000,
            }
        ]
    )
    report = feed.radar_report("4263")
    assert report["last_price"] == 157.6
    assert report["change_percent"] is None


def test_a_later_tick_is_not_replaced_by_an_older_public_print(tmp_path: Path) -> None:
    book = LastQuoteBook(tmp_path / "fresh.json")
    day = date(2026, 12, 10)
    book.apply_closes(
        [
            {
                "symbol": "1120",
                "last_price": 96.4,
                "session_date": day,
                "market_time": "2026-12-10T07:20:00+00:00",
                "high": 96.5,
                "low": 95.1,
                "open": 95.2,
            }
        ]
    )
    applied = book.apply_closes(
        [
            {
                "symbol": "1120",
                "last_price": 95.8,
                "session_date": day,
                "market_time": "2026-12-10T07:05:00+00:00",
            }
        ]
    )
    assert applied == 0
    assert book.price("1120") == 96.4
    stored = book.get("1120") or {}
    assert stored.get("high") == 96.5
    assert stored.get("open") == 95.2


def test_open_session_marks_a_delayed_print_as_not_fresh(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "open")
    feed = _feed(tmp_path)
    feed._quotes.apply_closes(
        [
            {
                "symbol": "1120",
                "last_price": 96.0,
                "session_date": date(2026, 12, 10),
                "market_time": "2020-01-01T06:00:00+00:00",
            }
        ]
    )
    status = feed.status()
    assert status["quotes_fresh"] is False
    assert status["quote_mode"] == "last_close"


def test_open_session_refresh_replaces_the_book_and_stamps_the_sync(tmp_path: Path, monkeypatch) -> None:
    from app.services.tasi_clock import now_riyadh

    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "open")
    feed = _feed(tmp_path)
    today = now_riyadh().date()

    def fetcher(_symbols):
        return [
            {
                "symbol": "1120",
                "last_price": 62.3,
                "volume": 1_000_000,
                "change_percent": -1.2,
                "session_date": today,
            }
        ]

    assert feed.refresh_live_session(force=True, fetcher=fetcher) == 1
    assert feed._quotes.is_session_print("1120")
    tape = next(item for item in feed.quote_tape() if item["symbol"] == "1120")
    assert tape["last_price"] == 62.3
    assert tape["quote_mode"] == "live"
    assert feed.status()["quote_mode"] == "live"
    assert feed.status()["last_sync_at"]


def test_closed_refresh_replaces_the_intraday_print_with_the_official_close(tmp_path: Path, monkeypatch) -> None:
    from datetime import timedelta

    from app.services.tasi_clock import now_riyadh

    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "closed")
    feed = _feed(tmp_path)
    today = now_riyadh().date()
    feed._quotes.apply_closes(
        [{"symbol": "1120", "last_price": 62.3, "session_date": today, "volume": 10}]
    )

    def fetcher(symbols, sessions=10):
        del symbols, sessions
        return [], [{"symbol": "1120", "last_price": 60.0, "volume": 5, "session_date": today, "change_percent": -1.1}]

    assert feed.ensure_public_quotes(force=True, fetcher=fetcher) == 1
    assert feed._quotes.price("1120") == 60.0
    assert feed._quotes.display_price("1120") == 60.0

    def older(symbols, sessions=10):
        del symbols, sessions
        return [], [{"symbol": "1120", "last_price": 55.0, "volume": 5, "session_date": today - timedelta(days=1)}]

    assert feed.ensure_public_quotes(force=True, fetcher=older) == 0
    assert feed._quotes.price("1120") == 60.0


def test_closed_scan_keeps_the_official_close_when_the_tape_is_still_intraday(tmp_path: Path, monkeypatch) -> None:
    from app.services.entry_snapshot_store import live_last_index
    from app.services.tasi_clock import now_riyadh

    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "closed")
    monkeypatch.setattr("app.services.entry_snapshot_store.session_phase", lambda moment=None: "closed")
    feed = _feed(tmp_path)
    today = now_riyadh().date()
    feed._quotes.apply_closes(
        [{"symbol": "1120", "last_price": 78.62, "session_date": today, "volume": 1000, "change_percent": -3.2}]
    )

    class _Tape:
        def snapshot(self) -> dict:
            return {"last_price": 81.28}

    feed._tapes["1120"] = _Tape()
    row = next(item for item in feed._close_snapshots() if item["symbol"] == "1120")
    assert row["last_price"] == 78.62
    assert live_last_index(feed._quotes, feed._tapes)["1120"] == 78.62


def test_closed_session_does_not_fetch_live_prints(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "closed")
    feed = _feed(tmp_path)
    called = {"n": 0}

    def fetcher(_symbols):
        called["n"] += 1
        return [{"symbol": "1120", "last_price": 1, "session_date": date(2026, 10, 11)}]

    assert feed.refresh_live_session(force=True, fetcher=fetcher) == 0
    assert called["n"] == 0


def test_public_quote_refresh_reaches_later_symbols(tmp_path: Path) -> None:
    feed = _feed(tmp_path)
    seen: list[list[str]] = []

    def fetcher(symbols, sessions=10):
        del sessions
        seen.append(list(symbols))
        return [], []

    for _ in range(12):
        feed.ensure_public_quotes(fetcher=fetcher)
    assert any("4263" in batch for batch in seen)
    assert seen[0] != seen[1]


def test_open_session_shows_the_tickchart_print_not_the_cached_close(tmp_path: Path, monkeypatch) -> None:
    import asyncio
    from datetime import datetime
    from zoneinfo import ZoneInfo

    from app.services.correction_radar import snapshots_from_feed

    thursday = datetime(2026, 10, 22, 10, 40, tzinfo=ZoneInfo("Asia/Riyadh"))
    for module in (
        "app.services.tickchart_integration",
        "app.services.last_quotes",
        "app.services.correction_radar",
        "app.services.tasi_clock",
    ):
        monkeypatch.setattr(f"{module}.now_riyadh", lambda moment=None, stamp=thursday: stamp)
        monkeypatch.setattr(f"{module}.session_phase", lambda moment=None: "open")
    feed = _feed(tmp_path)
    feed._quotes.apply_closes(
        [{"symbol": "2286", "last_price": 3.40, "session_date": date(2026, 10, 21), "volume": 100_000}]
    )
    feed._quotes.merge_history(
        [{"symbol": "2286", "date": "2026-10-21", "close": 3.40, "volume": 100_000}],
        keep_today=False,
    )
    before = {row["symbol"]: row["last_price"] for row in feed.market_rows()}
    assert before.get("2286") == 3.40
    assert snapshots_from_feed(feed) == []

    ingested = asyncio.run(
        feed.ingest_quote_snapshot(
            [{"type": "quote", "symbol": "2286", "price": 3.66, "time": "2026-10-22T10:40:00"}]
        )
    )
    assert ingested == 1
    assert feed._quotes.session_last("2286") == 3.66
    assert feed.radar_report("2286")["last_price"] == 3.66
    table = {row["symbol"]: row["last_price"] for row in feed.market_rows()}
    assert table["2286"] == 3.66
    alerts = {row["symbol"]: row["last_price"] for row in snapshots_from_feed(feed)}
    assert alerts["2286"] == 3.66

    tape = feed._tape("2286")
    tape.prices.clear()
    tape.prices.append(Decimal("3.40"))
    assert feed._shown_price("2286") == 3.66
    assert {row["symbol"]: row["last_price"] for row in feed.market_rows()}["2286"] == 3.66
    assert {row["symbol"]: row["last_price"] for row in snapshots_from_feed(feed)}["2286"] == 3.66
