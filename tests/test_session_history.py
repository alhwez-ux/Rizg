from __future__ import annotations

from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.models.screener import is_tasi_main_symbol
from app.routers.tickchart import router as tickchart_router
from app.services.last_quotes import LastQuoteBook
from app.services.liquidity_engine import LiquidityRadarEngine
from app.services.session_history import (
    _FETCH_LOCK,
    fetch_main_market_closes,
    listed_main_market_symbols,
    main_market_symbols,
    overlay_session_closes,
    parse_live_prints,
    parse_spark_bars,
    parse_spark_market,
)
from app.services.tickchart_integration import TickChartFeed

_RIYADH = ZoneInfo("Asia/Riyadh")


class _Broadcaster:
    async def broadcast(self, symbol: str, message: dict) -> None:
        return None

    def subscribed_symbols(self) -> set[str]:
        return set()


def test_remember_keeps_daily_net_flow(tmp_path: Path) -> None:
    book = LastQuoteBook(tmp_path / "quotes.json")
    book.apply_closes(
        [
            {
                "symbol": "1120",
                "last_price": 66.0,
                "change_percent": -0.6,
                "net_flow": 77_261_643,
                "volume": 2_730_898,
            }
        ]
    )
    book.remember("1120", 66.2, volume=1_000)
    row = book.get("1120") or {}
    assert row["last_price"] == 66.2
    assert row["net_flow"] == 77_261_643
    assert row["change_percent"] == -0.6
    assert row["volume"] == 2_731_898


def test_is_tasi_main_symbol_excludes_nomu_and_etfs() -> None:
    assert is_tasi_main_symbol("2222") is True
    assert is_tasi_main_symbol("4330") is True
    assert is_tasi_main_symbol("9510") is False
    assert is_tasi_main_symbol("9400") is False
    assert is_tasi_main_symbol("TASI") is False


