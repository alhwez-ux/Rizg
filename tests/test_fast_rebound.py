from app.services.fast_rebound import (
    evaluate_fast_rebound,
    qualifies_fast_rebound,
    range_points,
    recovery_points,
    scan_fast_rebound,
)
from app.services.pullback_dip import evaluate_pullback


def _bar(open_: float, high: float, low: float, close: float) -> dict:
    return {"open": open_, "high": high, "low": low, "close": close}


def _fast_bars() -> list[dict]:
    return [
        _bar(20.0, 20.5, 19.7, 20.3),
        _bar(20.3, 21.0, 20.1, 20.8),
        _bar(20.8, 21.6, 20.6, 21.4),
        _bar(21.4, 22.2, 21.2, 22.0),
        _bar(22.0, 23.0, 21.8, 22.8),
        _bar(22.8, 24.0, 22.6, 23.6),
        _bar(23.6, 23.7, 22.4, 22.6),
        _bar(22.6, 22.8, 21.6, 21.8),
        _bar(21.8, 22.0, 21.2, 21.4),
        _bar(21.4, 22.9, 21.3, 22.7),
        _bar(22.7, 23.4, 22.5, 23.2),
        _bar(23.2, 24.2, 23.0, 24.0),
        _bar(24.0, 25.0, 23.8, 24.8),
        _bar(24.8, 24.9, 23.6, 23.8),
        _bar(23.8, 23.9, 22.8, 23.0),
        _bar(23.0, 24.2, 22.9, 24.0),
        _bar(24.0, 24.1, 23.2, 23.4),
        _bar(23.4, 23.5, 22.9, 23.0),
        _bar(23.0, 23.3, 22.8, 23.2),
    ]


def _slow_bars() -> list[dict]:
    climb = [_bar(20 + index * 0.4, 20.5 + index * 0.4, 19.8 + index * 0.4, 20.3 + index * 0.4) for index in range(8)]
    trough = _bar(23.1, 23.2, 20.4, 20.6)
    grind = [_bar(20.6 + step * 0.15, 20.9 + step * 0.15, 20.4 + step * 0.15, 20.7 + step * 0.15) for step in range(8)]
    falling = [
        _bar(22.0, 22.1, 21.2, 21.4),
        _bar(21.4, 21.5, 20.6, 20.8),
        _bar(20.8, 20.9, 20.0, 20.2),
    ]
    return [*climb, trough, *grind, *falling]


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


def test_faster_recoveries_score_higher_than_slow_ones() -> None:
    fast = recovery_points([{"sessions": 1, "recovered": 1.0}, {"sessions": 2, "recovered": 1.0}])
    slow = recovery_points([{"sessions": 8, "recovered": 0.4}, {"sessions": 9, "recovered": 0.2}])
    assert fast is not None and slow is not None
    assert fast[0] > slow[0]
    assert fast[0] >= 80
    assert slow[0] <= 40
    fast_row = evaluate_fast_rebound(_fast_bars(), symbol="2222", name="أرامكو")
    assert fast_row is not None
    assert fast_row["range_key"] == "wide"
    assert fast_row["readiness"] == "confirmed"
    assert evaluate_fast_rebound(_slow_bars(), symbol="2222", name="أرامكو") is None


def test_only_a_volatile_sweep_bos_or_rebound_qualifies() -> None:
    assert qualifies_fast_rebound("wide", "confirmed", "pullback:sweep")
    assert qualifies_fast_rebound("wide", "confirmed", "pullback:bos")
    assert qualifies_fast_rebound("wide", "confirmed", "pullback:support")
    assert qualifies_fast_rebound("wide", "confirmed", "bos")
    assert qualifies_fast_rebound("wide", "confirmed", "hunt")
    assert qualifies_fast_rebound("wide", "confirmed", "rebound")
    assert not qualifies_fast_rebound("wide", "waiting", "none")
    assert not qualifies_fast_rebound("wide", "stable", "none")
    assert not qualifies_fast_rebound("balanced", "confirmed", "pullback:sweep")
    assert not qualifies_fast_rebound("tight", "confirmed", "pullback:bos")
    assert not qualifies_fast_rebound("chaotic", "confirmed", "rebound")
    assert not qualifies_fast_rebound("wide", "confirmed", "pullback:fvg")
    assert not qualifies_fast_rebound("wide", "near", "pullback:fvg")


def test_balanced_range_scores_above_a_chaotic_range() -> None:
    balanced, balanced_label = range_points(3.0, 3.2)
    chaos, chaos_label = range_points(12.0, 14.0)
    tight, tight_label = range_points(0.4, 0.5)
    volatile, volatile_label = range_points(5.0, 5.2)
    assert volatile > balanced > tight
    assert volatile > chaos
    assert balanced_label == "balanced"
    assert volatile_label == "wide"
    assert chaos_label == "chaotic"
    assert tight_label == "tight"


def test_pullback_entry_is_shown_as_published() -> None:
    history = _sweep_bars()
    plan = evaluate_pullback(history)
    row = evaluate_fast_rebound(history, symbol="2222", name="أرامكو")
    assert plan is not None
    assert row is not None
    assert row["entry"] == plan["entry"]
    assert row["stop"] == plan["stop"]
    assert row["target"] == plan["target1"]
    assert row["readiness"] == "confirmed"
    assert row["range_key"] == "wide"
    assert row["readiness_label"] == "سحب سيولة"


def test_flat_or_priceless_bars_do_not_invent_a_score() -> None:
    flat = [_bar(20, 20.3, 19.9, 20.1) for _ in range(16)]
    assert evaluate_fast_rebound(flat, symbol="2222", name="أرامكو") is None
    no_close = [{"open": 20, "high": 21, "low": 19} for _ in range(16)]
    assert evaluate_fast_rebound(no_close, symbol="2222", name="أرامكو") is None


def test_close_only_history_without_a_sweep_or_bos_stays_out() -> None:
    closes = [20.3, 20.8, 21.4, 22.0, 22.8, 23.6, 22.6, 21.8, 21.4, 22.7, 23.2, 24.0, 24.8, 23.8, 23.0, 24.0, 23.4, 23.0, 23.2]
    history = [{"date": f"2024-01-{index + 1:02d}", "close": close, "volume": 1_000} for index, close in enumerate(closes)]
    assert evaluate_fast_rebound(history, symbol="2222", name="أرامكو") is None


def test_guidance_passes_through_only_when_already_a_platform_label() -> None:
    kept = evaluate_fast_rebound(_fast_bars(), symbol="2222", name="أرامكو", guidance="دخول آمن")
    dropped = evaluate_fast_rebound(_fast_bars(), symbol="2222", name="أرامكو", guidance="شراء الآن")
    assert kept is not None and kept["guidance"] == "دخول آمن"
    assert dropped is not None and dropped["guidance"] is None


def test_prohibited_unlisted_fund_and_sukuk_stay_out() -> None:
    history = _fast_bars()
    payload = scan_fast_rebound(
        snapshots=[
            {"symbol": "2222", "name": "أرامكو", "history": history},
            {"symbol": "1010", "name": "بنك الرياض", "history": history},
            {"symbol": "4701", "name": "غير مدرج", "history": history},
            {"symbol": "1113", "name": "صكوك", "history": history},
            {"symbol": "8230", "name": "صندوق اختبار", "history": history},
            {"symbol": "5999", "name": "صك تجريبي", "history": history},
        ]
    )
    assert [row["symbol"] for row in payload["data"]] == ["2222"]
