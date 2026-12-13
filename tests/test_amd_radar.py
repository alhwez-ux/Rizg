from app.services.amd_radar import evaluate_amd, scan_amd_radar


def _bar(open_: float, high: float, low: float, close: float) -> dict:
    return {"open": open_, "high": high, "low": low, "close": close}


def _box() -> list[dict]:
    return [
        _bar(20.40, 20.70, 20.20, 20.50),
        _bar(20.50, 20.80, 20.30, 20.60),
        _bar(20.60, 21.00, 20.40, 20.70),
        _bar(20.70, 20.90, 20.35, 20.55),
        _bar(20.55, 20.85, 20.25, 20.65),
        _bar(20.65, 20.95, 20.40, 20.50),
        _bar(20.50, 20.80, 20.30, 20.60),
        _bar(20.60, 20.90, 20.45, 20.70),
    ]


def _impulse() -> list[dict]:
    return [
        *_box(),
        _bar(20.50, 20.65, 19.85, 20.40),
        _bar(20.40, 20.70, 20.35, 20.55),
        _bar(20.55, 21.50, 20.50, 21.40),
        _bar(21.40, 21.80, 21.15, 21.60),
    ]


def _watch_bars() -> list[dict]:
    return [*_impulse(), _bar(21.55, 21.60, 21.00, 21.10)]


def _entry_bars() -> list[dict]:
    return [
        *_impulse(),
        _bar(21.40, 21.45, 21.05, 21.12),
        _bar(21.10, 21.55, 21.02, 21.48),
    ]


def test_amd_entry_sets_the_zone_stop_and_next_liquidity() -> None:
    reading = evaluate_amd(_entry_bars())
    assert reading is not None
    assert reading["status"] == "entry"
    assert reading["range_low"] == 20.20
    assert reading["range_high"] == 21.00
    assert reading["sweep"] == 19.85
    assert reading["bms"] == 21.40
    assert reading["fvg_low"] == 20.70
    assert reading["fvg_high"] == 21.15
    assert reading["entry"] == 21.48
    assert reading["stop"] == 19.84
    assert reading["stop"] < reading["sweep"]
    assert reading["target"] == 21.80
    assert reading["target_kind"] == "liquidity"
    assert reading["target"] > reading["entry"]
    assert reading["rr"] > 0


def test_a_retrace_without_engulfing_is_only_a_watch() -> None:
    reading = evaluate_amd(_watch_bars())
    assert reading is not None
    assert reading["status"] == "watch"
    assert reading["entry"] is None
    assert reading["stop"] == 19.84
    assert reading["fvg_low"] == 20.70
    assert reading["target"] == 21.80


def test_a_sweep_that_fails_to_reclaim_stays_silent() -> None:
    bars = [
        *_box(),
        _bar(20.40, 20.50, 19.80, 19.95),
        _bar(19.95, 20.40, 19.90, 20.20),
        _bar(20.20, 21.50, 20.10, 21.40),
        _bar(21.40, 21.80, 21.15, 21.60),
        _bar(21.50, 21.55, 21.00, 21.10),
    ]
    assert evaluate_amd(bars) is None


def test_displacement_without_a_gap_stays_silent() -> None:
    bars = [
        *_box(),
        _bar(20.50, 20.65, 19.85, 20.40),
        _bar(20.40, 21.20, 20.30, 21.05),
        _bar(21.05, 21.50, 20.90, 21.40),
        _bar(21.40, 21.70, 21.00, 21.20),
        _bar(21.20, 21.40, 21.05, 21.15),
    ]
    assert evaluate_amd(bars) is None


def test_price_above_the_gap_without_a_retrace_stays_silent() -> None:
    bars = [*_impulse(), _bar(21.50, 21.70, 21.30, 21.55)]
    assert evaluate_amd(bars) is None


def test_a_reached_target_stays_visible() -> None:
    bars = [*_entry_bars(), _bar(21.48, 21.95, 21.40, 21.90)]
    reading = evaluate_amd(bars)
    assert reading is not None
    assert reading["last_price"] == 21.90
    assert reading["last_price"] >= reading["target"]


def test_a_stop_breach_stays_visible() -> None:
    reading = evaluate_amd(_entry_bars(), live_price=19.50)
    assert reading is not None
    assert reading["status"] == "watch"
    assert reading["entry"] is None
    assert reading["last_price"] < reading["stop"]


def test_missing_high_does_not_invent_a_range() -> None:
    bare = [{key: value for key, value in bar.items() if key != "high"} for bar in _entry_bars()]
    assert evaluate_amd(bare) is None


def test_prohibited_fund_unlisted_and_sukuk_stay_out() -> None:
    history = _entry_bars()
    rows = scan_amd_radar(
        snapshots=[
            {"symbol": "2222", "name": "أرامكو السعودية", "history": history, "last_price": 21.48},
            {"symbol": "1010", "name": "بنك الرياض", "history": history, "last_price": 21.48},
            {"symbol": "4701", "name": "صندوق الخبير للنمو والدخل المتداول", "history": history, "last_price": 21.48},
            {"symbol": "1120", "name": "صندوق الراجحي", "history": history, "last_price": 21.48},
            {"symbol": "1113", "name": "1113", "history": history, "last_price": 21.48},
            {"symbol": "7771", "name": "صكوك الاختبار", "history": history, "last_price": 21.48},
            {"symbol": "9401", "name": "صندوق مؤشر", "history": history, "last_price": 21.48},
        ]
    )
    assert [row["symbol"] for row in rows["data"]] == ["2222"]
    assert rows["data"][0]["status"] == "entry"
    assert rows["data"][0]["stop"] == 19.84


def test_the_live_session_bar_can_complete_the_engulfing() -> None:
    history = [*_impulse(), _bar(21.40, 21.45, 21.05, 21.12)]
    rows = scan_amd_radar(
        snapshots=[
            {
                "symbol": "2222",
                "name": "أرامكو السعودية",
                "history": history,
                "open": 21.10,
                "high": 21.55,
                "low": 21.02,
                "last_price": 21.48,
                "session_date": "2026-12-13",
            }
        ]
    )
    assert len(rows["data"]) == 1
    assert rows["data"][0]["status"] == "entry"
    assert rows["data"][0]["entry"] == 21.48
    assert rows["data"][0]["stop"] == 19.84
