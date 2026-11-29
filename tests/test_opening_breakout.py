from __future__ import annotations

from datetime import datetime, timedelta

from app.services.opening_breakout import (
    CONFIRMED,
    FAILED,
    NEAR,
    WEAK,
    OpeningSampleBook,
    classify_opening,
    scan_opening_breakout,
)
from app.services.tasi_clock import TASI_TZ


def _print(price: float, *, rvol: float | None = 2.6, net: float | None = 25_000, vwap: float = 49.0) -> dict:
    return {"price": price, "vwap": vwap, "opening_rvol": rvol, "net_flow": net}


def test_confirmed_breakout_needs_two_liquid_reads_above_trigger_and_vwap() -> None:
    strong = classify_opening(50.0, [_print(50.4, rvol=2.6), _print(50.5, rvol=2.7)])
    assert strong["status"] == CONFIRMED
    assert "قوي" in strong["volume_label"]
    assert strong["liquidity_label"] == "تدفق داخل موجب"

    enough = classify_opening(50.0, [_print(50.3, rvol=1.9), _print(50.4, rvol=1.85)])
    assert enough["status"] == CONFIRMED
    assert "قوي" not in enough["volume_label"]
    assert "1.8" in enough["volume_label"] or "1.9" in enough["volume_label"]


def test_cross_without_volume_or_inflow_is_a_weak_breakout() -> None:
    thin = classify_opening(50.0, [_print(50.6, rvol=1.2), _print(50.7, rvol=1.4)])
    assert thin["status"] == WEAK
    assert "1.8" in thin["detail"]
    assert "دون الحد" in thin["volume_label"]

    flat_flow = classify_opening(50.0, [_print(50.6, rvol=2.4, net=0), _print(50.7, rvol=2.4, net=-100)])
    assert flat_flow["status"] == WEAK
    assert flat_flow["liquidity_label"] == "تدفق غير موجب"

    unmeasured = classify_opening(50.0, [_print(50.4, rvol=None, net=10)])
    assert unmeasured["status"] == WEAK
    assert unmeasured["volume_label"] == "حجم الافتتاح غير مقاس"


def test_one_strong_tick_stays_near_until_a_second_read_confirms() -> None:
    once = classify_opening(50.0, [_print(50.4, rvol=3.0)])
    assert once["status"] == NEAR
    assert "قراءة ثانية" in once["detail"]

    under_vwap = classify_opening(50.0, [_print(50.4, rvol=2.2, vwap=51.0), _print(50.5, rvol=2.2, vwap=51.0)])
    assert under_vwap["status"] == NEAR


def test_price_below_the_trigger_is_near_or_failed() -> None:
    close = classify_opening(50.0, [_print(49.8, rvol=3.0)])
    assert close["status"] == NEAR
    lost = classify_opening(50.0, [_print(49.2, rvol=3.0)])
    assert lost["status"] == FAILED


def test_opening_rvol_uses_the_opening_slice_of_average_volume() -> None:
    sample = {"price": 50.4, "vwap": 49.0, "session_volume": 180_000, "average_volume": 1_000_000, "net_flow": 10}
    held = classify_opening(50.0, [sample, dict(sample)])
    assert held["status"] == CONFIRMED
    assert held["opening_rvol"] == 1.8


def test_samples_inside_eight_seconds_do_not_confirm_one_tick(tmp_path) -> None:
    book = OpeningSampleBook(tmp_path / "samples.json")
    moment = datetime(2026, 11, 29, 9, 40, tzinfo=TASI_TZ)
    first = book.note("2026-11-29", "1120", _print(50.4), moment)
    second = book.note("2026-11-29", "1120", _print(50.6), moment + timedelta(seconds=3))
    assert len(first) == 1
    assert len(second) == 1
    assert classify_opening(50.0, second)["status"] == NEAR
    later = book.note("2026-11-29", "1120", _print(50.5), moment + timedelta(seconds=10))
    assert len(later) == 2
    assert classify_opening(50.0, later)["status"] == CONFIRMED


def test_a_prior_close_does_not_replace_the_shown_session_price(tmp_path) -> None:
    class Quotes:
        def get(self, symbol: str) -> dict:
            return {
                "symbol": symbol,
                "last_price": 40.0,
                "session_vwap": 39.5,
                "session_date": "2026-11-26",
                "net_flow": 80_000,
                "volume": 5_000_000,
            }

    class Feed:
        _quotes = Quotes()
        _tapes: dict = {}

        def _shown_price(self, symbol: str) -> float | None:
            return 50.55 if symbol == "1120" else None

    snapshot = {
        "session_date": "2026-11-26",
        "rows": [
            {"symbol": "1120", "name": "مصرف الراجحي", "trigger_price": "50.00", "confidence": 90, "shariah_status": "PURE"},
        ],
    }
    payload = scan_opening_breakout(
        Feed(),
        snapshot=snapshot,
        book=OpeningSampleBook(tmp_path / "shown.json"),
        moment=datetime(2026, 11, 29, 9, 45, tzinfo=TASI_TZ),
    )
    assert payload["data"][0]["last_price"] == 50.55
    assert payload["data"][0]["status"] == WEAK

    class Silent(Feed):
        def _shown_price(self, symbol: str) -> float | None:
            return None

    quiet = scan_opening_breakout(
        Silent(),
        snapshot=snapshot,
        book=OpeningSampleBook(tmp_path / "quiet.json"),
        moment=datetime(2026, 11, 29, 9, 45, tzinfo=TASI_TZ),
    )
    assert quiet["data"][0]["last_price"] is None
    assert quiet["data"][0]["status"] == "بانتظار التسعير"


def test_monitor_respects_shariah_and_ignores_prints_outside_the_window(tmp_path) -> None:
    snapshot = {
        "session_date": "2026-11-26",
        "rows": [
            {"symbol": "1120", "name": "مصرف الراجحي", "trigger_price": "50.00", "confidence": 90, "shariah_status": "PURE"},
            {"symbol": "2222", "name": "أرامكو السعودية", "trigger_price": "26.00", "confidence": 80, "shariah_status": "MIXED"},
            {"symbol": "1010", "name": "بنك الرياض", "trigger_price": "20.00", "confidence": 88, "shariah_status": "PROHIBITED"},
        ],
    }
    quotes = {
        "1120": _print(50.5),
        "2222": _print(26.4, vwap=26.0),
        "1010": _print(21.0, vwap=20.0),
    }
    closed = scan_opening_breakout(
        snapshot=snapshot,
        quotes=quotes,
        book=OpeningSampleBook(tmp_path / "closed.json"),
        moment=datetime(2026, 11, 26, 16, 0, tzinfo=TASI_TZ),
    )
    assert closed["active"] is False
    assert [row["symbol"] for row in closed["data"]] == ["1120", "2222"]
    assert all(row["status"] == "بانتظار التسعير" for row in closed["data"])

    live = scan_opening_breakout(
        snapshot=snapshot,
        quotes=quotes,
        book=OpeningSampleBook(tmp_path / "live.json"),
        pure_only=True,
        moment=datetime(2026, 11, 29, 9, 45, tzinfo=TASI_TZ),
    )
    assert live["active"] is True
    assert [row["symbol"] for row in live["data"]] == ["1120"]
    assert live["data"][0]["status"] == NEAR
