from __future__ import annotations

from datetime import date, datetime, timedelta

from app.services.expected_ratios import scan_expected_ratios, score_snapshot
from app.services.tasi_clock import TASI_TZ


def _prior_bars(count: int = 30) -> list[dict]:
    start = date(2026, 10, 1)
    bars: list[dict] = []
    for index in range(count):
        wide = index >= count - 20
        close = 47.5 if wide else 45.0
        bars.append(
            {
                "date": (start + timedelta(days=index)).isoformat(),
                "open": close - 0.2,
                "high": 50.0 if wide else 46.0,
                "low": 46.5 if wide else 44.0,
                "close": close,
                "volume": 1_000_000,
            }
        )
    return bars


def _footprint(symbol: str, **overrides: object) -> dict:
    row = {
        "symbol": symbol,
        "close": 49.2,
        "high": 49.4,
        "low": 48.3,
        "open": 48.5,
        "volume": 2_200_000,
        "session_date": "2026-11-26",
        "bars": _prior_bars(),
    }
    row.update(overrides)
    return row


def test_prebreakout_footprint_clears_75_and_stays_inside_the_daily_limit() -> None:
    row = score_snapshot(_footprint("1120"))
    assert row is not None
    assert row["confidence"] >= 75
    assert row["name"]
    assert "إغلاق عند القمة" in row["reason"]
    assert "سيولة تجميعية 2.2x" in row["reason"]
    assert row["trigger_price"] == "50.00"
    assert row["expected_low"] == 5.8
    assert row["expected_high"] == 9.5
    assert row["expected_label"] == "+5.8% إلى +9.5%"
    assert row["expected_high"] <= 9.5
    assert row["expected_low"] < row["expected_high"]


def test_weak_close_stays_below_the_confidence_floor() -> None:
    row = score_snapshot(
        _footprint(
            "1120",
            close=47.6,
            high=50.5,
            low=46.4,
            open=49.8,
            volume=800_000,
            vwap=49.4,
        )
    )
    assert row is not None
    assert row["confidence"] < 75


def test_distressed_financials_cannot_clear_75() -> None:
    healthy = score_snapshot(_footprint("1120"))
    distressed = score_snapshot(_footprint("2010"))
    assert healthy is not None and distressed is not None
    assert healthy["confidence"] >= 75
    assert distressed["confidence"] < 75
    assert distressed["confidence"] <= healthy["confidence"] - 28


def test_shariah_toggle_drops_prohibited_and_mixed() -> None:
    rows = [_footprint("1120"), _footprint("2222"), _footprint("1010")]
    mixed = scan_expected_ratios(snapshots=rows, pure_only=False, moment=_after_close())
    pure = scan_expected_ratios(snapshots=rows, pure_only=True, moment=_after_close())
    mixed_symbols = [row["symbol"] for row in mixed["data"]]
    pure_symbols = [row["symbol"] for row in pure["data"]]
    assert mixed_symbols == ["1120", "2222"]
    assert pure_symbols == ["1120"]
    assert mixed["disclaimer"].startswith("البيانات المعروضة")
    assert mixed["min_confidence"] == 75


def test_rank_is_confidence_descending() -> None:
    softer = _footprint("2222", close=48.9, high=49.2, low=47.6, open=48.0)
    ranked = scan_expected_ratios(snapshots=[softer, _footprint("1120")], moment=_after_close())
    confidences = [row["confidence"] for row in ranked["data"]]
    assert confidences == sorted(confidences, reverse=True)
    assert ranked["data"][0]["symbol"] == "1120"


def test_feed_uses_the_completed_session_and_ignores_a_later_print() -> None:
    history = [
        *_prior_bars(),
        {
            "date": "2026-11-26",
            "open": 48.5,
            "high": 49.4,
            "low": 48.3,
            "close": 49.2,
            "volume": 2_200_000,
        },
    ]
    book = {
        "1120": {
            "last_price": 55.0,
            "high": 55.2,
            "low": 54.0,
            "open": 54.2,
            "volume": 9_000_000,
            "session_vwap": 54.4,
            "session_date": "2026-11-29",
        }
    }

    class Quotes:
        def get(self, symbol: str) -> dict:
            return book[symbol]

        def close_history(self, symbol: str) -> list[dict]:
            return history if symbol == "1120" else []

    class Feed:
        _quotes = Quotes()

        def _universe_symbols(self) -> list[str]:
            return ["1120"]

    payload = scan_expected_ratios(Feed(), moment=datetime(2026, 11, 29, 12, 0, tzinfo=TASI_TZ))
    assert payload["session_phase"] == "open"
    assert payload["session_date"] == "2026-11-26"
    assert payload["hint"].startswith("قراءة مثبتة")
    assert len(payload["data"]) == 1
    assert payload["data"][0]["close_price"] == 49.2
    assert payload["data"][0]["trigger_price"] == "50.00"


def test_saved_expected_snapshot_drops_prohibited(tmp_path) -> None:
    from app.services.expected_ratio_store import load_expected_snapshot, save_expected_snapshot

    path = tmp_path / "expected.json"
    save_expected_snapshot(
        {
            "session_date": "2026-11-26",
            "scanned_at": "2026-11-26T16:00:00+03:00",
            "data": [
                {"symbol": "1120", "trigger_price": "66.40", "confidence": 92, "shariah_status": "PURE"},
                {"symbol": "1010", "trigger_price": "28.00", "confidence": 99, "shariah_status": "PROHIBITED"},
            ],
        },
        path,
    )
    loaded = load_expected_snapshot(path)
    assert loaded is not None
    assert [row["symbol"] for row in loaded["rows"]] == ["1120"]

    path.write_text(
        '{"session_date":"2026-11-26","rows":[{"symbol":"1010","trigger_price":"28.00","shariah_status":"PROHIBITED"},{"symbol":"2222","trigger_price":"26.10","shariah_status":"MIXED"}]}',
        encoding="utf-8",
    )
    reloaded = load_expected_snapshot(path)
    assert reloaded is not None
    assert [row["symbol"] for row in reloaded["rows"]] == ["2222"]


def _after_close() -> datetime:
    return datetime(2026, 11, 26, 16, 0, tzinfo=TASI_TZ)
