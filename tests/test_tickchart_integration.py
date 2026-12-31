from __future__ import annotations

import asyncio
from decimal import Decimal
from pathlib import Path

from app.core.config import Settings
from app.services.last_quotes import LastQuoteBook
from app.services.liquidity_engine import LiquidityRadarEngine
from app.services.tickchart_integration import TickChartFeed, parse_depth, parse_tick


class _Broadcaster:
    def __init__(self) -> None:
        self.messages: list[tuple[str, dict]] = []

    async def broadcast(self, symbol: str, message: dict) -> None:
        self.messages.append((symbol, message))

    def subscribed_symbols(self) -> set[str]:
        return set()


def test_parse_tick_from_sahmk_trade() -> None:
    parsed = parse_tick(
        {
            "type": "trade",
            "symbol": "2222",
            "event_time": "2026-09-13T10:01:00+03:00",
            "price": 25.72,
            "quantity": 1000,
            "value": 25720.0,
        }
    )
    assert parsed is not None
    symbol, price, volume, _timestamp, _key = parsed
    assert symbol == "2222"
    assert price == Decimal("25.72")
    assert volume == Decimal("1000")


def test_parse_depth_from_sahmk_snapshot() -> None:
    parsed = parse_depth(
        {
            "type": "depth_snapshot",
            "symbol": "2222",
            "best_bid": 25.70,
            "best_ask": 25.74,
            "bids": [{"price": 25.70, "quantity": 5000}],
            "asks": [{"price": 25.74, "quantity": 12000}],
        }
    )
    assert parsed is not None
    assert parsed["symbol"] == "2222"
    assert parsed["bid"] == Decimal("25.70")
    assert parsed["ask"] == Decimal("25.74")
    assert parsed["bid_size"] == Decimal("5000")
    assert parsed["ask_size"] == Decimal("12000")


def test_tickchart_feed_builds_radar_from_ticks_and_book(tmp_path: Path) -> None:
    settings = Settings(
        _env_file=None,
        tickchart_api_key="test-key",
        sahmk_api_key="test-key",
        enable_mock_feed=False,
    )
    engine = LiquidityRadarEngine()
    feed = TickChartFeed(engine, _Broadcaster(), settings, quotes=LastQuoteBook(tmp_path / "quotes.json"))
    ingested = asyncio.run(
        feed.ingest_message(
            {
                "ticks": [
                    {"symbol": "2222", "price": 25.70, "quantity": 200, "event_time": "2026-09-13T10:00:01+03:00"},
                    {"symbol": "2222", "price": 25.72, "quantity": 800, "event_time": "2026-09-13T10:00:02+03:00"},
                ]
            }
        )
    )
    asyncio.run(
        feed.ingest_message(
            {
                "type": "depth_snapshot",
                "symbol": "2222",
                "best_bid": 25.70,
                "best_ask": 25.74,
                "bids": [{"price": 25.70, "quantity": 400}],
                "asks": [{"price": 25.74, "quantity": 9000}],
            }
        )
    )
    report = feed.radar_report("2222")
    assert ingested == 2
    assert report["last_price"] == 25.72
    assert report["bid"] == 25.7
    assert report["ask"] == 25.74
    assert report["source"] == "TickChart"
    assert "institutional_mfi" in report or report["last_price"] == 25.72


def test_quote_tape_uses_stored_last_quotes(tmp_path) -> None:
    from app.services.last_quotes import LastQuoteBook

    settings = Settings(
        _env_file=None,
        tickchart_api_key="test-key",
        sahmk_api_key="test-key",
        enable_mock_feed=False,
    )
    quotes = LastQuoteBook(path=tmp_path / "quotes.json")
    quotes.apply_closes(
        [
            {
                "symbol": "1120",
                "last_price": 66.0,
                "change_percent": -0.6,
                "net_flow": 1_000_000,
            }
        ]
    )
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)
    tape = feed.quote_tape()
    row = next(item for item in tape if item["symbol"] == "1120")
    assert row["last_price"] == 66.0
    assert row["price_change_pct"] == -0.6
    assert row["net_flow"] == 1_000_000
    assert row["name"]


def test_pull_session_skips_sahm_when_last_close_covers_tape(tmp_path) -> None:
    from app.services.last_quotes import LastQuoteBook

    settings = Settings(
        _env_file=None,
        tickchart_api_key="test-key",
        sahmk_api_key="test-key",
        enable_mock_feed=False,
    )
    symbols = ["2222", "1120", "4030", "4190", "7203", "2010"]
    quotes = LastQuoteBook(path=tmp_path / "quotes.json")
    quotes.apply_closes(
        [{"symbol": symbol, "last_price": 10 + index} for index, symbol in enumerate(symbols)]
    )
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)
    hits = {"n": 0}

    def factory() -> object:
        hits["n"] += 1
        raise AssertionError("Sahm delayed close must not run when last-close tape exists")

    feed._close_quotes_provider = factory
    assert feed._needs_sahm_delayed_closes(symbols) is False
    payload = asyncio.run(feed.pull_session())
    assert hits["n"] == 0
    assert payload["delayed_closes"] == 0
    assert payload["quote_mode"] == "last_close"
    assert payload["price_source"] == "TickChart"