def test_merge_history_keeps_today_quote_and_adds_ten_priors(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(
        "app.services.last_quotes.now_riyadh",
        lambda: datetime(2026, 9, 14, 17, 0, tzinfo=_RIYADH),
    )
    book = LastQuoteBook(tmp_path / "quotes.json")
    today = date(2026, 9, 14)
    book.remember("2222", 25.66, volume=5_671_859, session_date=today)
    prior = [
        {
            "symbol": "2222",
            "close": 25.0 + index * 0.05,
            "volume": 1_000_000 + index,
            "date": (today - timedelta(days=14 - index)).isoformat(),
        }
        for index in range(10)
    ]
    prior.append({"symbol": "2222", "close": 99.0, "volume": 1, "date": today.isoformat()})
    prior.append({"symbol": "9510", "close": 10.0, "volume": 100, "date": (today - timedelta(days=1)).isoformat()})
    imported = book.merge_history(prior)
    assert imported == 10
    assert book.price("2222") == 25.66
    history = book.close_history("2222")
    assert len(history) == 11
    assert history[-1]["close"] == 25.66
    assert history[-1]["date"] == "2026-09-14"
    assert book.close_history("9510") == []


def test_parse_spark_bars_keeps_main_market_sessions_before_today() -> None:
    stamps = [
        int(datetime(2026, 9, day, 12, tzinfo=_RIYADH).timestamp())
        for day in (10, 11, 14)
    ]
    payload = {
        "spark": {
            "result": [
                {
                    "symbol": "2222.SR",
                    "response": [
                        {
                            "timestamp": stamps,
                            "indicators": {
                                "quote": [
                                    {
                                        "close": [25.4, 25.5, 25.66],
                                        "volume": [1_000_000, 1_100_000, 5_000_000],
                                    }
                                ]
                            },
                        }
                    ],
                },
                {
                    "symbol": "9510.SR",
                    "response": [
                        {
                            "timestamp": stamps[:1],
                            "indicators": {"quote": [{"close": [12.1], "volume": [50_000]}]},
                        }
                    ],
                },
            ]
        }
    }
    rows = parse_spark_bars(payload, today=date(2026, 9, 14), sessions=10)
    symbols = {row["symbol"] for row in rows}
    assert symbols == {"2222"}
    assert [row["date"] for row in rows] == ["2026-09-10", "2026-09-11"]
    bars, quotes = parse_spark_market(payload, today=date(2026, 9, 14), sessions=10)
    assert [row["date"] for row in bars] == ["2026-09-10", "2026-09-11"]
    assert quotes[0]["symbol"] == "2222"
    assert quotes[0]["last_price"] == 25.66
    assert quotes[0]["prev_close"] == 25.5
    assert all(row["symbol"] != "9510" for row in quotes)


def test_spark_quote_keeps_the_official_day_range() -> None:
    stamp = int(datetime(2026, 12, 6, 12, tzinfo=_RIYADH).timestamp())
    payload = {
        "spark": {
            "result": [
                {
                    "symbol": "6012.SR",
                    "response": [
                        {
                            "meta": {
                                "regularMarketDayHigh": 13.49,
                                "regularMarketDayLow": 12.88,
                                "regularMarketOpen": 13.06,
                            },
                            "timestamp": [stamp],
                            "indicators": {"quote": [{"close": [13.29], "high": [13.06], "low": [13.03], "open": [13.06], "volume": [1000]}]},
                        }
                    ],
                }
            ]
        }
    }
    _bars, quotes = parse_spark_market(payload, today=date(2026, 12, 6), sessions=5)
    assert quotes[0]["high"] == 13.49
    assert quotes[0]["low"] == 12.88
    assert quotes[0]["open"] == 13.06


def test_missing_daily_close_uses_regular_market_price() -> None:
    sunday = int(datetime(2026, 10, 4, 12, 0, tzinfo=_RIYADH).timestamp())
    monday = int(datetime(2026, 10, 5, 12, 0, tzinfo=_RIYADH).timestamp())
    payload = {
        "spark": {
            "result": [
                {
                    "symbol": "4263.SR",
                    "response": [
                        {
                            "meta": {"regularMarketPrice": 173.0, "symbol": "4263.SR"},
                            "timestamp": [sunday, monday],
                            "indicators": {
                                "quote": [
                                    {
                                        "close": [169.0, None],
                                        "volume": [120_513, 269_236],
                                    }
                                ]
                            },
                        }
                    ],
                }
            ]
        }
    }
    bars, quotes = parse_spark_market(payload, today=date(2026, 10, 6), sessions=10)
    assert quotes[0]["symbol"] == "4263"
    assert quotes[0]["last_price"] == 173.0
    assert quotes[0]["session_date"] == date(2026, 10, 5)
    assert quotes[0]["prev_close"] == 169.0
    assert bars[-1]["close"] == 173.0
    assert bars[-1]["date"] == "2026-10-05"


def test_bundled_tape_seeds_main_market_close_book(tmp_path: Path) -> None:
    book = LastQuoteBook(tmp_path / "empty.json")
    assert book.price("2222") is None
    seeded = book.seed_bundled_tape()
    assert seeded >= 200
    assert book.price("2222")
    assert len(book.close_history("2222")) >= 10
    assert book.price("9510") is None
    assert main_market_symbols(["2222", "9510", "2222.SR", "TASI", "1120"]) == ["2222", "1120"]
    assert "2222" in listed_main_market_symbols()
    assert "9510" not in listed_main_market_symbols()


def test_close_recommendations_scan_bundled_tape(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(
        "app.services.tickchart_integration.now_riyadh",
        lambda: datetime(2026, 12, 17, 20, 0, tzinfo=_RIYADH),
    )
    quotes = LastQuoteBook(tmp_path / "tape.json")
    quotes.seed_bundled_tape()
    settings = Settings(
        _env_file=None,
        tickchart_enabled=True,
        tickchart_autosync_enabled=False,
        tickchart_api_key="",
        sahmk_api_key="",
        enable_mock_feed=False,
    )
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)
    rows = feed.close_recommendations()
    assert rows
    assert all(row.get("scan_mode") == "end_of_day" for row in rows)

    def _fail_radar(_symbol: str) -> dict:
        raise AssertionError("close scan should use the quote tape, not per-symbol radar")

    feed.radar_report = _fail_radar  # type: ignore[method-assign]
    again = feed.close_recommendations()
    assert again == rows


def test_a_closed_session_keeps_the_saved_list_when_quotes_change(tmp_path: Path, monkeypatch) -> None:
    moment = datetime(2026, 12, 17, 20, 0, tzinfo=_RIYADH)
    monkeypatch.setattr("app.services.tickchart_integration.now_riyadh", lambda: moment)
    from app.services.eod_scan import scan_end_of_day

    calls = {"n": 0}

    def _counted(snapshots):
        calls["n"] += 1
        return scan_end_of_day(snapshots)

    monkeypatch.setattr("app.services.eod_scan.scan_end_of_day", _counted)
    quotes = LastQuoteBook(tmp_path / "tape.json")
    quotes.seed_bundled_tape()
    settings = Settings(
        _env_file=None,
        tickchart_enabled=True,
        tickchart_autosync_enabled=False,
        tickchart_api_key="",
        sahmk_api_key="",
        enable_mock_feed=False,
    )
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)
    rows = feed.close_recommendations()
    assert rows
    assert calls["n"] == 1
    before = quotes.fingerprint()
    quotes.remember("1010", 25.0, volume=1_000, session_date=date(2026, 12, 17), market_time="2026-12-17T20:05:00+03:00")
    assert quotes.fingerprint() != before
    assert feed.recommendations_stale(live=False) is False
    again = feed.close_recommendations()
    assert again == rows
    assert calls["n"] == 1
    feed.close_recommendations(force=True)
    assert calls["n"] == 2


