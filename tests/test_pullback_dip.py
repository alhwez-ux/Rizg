from app.services.pullback_dip import evaluate_pullback, scan_pullback_dip


def _bar(open_: float, high: float, low: float, close: float) -> dict:
    return {"open": open_, "high": high, "low": low, "close": close}


def _sweep_bars() -> list[dict]:
    return [
        _bar(18.0, 19.0, 17.6, 18.6),
        _bar(18.6, 20.0, 18.2, 19.6),
        _bar(19.6, 21.5, 19.2, 21.0),
        _bar(21.0, 23.0, 20.6, 22.4),
        _bar(22.4, 25.0, 22.0, 24.5),
        _bar(24.5, 24.6, 23.0, 23.4),
        _bar(23.4, 23.8, 22.0, 22.3),
        _bar(22.3, 22.5, 21.0, 21.4),
        _bar(21.4, 22.2, 21.3, 22.0),
        _bar(22.0, 22.4, 21.5, 21.8),
        _bar(21.8, 22.0, 20.4, 21.2),
        _bar(21.2, 23.2, 21.1, 21.6),
        _bar(21.6, 22.0, 21.4, 21.7),
        _bar(21.7, 22.3, 21.5, 22.1),
    ]


def _fall_bars() -> list[dict]:
    return [
        _bar(20.0, 21.0, 19.5, 20.5),
        _bar(20.5, 22.0, 20.0, 21.5),
        _bar(21.5, 24.0, 21.0, 23.5),
        _bar(23.5, 28.0, 23.0, 27.0),
        _bar(27.0, 32.0, 26.5, 31.0),
        _bar(31.0, 36.0, 30.5, 35.0),
        _bar(35.0, 35.5, 33.0, 33.5),
        _bar(33.5, 34.0, 31.0, 31.4),
        _bar(31.4, 31.6, 28.5, 28.8),
        _bar(28.8, 29.0, 26.0, 26.2),
        _bar(26.2, 26.4, 24.0, 24.15),
        _bar(24.15, 24.3, 22.0, 22.1),
    ]


def test_a_sweep_after_a_real_dip_sets_entry_stop_and_two_targets() -> None:
    reading = evaluate_pullback(_sweep_bars())
    assert reading is not None
    assert reading["kind"] == "sweep"
    assert reading["status"] == "entry"
    assert reading["entry"] == 21.2
    assert reading["stop"] == 20.39
    assert reading["stop"] < reading["entry"] < reading["target1"] < reading["target2"]
    assert reading["target1"] == 22.4
    assert reading["target2"] == 25.0


def test_an_unconfirmed_free_fall_stays_silent() -> None:
    assert evaluate_pullback(_fall_bars()) is None


def test_a_shallow_wiggle_is_not_a_dip() -> None:
    bars = [_bar(20 + index * 0.05, 20.4 + index * 0.05, 19.9 + index * 0.05, 20.2 + index * 0.05) for index in range(14)]
    assert evaluate_pullback(bars) is None


def test_a_close_through_the_pullback_high_is_a_bos() -> None:
    bars = [
        _bar(20, 22, 19, 21),
        _bar(21, 26, 20.5, 25),
        _bar(25, 32, 24, 31),
        _bar(31, 38, 30, 36),
        _bar(36, 42, 35, 40),
        _bar(40, 36.5, 34, 35),
        _bar(35, 34.2, 32.4, 33),
        _bar(33, 35.2, 32.8, 34.4),
        _bar(34.4, 33.4, 31.2, 32),
        _bar(32, 31.0, 29.5, 30.4),
        _bar(30.4, 32.2, 30.1, 31.6),
        _bar(31.6, 36.0, 31.4, 35.8),
        _bar(35.8, 36.4, 35.2, 36.0),
    ]
    reading = evaluate_pullback(bars)
    assert reading is not None
    assert reading["kind"] == "bos"
    assert reading["entry"] >= 35.2
    assert reading["stop"] < 29.5
    assert reading["entry"] < reading["target1"] < reading["target2"]


def test_missing_high_does_not_invent_a_setup() -> None:
    bare = [{key: value for key, value in bar.items() if key != "high"} for bar in _sweep_bars()]
    assert evaluate_pullback(bare) is None


def test_price_through_the_stop_is_dropped() -> None:
    assert evaluate_pullback(_sweep_bars(), live_price=20.0) is None


def test_prohibited_fund_unlisted_and_sukuk_stay_out() -> None:
    history = _sweep_bars()
    rows = scan_pullback_dip(
        snapshots=[
            {"symbol": "2222", "name": "أرامكو السعودية", "history": history, "last_price": 22.1},
            {"symbol": "1010", "name": "بنك الرياض", "history": history, "last_price": 22.1},
            {"symbol": "4701", "name": "صندوق الخبير للنمو والدخل المتداول", "history": history, "last_price": 22.1},
            {"symbol": "1120", "name": "صندوق الراجحي", "history": history, "last_price": 22.1},
            {"symbol": "7771", "name": "صكوك الاختبار", "history": history, "last_price": 22.1},
            {"symbol": "9401", "name": "صندوق مؤشر", "history": history, "last_price": 22.1},
        ]
    )
    assert [row["symbol"] for row in rows["data"]] == ["2222"]
    assert rows["data"][0]["kind"] == "sweep"
    assert rows["data"][0]["last_price"] == 22.1
    assert rows["data"][0]["entry"] == 21.2


def test_shown_session_price_replaces_only_the_displayed_quote() -> None:
    class Feed:
        def _shown_price(self, symbol: str) -> float:
            assert symbol == "2222"
            return 23.5

    rows = scan_pullback_dip(
        Feed(),
        snapshots=[{"symbol": "2222", "name": "أرامكو", "history": _sweep_bars(), "last_price": 22.1}],
    )
    assert len(rows["data"]) == 1
    shown = rows["data"][0]
    assert shown["last_price"] == 23.5
    assert shown["entry"] == 21.2
    assert shown["stop"] == 20.39
    assert shown["target1"] == 22.4
    assert shown["target2"] == 25.0