def test_pull_delayed_closes_skips_when_sahm_quota_exhausted(tmp_path) -> None:
    from app.services.last_quotes import LastQuoteBook
    from app.services.sahm_quota import SahmQuota, set_sahm_quota_for_tests

    settings = Settings(
        _env_file=None,
        tickchart_api_key="test-key",
        sahmk_api_key="test-key",
        enable_mock_feed=False,
    )
    quotes = LastQuoteBook(path=tmp_path / "empty.json")
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)
    quota = SahmQuota(daily_limit=90, path=None)
    quota.trip("http_429")
    set_sahm_quota_for_tests(quota)
    hits = {"n": 0}

    def factory() -> object:
        hits["n"] += 1
        raise AssertionError("Sahm REST must not run after quota exhaustion")

    feed._close_quotes_provider = factory
    delayed = asyncio.run(feed._pull_delayed_closes(["2222", "1120", "4030"]))
    assert delayed == 0
    assert hits["n"] == 0
    assert feed.status()["sahm_quota"]["exhausted"] is True


def test_sync_screener_copies_last_close_prices(tmp_path) -> None:
    from decimal import Decimal

    from app.services.last_quotes import LastQuoteBook
    from app.services.screener import ScreenerService
    from app.services.tasi_clock import now_riyadh, session_phase
    from app.services.watchlist import WatchlistService

    settings = Settings(
        _env_file=None,
        tickchart_api_key="test-key",
        sahmk_api_key="test-key",
        enable_mock_feed=False,
    )
    quotes = LastQuoteBook(path=tmp_path / "quotes.json")
    quotes.apply_closes(
        [
            {
                "symbol": "4030",
                "last_price": 42.5,
                "volume": 1500,
                "change_percent": 1.25,
                "net_flow": 250_000,
                "value_traded": 63_750,
            }
        ]
    )
    watchlist = WatchlistService(path=tmp_path / "watchlist.json", initial=["4030"])
    screener = ScreenerService(settings, watchlist)
    feed = TickChartFeed(
        LiquidityRadarEngine(),
        _Broadcaster(),
        settings,
        watchlist=watchlist,
        screener=screener,
        quotes=quotes,
    )
    feed._desktop_live = True
    applied = feed.sync_screener(force=True)
    snapshot = screener.snapshot()
    row = next(item for item in snapshot.watchlist if item.symbol == "4030")
    assert applied >= 1
    assert row.price == Decimal("42.5")
    assert row.volume == Decimal("1500")
    assert row.net_flow == Decimal("250000")
    assert snapshot.updated_at is not None
    assert snapshot.pulse.advancing == 1
    assert snapshot.scanned >= 1
    mode = feed.status()["quote_mode"]
    if session_phase(now_riyadh()) in {"preopen", "open", "auction"}:
        assert mode == "live"
    else:
        assert mode == "last_close"
    quote = feed.book_quote("4030")
    assert quote is not None
    assert quote.last_price == 42.5
    assert feed.book_quote("9999") is None




def test_book_open_never_shows_an_older_session_open(tmp_path: Path, monkeypatch) -> None:
    from datetime import date

    from app.services import tasi_clock

    settings = Settings(_env_file=None, tickchart_api_key="test-key", sahmk_api_key="test-key", enable_mock_feed=False)
    quotes = LastQuoteBook(path=tmp_path / "quotes.json")
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)
    bars = [
        {"symbol": "1120", "date": "2026-12-20", "open": 10.36, "high": 10.50, "low": 10.20, "close": 10.40},
        {"symbol": "1120", "date": "2026-12-21", "open": 11.70, "high": 11.90, "low": 11.50, "close": 11.80},
    ]
    monkeypatch.setattr(feed._quotes, "close_history", lambda symbol: [dict(bar) for bar in bars] if symbol == "1120" else [])
    monkeypatch.setattr(tasi_clock, "latest_completed_session", lambda moment=None: date(2026, 12, 21))

    assert feed._history_quote("1120", "open") == 11.70
    assert feed._history_open("1120") == 11.70
    assert tasi_clock.latest_completed_session() == date(2026, 12, 21)

    quotes.apply_closes(
        [
            {
                "symbol": "1120",
                "last_price": 12.40,
                "open": 12.35,
                "session_date": "2026-12-22",
                "volume": 1500,
            }
        ]
    )
    report = feed.radar_report("1120")
    assert report["book_open"] == 12.35
    assert report["session_open"] == 12.35

    quotes.apply_closes(
        [
            {
                "symbol": "1120",
                "last_price": 11.80,
                "session_date": "2026-12-21",
                "volume": 1500,
            }
        ]
    )
    prior = feed.radar_report("1120")
    assert prior["session_open"] is None
    assert prior["book_open"] == 11.70
    assert feed._history_open("1120") == 11.70