def test_open_session_holds_saved_close_recommendations(tmp_path: Path, monkeypatch) -> None:
    closed = datetime(2026, 12, 17, 20, 0, tzinfo=_RIYADH)
    opened = datetime(2026, 12, 20, 14, 41, tzinfo=_RIYADH)
    clock = {"now": closed}
    monkeypatch.setattr("app.services.tickchart_integration.now_riyadh", lambda: clock["now"])
    from app.services.eod_scan import scan_end_of_day

    calls = {"n": 0}

    def _counted(snapshots):
        calls["n"] += 1
        return scan_end_of_day(snapshots)

    monkeypatch.setattr("app.services.eod_scan.scan_end_of_day", _counted)
    quotes = LastQuoteBook(tmp_path / "tape.json")
    quotes.seed_bundled_tape()
    settings = Settings(
        _env_file=None,
        tickchart_enabled=True,
        tickchart_autosync_enabled=False,
        tickchart_api_key="",
        sahmk_api_key="",
        enable_mock_feed=False,
    )
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)
    saved = feed.close_recommendations()
    assert saved
    assert calls["n"] == 1
    clock["now"] = opened
    held = feed.close_recommendations(force=True)
    assert held == saved
    assert calls["n"] == 1
    assert feed.saved_close_recommendations() == saved


def test_history_endpoint_imports_main_market_bars_only(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(
        "app.services.last_quotes.now_riyadh",
        lambda: datetime(2026, 9, 14, 17, 0, tzinfo=_RIYADH),
    )
    quotes = LastQuoteBook(tmp_path / "quotes.json")
    quotes.remember("2222", 25.66, volume=5_000_000, session_date=date(2026, 9, 14))
    settings = Settings(
        _env_file=None,
        tickchart_enabled=True,
        tickchart_autosync_enabled=False,
        tickchart_api_key="",
        sahmk_api_key="",
        enable_mock_feed=False,
    )
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)
    app = FastAPI()
    app.state.tickchart = feed
    app.state.settings = settings
    app.include_router(tickchart_router)
    response = TestClient(app).post(
        "/api/v1/tickchart/history",
        json={
            "bars": [
                {"symbol": "2222", "date": "2026-09-13", "close": 25.72, "volume": 7_000_000},
                {"symbol": "9510", "date": "2026-09-13", "close": 11.2, "volume": 80_000},
            ]
        },
    )
    assert response.status_code == 200
    payload = response.json()
    assert payload["market"] == "TASI_MAIN"
    assert payload["imported"] == 1
    history = quotes.close_history("2222")
    assert [row["date"] for row in history] == ["2026-09-13", "2026-09-14"]
    assert quotes.close_history("9510") == []


def test_history_fetch_falls_back_when_provider_is_slow(tmp_path: Path, monkeypatch) -> None:
    import time

    monkeypatch.setattr("app.routers.tickchart._HISTORY_FETCH_TIMEOUT_SECONDS", 0.05)
    quotes = LastQuoteBook(tmp_path / "quotes.json")
    settings = Settings(
        _env_file=None,
        tickchart_enabled=True,
        tickchart_autosync_enabled=False,
        tickchart_api_key="",
        sahmk_api_key="",
        enable_mock_feed=False,
    )
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)

    def slow_hydrate(*_args, **_kwargs):
        time.sleep(0.4)
        return {"imported": 4, "quotes": 4}

    feed.hydrate_main_market_history = slow_hydrate  # type: ignore[method-assign]
    app = FastAPI()
    app.state.tickchart = feed
    app.state.settings = settings
    app.include_router(tickchart_router)
    response = TestClient(app).post("/api/v1/tickchart/history", json={"fetch": True, "sessions": 10})
    assert response.status_code == 200
    payload = response.json()
    assert payload["success"] is True
    assert payload["source"] == "fallback"
    assert payload["fallback"] is True


