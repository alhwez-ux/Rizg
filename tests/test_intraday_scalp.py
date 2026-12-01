from datetime import datetime

from app.services.intraday_scalp import (
    SessionSwingBook,
    measure_prices,
    scan_intraday_scalps,
    wave_threshold,
)
from app.services.tasi_clock import TASI_TZ

OPEN = datetime(2026, 12, 1, 11, 30, tzinfo=TASI_TZ)


def _row(symbol: str, **overrides: object) -> dict:
    prices = [100.0, 101.4, 100.0, 101.6]
    row = {
        "symbol": symbol,
        "last_price": 101.6,
        "high": 101.6,
        "low": 99.4,
        "atr": 1.0,
        "volume": 1_800_000,
        "average_volume": 2_000_000,
        "value_traded": 40_000_000,
        "vwap": 100.4,
        "bid": 101.55,
        "ask": 101.65,
        "prices": prices,
    }
    row.update(overrides)
    return row


def test_threshold_uses_the_larger_of_percent_and_atr_and_rounds_up_to_a_tick() -> None:
    assert wave_threshold(10, 0.05) == 0.12
    assert wave_threshold(100, 1.0) == 1.2
    assert wave_threshold(20, 4.0) == 1.4
    assert wave_threshold(61.55, None) == 0.74


def test_noise_and_fast_names_do_not_inflate_the_wave_count() -> None:
    quiet = measure_prices([10, 10.04, 9.98, 10.03, 9.99, 10.05], threshold=wave_threshold(10, 0.05))
    assert quiet["wave_count"] == 0
    assert quiet["stage_label"] == "بداية الموجات"

    noisy_fast = measure_prices([20, 20.5, 20.1, 20.7, 20.2, 20.8], threshold=wave_threshold(20, 4.0))
    assert noisy_fast["wave_count"] == 0

    real = measure_prices([100, 100.3, 101.4, 100.0, 101.6], threshold=wave_threshold(100, 1.0))
    assert real["wave_count"] == 2
    assert real["up_waves"] == 1
    assert real["down_waves"] == 1
    assert real["stage_label"] == "موجات نشطة"


def test_a_later_stricter_threshold_does_not_add_a_small_reversal() -> None:
    book = SessionSwingBook()
    day = "2026-12-01"
    for price in (100, 101.4, 100.0, 101.6):
        book.observe("1120", price, threshold=1.2, session_date=day)
    assert book.snapshot("1120", day)["wave_count"] == 2
    book.observe("1120", 100.2, threshold=2.0, session_date=day)
    kept = book.snapshot("1120", day)
    assert kept is not None
    assert kept["wave_count"] == 2
    assert kept["stage"] == "active"


def test_five_confirmed_waves_are_marked_stretched() -> None:
    prices = [100, 101.4, 100.0, 101.5, 100.1, 101.6, 100.2, 101.7, 100.3, 101.8]
    measured = measure_prices(prices, threshold=1.2)
    assert measured["wave_count"] >= 5
    assert measured["stage_label"] == "تمدد مرتفع / حذر"


def test_scan_drops_prohibited_names_and_keeps_a_clean_plan() -> None:
    payload = scan_intraday_scalps(
        snapshots=[_row("1010"), _row("1120"), _row("2222", prices=[100, 100.2, 100.1, 100.3], high=100.3, low=99.9, last_price=100.2)],
        moment=OPEN,
    )
    symbols = [row["symbol"] for row in payload["data"]]
    assert "1010" not in symbols
    assert symbols[0] == "1120"
    row = payload["data"][0]
    assert row["target"] > row["entry"] > row["stop"]
    assert row["entry"] == 101.6
    assert row["wave_count"] == 2
    assert row["stage_label"] == "موجات نشطة"
    assert "1.2" in payload["hint"]


def test_pure_filter_and_closed_session() -> None:
    pure = scan_intraday_scalps(snapshots=[_row("1120"), _row("2222")], moment=OPEN, pure_only=True)
    assert [row["symbol"] for row in pure["data"]] == ["1120"]
    closed = scan_intraday_scalps(snapshots=[_row("1120")], moment=datetime(2026, 12, 1, 18, 0, tzinfo=TASI_TZ))
    assert closed["data"] == []
    assert closed["session_phase"] == "closed"
