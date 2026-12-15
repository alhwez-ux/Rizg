from app.services.liquidity_hunt import evaluate_liquidity_hunt, scan_liquidity_hunt


def _bar(open_: float, high: float, low: float, close: float) -> dict:
    return {"open": open_, "high": high, "low": low, "close": close}


def _path() -> list[dict]:
    return [
        _bar(10.60, 10.90, 10.40, 10.70),
        _bar(10.70, 11.00, 10.50, 10.80),
        _bar(10.80, 11.10, 10.55, 10.90),
        _bar(10.90, 11.00, 10.60, 10.70),
        _bar(10.70, 10.80, 10.00, 10.30),
        _bar(10.30, 10.60, 10.25, 10.50),
        _bar(10.50, 10.75, 10.40, 10.65),
        _bar(10.65, 10.95, 10.50, 10.85),
        _bar(10.50, 10.60, 9.70, 10.35),
    ]


def _watch_bars() -> list[dict]:
    return [*_path(), _bar(10.35, 10.70, 10.20, 10.55)]


def _entry_bars() -> list[dict]:
    return [
        *_path(),
        _bar(10.40, 11.20, 10.30, 11.05),
        _bar(11.05, 11.30, 10.98, 11.15),
        _bar(11.15, 11.25, 11.00, 11.10),
    ]


def test_confirmed_hunt_sets_entry_stop_and_next_target() -> None:
    reading = evaluate_liquidity_hunt(_entry_bars())
    assert reading is not None
    assert reading["status"] == "entry"
    assert reading["support"] == 10.00
    assert reading["sweep"] == 9.70
    assert reading["structure"] == 10.95
    assert reading["entry"] == 11.05
    assert reading["stop"] == 9.69
    assert reading["stop"] < reading["sweep"]
    assert reading["target"] == 11.20
    assert reading["target_kind"] == "liquidity"
    assert reading["safe_entry"] is True
    assert reading["target_hit"] is False
    assert reading["stop_hit"] is False


def test_a_tick_above_the_entry_uses_the_risk_target() -> None:
    bars = [
        *_path(),
        _bar(10.40, 11.06, 10.30, 11.05),
        _bar(11.05, 11.06, 10.98, 11.04),
        _bar(11.04, 11.06, 11.00, 11.05),
    ]
    reading = evaluate_liquidity_hunt(bars, live_price=11.05)
    assert reading is not None
    assert reading["entry"] == 11.05
    assert reading["stop"] == 9.69
    assert reading["target_kind"] == "rr"
    assert reading["target"] == 13.77
    assert reading["target"] > reading["entry"]
    assert reading["target_hit"] is False


def test_sweep_without_structure_break_stays_visible_as_a_watch() -> None:
    reading = evaluate_liquidity_hunt(_watch_bars())
    assert reading is not None
    assert reading["status"] == "watch"
    assert reading["entry"] is None
    assert reading["safe_entry"] is False
    assert reading["support"] == 10.00
    assert reading["sweep"] == 9.70
    assert reading["stop"] == 9.69
    assert reading["target"] == 10.95


def test_a_sweep_that_fails_to_reclaim_stays_silent() -> None:
    bars = [
        *_path()[:-1],
        _bar(10.40, 10.50, 9.70, 9.85),
        _bar(9.85, 9.95, 9.60, 9.75),
    ]
    assert evaluate_liquidity_hunt(bars) is None


def test_a_tick_inside_the_broken_level_does_not_clear_safe_entry() -> None:
    reading = evaluate_liquidity_hunt(_entry_bars(), live_price=10.94)
    assert reading is not None
    assert reading["status"] == "entry"
    assert reading["safe_entry"] is True


def test_a_close_back_under_structure_drops_the_confirmed_entry() -> None:
    bars = [*_entry_bars()[:-1], _bar(11.10, 11.12, 10.70, 10.80)]
    reading = evaluate_liquidity_hunt(bars)
    assert reading is not None
    assert reading["status"] == "watch"
    assert reading["entry"] is None
    assert reading["safe_entry"] is False
    assert reading["support"] == 10.00


def test_reaching_the_target_marks_it_achieved_and_ends_the_safe_support() -> None:
    reading = evaluate_liquidity_hunt(_entry_bars(), live_price=11.30)
    assert reading is not None
    assert reading["target_hit"] is True
    assert reading["safe_entry"] is False


def test_scan_drops_sukuk_and_unlisted_names() -> None:
    history = _entry_bars()
    payload = scan_liquidity_hunt(
        snapshots=[
            {"symbol": "2222", "name": "أرامكو السعودية", "history": history, "last_price": 11.10},
            {"symbol": "1113", "name": "صكوك الراجحي", "history": history, "last_price": 11.10},
            {"symbol": "4701", "name": "صندوق الخبير للنمو والدخل المتداول", "history": history, "last_price": 11.10},
        ]
    )
    symbols = [row["symbol"] for row in payload["data"]]
    assert symbols == ["2222"]