def test_live_fetch_requests_the_daily_meta_only() -> None:
    from app.services.session_history import fetch_live_session_prints

    today = datetime(2026, 10, 13, 11, 0, tzinfo=_RIYADH)

    class _Response:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {
                "spark": {
                    "result": [
                        {
                            "symbol": "1120.SR",
                            "response": [
                                {
                                    "meta": {
                                        "regularMarketPrice": 62.05,
                                        "regularMarketTime": int(today.timestamp()),
                                        "regularMarketVolume": 1_000_000,
                                    }
                                }
                            ],
                        }
                    ]
                }
            }

    class _Client:
        def __init__(self) -> None:
            self.params: dict | None = None

        def get(self, url: str, params: dict | None = None) -> _Response:
            del url
            self.params = params
            return _Response()

    client = _Client()
    rows = fetch_live_session_prints(["1120"], today=today.date(), client=client)
    assert client.params is not None
    assert client.params["interval"] == "1d"
    assert client.params["range"] == "1d"
    assert rows[0]["symbol"] == "1120"
    assert rows[0]["last_price"] == 62.05


def test_live_fetch_splits_a_long_symbol_list_and_survives_a_rejected_batch() -> None:
    import httpx

    from app.services.session_history import fetch_live_session_prints

    symbols = [f"{1000 + index:04d}" for index in range(120)]
    sizes: list[int] = []
    rejected = {"small": False}

    class _Ok:
        def raise_for_status(self) -> None:
            return None

        def json(self) -> dict:
            return {"spark": {"result": []}}

    class _Client:
        def get(self, url: str, params: dict | None = None) -> _Ok:
            count = len([part for part in str((params or {}).get("symbols") or "").split(",") if part])
            sizes.append(count)
            request = httpx.Request("GET", url)
            if count > 20:
                response = httpx.Response(400, request=request)
                raise httpx.HTTPStatusError("400", request=request, response=response)
            if not rejected["small"]:
                rejected["small"] = True
                response = httpx.Response(503, request=request)
                raise httpx.HTTPStatusError("503", request=request, response=response)
            return _Ok()

    rows = fetch_live_session_prints(symbols, today=date(2026, 10, 13), client=_Client())
    assert rows == []
    assert max(sizes) <= 50
    assert rejected["small"] is True
    assert sum(1 for size in sizes if size <= 20) >= 2


def test_live_print_uses_today_market_price_and_drops_an_older_one() -> None:
    today = datetime(2026, 10, 11, 12, 12, tzinfo=_RIYADH)
    older = datetime(2026, 10, 8, 15, 0, tzinfo=_RIYADH)
    payload = {
        "spark": {
            "result": [
                {
                    "symbol": "1120.SR",
                    "response": [
                        {
                            "meta": {
                                "regularMarketPrice": 62.3,
                                "regularMarketTime": int(today.timestamp()),
                                "chartPreviousClose": 63.1,
                                "regularMarketVolume": 2_000_000,
                            },
                            "timestamp": [int(older.timestamp())],
                            "indicators": {"quote": [{"close": [60.0], "volume": [10]}]},
                        }
                    ],
                },
                {
                    "symbol": "2222.SR",
                    "response": [
                        {
                            "meta": {
                                "regularMarketPrice": 25.0,
                                "regularMarketTime": int(older.timestamp()),
                            }
                        }
                    ],
                },
            ]
        }
    }
    rows = parse_live_prints(payload, today=date(2026, 10, 11))
    assert len(rows) == 1
    assert rows[0]["symbol"] == "1120"
    assert rows[0]["last_price"] == 62.3
    assert rows[0]["session_date"] == date(2026, 10, 11)
    assert rows[0]["volume"] == 2_000_000
    assert rows[0]["market_time"]


def test_live_print_change_follows_the_previous_close_not_a_stale_percent() -> None:
    today = datetime(2026, 10, 13, 15, 0, tzinfo=_RIYADH)
    payload = {
        "spark": {
            "result": [
                {
                    "symbol": "6050.SR",
                    "response": [
                        {
                            "meta": {
                                "regularMarketPrice": 58.35,
                                "regularMarketTime": int(today.timestamp()),
                                "previousClose": 53.05,
                                "regularMarketChangePercent": 4.8,
                                "regularMarketVolume": 1_000_000,
                            }
                        }
                    ],
                }
            ]
        }
    }
    rows = parse_live_prints(payload, today=date(2026, 10, 13))
    assert len(rows) == 1
    assert rows[0]["change_percent"] == round((58.35 - 53.05) / 53.05 * 100, 4)
    assert rows[0]["prev_close"] == 53.05


