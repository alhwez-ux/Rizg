from app.services.bos_quality import evaluate_bos, scan_bos_quality


def _bar(open_: float, high: float, low: float, close: float) -> dict:
    return {"open": open_, "high": high, "low": low, "close": close}


def _bullish_bars() -> list[dict]:
    return [
        _bar(20.00, 20.40, 19.80, 20.20),
        _bar(20.20, 22.20, 20.10, 22.00),
        _bar(22.00, 22.40, 21.60, 21.80),
        _bar(21.80, 22.00, 21.20, 21.40),
        _bar(21.40, 21.50, 20.60, 20.80),
        _bar(20.80, 21.00, 20.40, 20.90),
        _bar(20.90, 21.20, 20.70, 21.00),
        _bar(21.00, 21.10, 20.15, 20.85),
        _bar(20.85, 22.60, 20.80, 22.50),
    ]


def _bearish_bars() -> list[dict]:
    return [
        _bar(22.00, 22.30, 21.60, 21.80),
        _bar(21.80, 22.00, 20.20, 20.50),
        _bar(20.50, 20.80, 20.00, 20.30),
        _bar(20.30, 21.00, 20.20, 20.80),
        _bar(20.80, 21.60, 20.70, 21.40),
        _bar(21.40, 21.80, 21.20, 21.30),
        _bar(21.30, 21.50, 21.00, 21.10),
        _bar(21.10, 22.05, 21.00, 21.20),
        _bar(21.20, 21.30, 19.70, 19.90),
    ]


def test_bullish_inducement_sweep_confirms_on_a_close() -> None:
    reading = evaluate_bos(_bullish_bars())
    assert reading is not None
    assert reading["direction"] == "bullish"
    assert reading["inducement"] == 20.40
    assert reading["sweep"] == 20.15
    assert reading["sweep"] < reading["inducement"]
    assert reading["bos"] == 22.40
    assert reading["bos_close"] == 22.50
    assert reading["bos_close"] > reading["bos"]
    assert reading["last_price"] == 22.50


def test_a_wick_through_the_swing_is_not_a_bos() -> None:
    bars = _bullish_bars()
    bars[-1] = _bar(20.85, 22.80, 20.80, 21.90)
    assert evaluate_bos(bars) is None


def test_a_sweep_that_closes_through_the_inducement_stays_silent() -> None:
    bars = _bullish_bars()
    bars[-2] = _bar(21.00, 21.10, 20.15, 20.20)
    assert evaluate_bos(bars) is None


def test_a_close_back_inside_the_broken_swing_cancels_the_signal() -> None:
    bars = [*_bullish_bars(), _bar(22.50, 22.55, 21.80, 22.00)]
    assert evaluate_bos(bars) is None


def test_bearish_inducement_sweep_confirms_on_a_close() -> None:
    reading = evaluate_bos(_bearish_bars())
    assert reading is not None
    assert reading["direction"] == "bearish"
    assert reading["inducement"] == 21.80
    assert reading["sweep"] == 22.05
    assert reading["sweep"] > reading["inducement"]
    assert reading["bos"] == 20.00
    assert reading["bos_close"] == 19.90
    assert reading["bos_close"] < reading["bos"]


def test_missing_high_does_not_invent_a_swing() -> None:
    bare = [{key: value for key, value in bar.items() if key != "high"} for bar in _bullish_bars()]
    assert evaluate_bos(bare) is None


def test_prohibited_fund_unlisted_and_sukuk_stay_out() -> None:
    history = _bullish_bars()
    rows = scan_bos_quality(
        snapshots=[
            {"symbol": "2222", "name": "أرامكو السعودية", "history": history, "last_price": 22.50},
            {"symbol": "1010", "name": "بنك الرياض", "history": history, "last_price": 22.50},
            {"symbol": "4701", "name": "صندوق الخبير للنمو والدخل المتداول", "history": history, "last_price": 22.50},
            {"symbol": "1120", "name": "صندوق الراجحي", "history": history, "last_price": 22.50},
            {"symbol": "1113", "name": "1113", "history": history, "last_price": 22.50},
            {"symbol": "7771", "name": "صكوك الاختبار", "history": history, "last_price": 22.50},
            {"symbol": "9401", "name": "صندوق مؤشر", "history": history, "last_price": 22.50},
        ]
    )
    assert [row["symbol"] for row in rows["data"]] == ["2222"]
    assert rows["data"][0]["direction"] == "bullish"
    assert rows["data"][0]["bos"] == 22.40


def test_the_live_session_close_can_confirm_the_break() -> None:
    history = _bullish_bars()[:-1]
    rows = scan_bos_quality(
        snapshots=[
            {
                "symbol": "2222",
                "name": "أرامكو السعودية",
                "history": history,
                "open": 20.85,
                "high": 22.60,
                "low": 20.80,
                "last_price": 22.50,
                "session_date": "2026-12-14",
            }
        ]
    )
    assert len(rows["data"]) == 1
    assert rows["data"][0]["direction"] == "bullish"
    assert rows["data"][0]["bos_close"] == 22.50
