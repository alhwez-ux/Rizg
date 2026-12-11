from app.services.fvg_radar import evaluate_fvg, next_liquidity, scan_fvg_radar


def _bar(open_: float, high: float, low: float, close: float) -> dict:
    return {"open": open_, "high": high, "low": low, "close": close, "volume": 100_000}


def _base() -> list[dict]:
    return [
        _bar(18.0, 18.5, 17.8, 18.2),
        _bar(18.2, 19.0, 18.0, 18.8),
        _bar(18.8, 20.0, 18.6, 19.5),
        _bar(19.5, 22.0, 19.3, 21.5),
        _bar(21.5, 25.0, 21.2, 24.0),
        _bar(24.0, 24.2, 22.5, 23.0),
        _bar(23.0, 23.4, 21.8, 22.2),
        _bar(22.2, 22.5, 20.5, 21.0),
        _bar(21.0, 21.2, 19.8, 20.2),
        _bar(20.2, 23.5, 20.0, 23.2),
        _bar(23.2, 23.8, 22.0, 22.4),
    ]


def _entry_bars() -> list[dict]:
    return [
        *_base(),
        _bar(22.4, 22.6, 21.5, 21.6),
        _bar(21.45, 22.70, 21.40, 22.55),
    ]


def test_bullish_fvg_engulfing_sets_entry_stop_and_nearest_liquidity() -> None:
    reading = evaluate_fvg(_entry_bars())
    assert reading is not None
    assert reading["status"] == "entry"
    assert reading["fvg_low"] == 21.2
    assert reading["fvg_high"] == 22.0
    assert reading["entry"] == 22.55
    assert reading["stop"] == 21.39
    assert reading["stop"] < 21.40
    assert reading["stop"] > reading["fvg_low"]
    assert reading["target"] == 23.8
    assert reading["target"] < 25.0
    assert reading["target_kind"] == "prior_high"
    assert reading["target"] > reading["entry"]


def test_price_through_the_stop_or_the_target_is_not_an_entry() -> None:
    bars = _entry_bars()
    assert evaluate_fvg(bars, live_price=21.30) is None
    assert evaluate_fvg(bars, live_price=24.0) is None


def test_a_filled_gap_and_an_engulfing_above_the_zone_stay_silent() -> None:
    filled = [
        *_base(),
        _bar(22.4, 22.5, 21.0, 21.4),
        _bar(21.4, 21.8, 21.3, 21.45),
        _bar(21.40, 22.8, 21.25, 22.7),
    ]
    assert evaluate_fvg(filled) is None
    above = [
        *_base(),
        _bar(23.0, 23.2, 22.4, 22.5),
        _bar(22.45, 23.30, 22.40, 23.15),
    ]
    assert evaluate_fvg(above) is None


def test_a_pullback_without_a_strong_engulfing_is_only_a_watch() -> None:
    reading = evaluate_fvg([*_base(), _bar(22.3, 22.45, 21.55, 21.80)])
    assert reading is not None
    assert reading["status"] == "watch"
    assert reading["entry"] is None
    assert reading["stop"] is None
    assert reading["fvg_low"] == 21.2
    assert reading["fvg_high"] == 22.0
    assert reading["target"] == 23.8
    assert reading["target_kind"] == "session"


def test_missing_high_does_not_invent_a_gap() -> None:
    bare = [{key: value for key, value in bar.items() if key != "high"} for bar in _entry_bars()]
    assert evaluate_fvg(bare) is None


def test_nearest_swing_pool_and_session_reference() -> None:
    nearer = [
        _bar(10, 12, 9, 11),
        _bar(11, 16.5, 10.5, 15),
        _bar(15, 14, 13, 13.5),
        _bar(13.5, 19, 13, 18),
        _bar(18, 17, 16, 16.4),
        _bar(16.4, 15.8, 15.2, 15.6),
    ]
    level, kind = next_liquidity(nearer, 5, 15.8)
    assert level == 16.5
    assert kind == "prior_high"

    pooled = [
        _bar(10, 11, 9, 10.5),
        _bar(10.5, 16.50, 10, 15),
        _bar(15, 14.5, 13, 14),
        _bar(14, 16.54, 13.5, 15),
        _bar(15, 14.8, 14, 14.4),
        _bar(14.4, 15.2, 14.1, 15.0),
    ]
    level, kind = next_liquidity(pooled, 5, 15.2)
    assert level == 16.5
    assert kind == "pool"

    session = [
        _bar(10, 11.0, 9.5, 10.6),
        _bar(10.6, 11.5, 10.2, 11.2),
        _bar(11.2, 13.0, 11.0, 12.2),
        _bar(12.2, 12.40, 11.6, 11.9),
        _bar(11.9, 12.05, 11.5, 12.0),
    ]
    level, kind = next_liquidity(session, 4, 12.05)
    assert level == 12.4
    assert kind == "session"


def test_prohibited_fund_unlisted_and_sukuk_stay_out() -> None:
    history = _entry_bars()
    rows = scan_fvg_radar(
        snapshots=[
            {"symbol": "2222", "name": "أرامكو السعودية", "history": history, "last_price": 22.55},
            {"symbol": "1010", "name": "بنك الرياض", "history": history, "last_price": 22.55},
            {"symbol": "4701", "name": "صندوق الخبير للنمو والدخل المتداول", "history": history, "last_price": 22.55},
            {"symbol": "1120", "name": "صندوق الراجحي", "history": history, "last_price": 22.55},
            {"symbol": "7771", "name": "صكوك الاختبار", "history": history, "last_price": 22.55},
            {"symbol": "9401", "name": "صندوق مؤشر", "history": history, "last_price": 22.55},
        ]
    )
    assert [row["symbol"] for row in rows["data"]] == ["2222"]
    assert rows["data"][0]["status"] == "entry"
    assert rows["data"][0]["stop"] == 21.39


def test_the_live_session_bar_can_complete_the_engulfing() -> None:
    history = [*_base(), _bar(22.4, 22.6, 21.5, 21.6)]
    rows = scan_fvg_radar(
        snapshots=[
            {
                "symbol": "2222",
                "name": "أرامكو السعودية",
                "history": history,
                "open": 21.45,
                "high": 22.70,
                "low": 21.40,
                "last_price": 22.55,
                "session_date": "2026-12-11",
            }
        ]
    )
    assert len(rows["data"]) == 1
    assert rows["data"][0]["status"] == "entry"
    assert rows["data"][0]["entry"] == 22.55
    assert rows["data"][0]["stop"] == 21.39