def test_stored_change_uses_the_prior_session_when_today_is_already_saved(tmp_path) -> None:
    book = LastQuoteBook(tmp_path / "quotes.json")
    book.merge_history(
        [
            {"symbol": "6050", "date": "2026-10-12", "close": 53.05, "volume": 1000},
            {"symbol": "6050", "date": "2026-10-13", "close": 58.35, "volume": 1000},
        ],
        keep_today=False,
    )
    book.apply_closes(
        [
            {
                "symbol": "6050",
                "last_price": 58.35,
                "change_percent": 4.8,
                "prev_close": 55.68,
                "session_date": date(2026, 10, 13),
            }
        ]
    )
    assert book.session_change("6050", 58.35) == round((58.35 - 53.05) / 53.05 * 100, 4)


def test_overlay_replaces_a_print_sized_volume_with_the_session_close() -> None:
    official = {"2222": {"last_price": 25.8, "volume": 13_764_976, "session_date": "2026-10-06"}}
    rows = [{"symbol": "2222", "last_price": 25.8, "volume": 200}]
    overlay_session_closes(rows, phase="closed", official=official)
    assert rows[0]["last_price"] == 25.8
    assert rows[0]["volume"] == 13_764_976

    bare = [{"symbol": "2090", "last_price": 12.6, "volume": 0}]
    overlay_session_closes(bare, phase="closed", official={})
    assert bare[0]["last_price"] == 12.6
    assert bare[0]["volume"] is None


def test_saved_close_recommendation_uses_the_official_close(tmp_path: Path, monkeypatch) -> None:
    moment = datetime(2026, 12, 18, 16, 0, tzinfo=_RIYADH)
    monkeypatch.setattr("app.services.tickchart_integration.now_riyadh", lambda: moment)
    monkeypatch.setattr("app.services.tickchart_integration.session_phase", lambda moment=None: "closed")
    monkeypatch.setattr("app.services.last_quotes.now_riyadh", lambda: moment)
    monkeypatch.setattr("app.services.last_quotes.latest_completed_session", lambda moment=None: date(2026, 12, 17))
    quotes = LastQuoteBook(tmp_path / "tape.json")
    quotes.apply_closes(
        [
            {
                "symbol": "1325",
                "last_price": 3.21,
                "session_date": date(2026, 12, 16),
                "volume": 1_000,
                "prev_close": 2.92,
                "change_percent": 9.93,
            }
        ]
    )
    quotes.merge_history(
        [
            {"symbol": "1325", "date": "2026-12-16", "close": 2.95, "volume": 1_000},
            {"symbol": "1325", "date": "2026-12-17", "close": 2.95, "volume": 4_157_766},
        ]
    )
    settings = Settings(
        _env_file=None,
        tickchart_enabled=True,
        tickchart_autosync_enabled=False,
        tickchart_api_key="",
        sahmk_api_key="",
        enable_mock_feed=False,
    )
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings, quotes=quotes)
    feed._eod_reco_cache = (
        "2026-12-18:closed",
        [
            {
                "symbol": "1325",
                "name": "حديد وطني",
                "close_price": 3.21,
                "last_price": 3.21,
                "entry_price": "3.21",
                "target_price": "3.27",
                "stop_loss": "3.17",
                "change_percent": 9.93,
                "signal_type": "الأكثر تجميعاً",
                "signal_kind": "bounce",
                "confidence": "60%",
                "confidence_score": 60,
                "entry_rule": "close_session",
            }
        ],
    )
    rows = feed.cached_recommendations(live=False)
    assert rows is not None and len(rows) == 1
    assert rows[0]["close_price"] == 2.95
    assert rows[0]["entry_price"] == "2.95"
    assert rows[0]["change_percent"] == 0
    assert feed._quotes.official_close("1325") == 2.95


def test_one_symbol_does_not_wait_behind_the_market_fetch() -> None:
    assert _FETCH_LOCK.acquire(blocking=False)
    try:
        bars, quotes = fetch_main_market_closes(["1120"], sessions=2, budget_seconds=1)
        assert bars == []
        assert quotes == []
    finally:
        _FETCH_LOCK.release()
