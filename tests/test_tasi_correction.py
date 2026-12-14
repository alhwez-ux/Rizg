from datetime import datetime, timedelta, timezone

from app.services.tasi_correction import (
    STATE_APPROACH,
    STATE_CONFIRMED,
    STATE_DOWN,
    STATE_ENDING,
    STATE_REBOUND,
    STATE_SAFE,
    STATE_UP,
    REASON_SUPPORT,
    IndexAlertHold,
    classify_tasi_index,
    completed_sessions,
    hold_index_alert,
    parse_tasi_chart,
    strong_index_levels,
)


def _history(closes: list[float], volumes: list[float] | None = None) -> list[dict]:
    size = volumes or [1_000_000] * len(closes)
    return [
        {"date": f"2026-01-{index + 1:02d}", "close": close, "volume": volume}
        for index, (close, volume) in enumerate(zip(closes, size))
    ]


def _leaders(net: str) -> list[dict]:
    rows = []
    for symbol in ("2222", "1120", "1180"):
        if net == "out":
            flow = {"institutional_inflow": 10, "institutional_outflow": 80}
        else:
            flow = {"institutional_inflow": 80, "institutional_outflow": 10}
        rows.append({"symbol": symbol, "block_trades": 0, "block_side": None, **flow})
    return rows


def test_a_short_fading_rise_is_not_an_index_alert() -> None:
    row = classify_tasi_index(
        {
            "history": _history([100, 101, 102, 103], [400_000, 300_000, 200_000, 100_000]),
        }
    )
    assert row is None or row["alert"] is False


def test_a_single_session_drop_is_not_a_confirmed_correction() -> None:
    closes = [110.0] * 20 + [106.0]
    row = classify_tasi_index({"history": _history(closes)})
    assert row is not None
    assert row["state"] != STATE_CONFIRMED
    assert row["alert"] is False


def test_fresh_break_of_ema20_is_not_an_approach_from_the_highs() -> None:
    closes = [100.0] * 24 + [99.0]
    row = classify_tasi_index({"history": _history(closes)})
    assert row is not None
    assert row["state"] != STATE_APPROACH
    assert row["state"] != STATE_CONFIRMED
    assert "كسر متوسط 20" not in row["reasons"]


def test_two_down_closes_without_leader_flow_are_not_a_confirmed_correction() -> None:
    closes = [100.0] * 24 + [99.0, 98.0]
    row = classify_tasi_index({"history": _history(closes)})
    assert row is not None
    assert row["state"] != STATE_CONFIRMED


def test_support_break_and_leader_outflow_confirm_the_correction() -> None:
    closes = [100.0] * 24 + [99.0, 98.0]
    row = classify_tasi_index({"history": _history(closes), "leaders": _leaders("out")})
    assert row is not None
    assert row["state"] == STATE_CONFIRMED
    assert row["alert"] is True
    assert "تدفق خارج من الأسهم القيادية" in row["reasons"]


def test_a_small_dip_without_a_real_pullback_is_not_the_end() -> None:
    closes = [100.0] * 55
    closes[-4:] = [100.0, 99.6, 99.3, 99.2]
    volumes = [1_000_000] * 55
    volumes[-4:] = [800_000, 500_000, 300_000, 150_000]
    row = classify_tasi_index({"history": _history(closes, volumes)})
    assert row is not None
    assert row["state"] != STATE_ENDING
    assert row["state"] != STATE_REBOUND


def test_up_candle_without_institutional_evidence_is_not_a_rebound() -> None:
    closes = [100.0] * 54 + [100.8]
    volumes = [100_000] * 54 + [220_000]
    row = classify_tasi_index({"history": _history(closes, volumes)})
    assert row is None or row["state"] != STATE_REBOUND


def test_strong_candle_and_buy_blocks_at_support_end_the_correction() -> None:
    closes = [120.0] * 20 + [100.0] * 34 + [100.6]
    volumes = [100_000] * 54 + [250_000]
    leaders = [
        {
            "symbol": "2222",
            "block_trades": 2,
            "block_volume": 20_000,
            "block_side": "buy",
        }
    ]
    row = classify_tasi_index({"history": _history(closes, volumes), "leaders": leaders})
    assert row is not None
    assert row["state"] == STATE_REBOUND
    assert row["alert"] is False
    assert row["label"] == "ارتداد ونهاية تصحيح ✅"
    assert row["level"] is not None
    assert row["level"] <= row["value"]
    assert abs(row["level"] - row["value"]) / row["value"] < 0.05


def test_a_two_week_decline_is_a_warning_not_a_green_lamp() -> None:
    closes = [120 - index * 0.5 for index in range(25)]
    row = classify_tasi_index({"history": _history(closes)})
    assert row is not None
    assert row["state"] == STATE_CONFIRMED
    assert row["state"] != STATE_SAFE
    assert row["alert"] is True
    assert "إغلاق أدنى من إغلاق قبل عشرة جلسات تداول" in row["reasons"]


def test_stretch_into_the_swing_high_is_an_approach() -> None:
    closes = [100 + index * 0.35 for index in range(18)]
    closes.extend([closes[-1] + 0.12, closes[-1] + 0.18])
    row = classify_tasi_index({"history": _history(closes, [1_000_000] * len(closes))})
    assert row is not None
    assert row["state"] == STATE_APPROACH
    assert "اقتراب من قمة التأرجح" in row["reasons"]
    assert "المدى ممتد فوق المتوسط مقارنة بـ ATR" in row["reasons"] or "الزخم يبرد مع الاقتراب من القمة" in row["reasons"]


def test_support_test_with_slowing_momentum_and_inflow_ends_the_correction() -> None:
    closes = [120.0] * 10 + [118, 115, 112, 110, 108, 106, 105, 104.6, 104.4, 104.3]
    leaders = []
    for symbol in ("2222", "1120", "1180"):
        leaders.append(
            {
                "symbol": symbol,
                "institutional_inflow": 80,
                "institutional_outflow": 10,
                "block_trades": 0,
                "history": _history([100, 101]),
            }
        )
    row = classify_tasi_index({"history": _history(closes), "leaders": leaders})
    assert row is not None
    assert row["state"] == STATE_ENDING
    assert "الزخم يتماسك بعد اختبار الدعم" in row["reasons"]
    assert row["alert"] is False


def test_a_bounce_that_never_left_the_highs_is_not_the_end() -> None:
    closes = [100.0] * 40 + [100.4]
    row = classify_tasi_index(
        {
            "history": _history(closes, [100_000] * 40 + [250_000]),
            "leaders": _leaders("in"),
        }
    )
    assert row is None or row["state"] not in {STATE_ENDING, STATE_REBOUND}


def test_a_late_recovery_away_from_support_is_not_the_end() -> None:
    closes = [120.0] * 15 + [100.0] * 10 + [115.0]
    row = classify_tasi_index(
        {
            "history": _history(closes, [100_000] * 25 + [250_000]),
            "leaders": _leaders("in"),
        }
    )
    assert row is None or row["state"] not in {STATE_ENDING, STATE_REBOUND}


def test_a_held_rise_above_the_mean_is_upside_continuation() -> None:
    closes = [100 + (index % 3) * 0.15 for index in range(22)]
    closes.append(104.2)
    row = classify_tasi_index({"history": _history(closes, [1_000_000] * len(closes))})
    assert row is not None
    assert row["state"] == "continue_up"
    assert row["level"] is not None
    assert row["level"] <= row["value"]
    assert abs(row["level"] - row["value"]) / row["value"] < 0.08


def test_a_slide_under_the_mean_is_downside_continuation() -> None:
    closes = [100.0] * 22 + [99.2, 98.7]
    row = classify_tasi_index({"history": _history(closes, [1_000_000] * len(closes))})
    assert row is not None
    assert row["state"] == "continue_down"
    assert row["level"] is not None
    assert row["level"] >= row["value"]
    assert abs(row["level"] - row["value"]) / row["value"] < 0.08


def test_a_bounded_tape_is_a_range() -> None:
    closes = [100.0, 102.0] * 12
    closes.append(101.0)
    row = classify_tasi_index({"history": _history(closes)})
    assert row is not None
    assert row["state"] == "range"
    assert row["level"] is not None and row["level_high"] is not None
    assert row["level"] < row["value"] < row["level_high"]


def test_quiet_history_stays_safe_and_the_lamp_is_off() -> None:
    row = classify_tasi_index({"history": _history([100.0] * 30)})
    assert row is not None
    assert row["state"] == STATE_SAFE
    assert row["alert"] is False
    assert row["level"] is None


def test_hourly_candles_fold_into_one_riyadh_session() -> None:
    riyadh = timezone(timedelta(hours=3))
    morning = datetime(2026, 10, 8, 10, 0, tzinfo=riyadh).timestamp()
    close = datetime(2026, 10, 8, 15, 0, tzinfo=riyadh).timestamp()
    payload = {
        "chart": {
            "result": [
                {
                    "timestamp": [morning, close],
                    "indicators": {"quote": [{"close": [100.0, 101.5], "volume": [10.0, 15.0]}]},
                }
            ]
        }
    }
    assert parse_tasi_chart(payload) == [("2026-10-08", 101.5, 25.0)]


def test_an_open_session_is_left_out_of_the_volume_history() -> None:
    bars = [("2026-10-07", 100.0, 10.0), ("2026-10-08", 101.0, 1.0)]
    now = datetime(2026, 10, 8, 11, 0, tzinfo=timezone(timedelta(hours=3)))
    assert completed_sessions(bars, now) == [("2026-10-07", 100.0, 10.0)]


def _alert(state: str, level: float | None = None) -> dict:
    return {
        "symbol": "TASI",
        "state": state,
        "label": state,
        "alert": state in {STATE_APPROACH, STATE_CONFIRMED},
        "value": 100.0,
        "change_percent": 0.1,
        "reasons": [state],
        "level": level,
        "level_high": None,
        "ema20": None,
        "ema50": None,
    }


def test_a_tick_inside_support_and_resistance_keeps_the_index_alert() -> None:
    held = IndexAlertHold(_alert(STATE_UP, 98.0), 98.0, 104.0)
    fresh = _alert(STATE_DOWN, 103.0)
    fresh["value"] = 101.2
    nxt = hold_index_alert(held, fresh, price=101.2, support=98.0, resistance=104.0)
    assert nxt.published["state"] == STATE_UP
    assert nxt.published["level"] == 98.0
    assert nxt.published["value"] == 101.2
    assert nxt.votes == 0


def test_one_stray_print_through_resistance_does_not_flip_the_index_alert() -> None:
    held = IndexAlertHold(_alert(STATE_SAFE, 100.0), 98.0, 104.0)
    fresh = _alert(STATE_APPROACH, 104.5)
    once = hold_index_alert(held, fresh, price=104.3, support=98.0, resistance=104.0)
    assert once.published["state"] == STATE_SAFE
    assert once.votes == 1
    back = hold_index_alert(once, _alert(STATE_APPROACH, 104.5), price=103.4, support=98.0, resistance=104.0)
    assert back.published["state"] == STATE_SAFE
    assert back.votes == 0


def test_two_confirmed_breaks_release_the_latched_index_alert() -> None:
    held = IndexAlertHold(_alert(STATE_UP, 100.0), 98.0, 104.0)
    fresh = _alert(STATE_CONFIRMED, 97.0)
    once = hold_index_alert(held, fresh, price=97.5, support=97.0, resistance=104.0)
    assert once.published["state"] == STATE_UP
    twice = hold_index_alert(once, fresh, price=97.4, support=97.0, resistance=104.0)
    assert twice.published["state"] == STATE_CONFIRMED
    assert twice.resistance == 98.0
    assert twice.votes == 0
    still = hold_index_alert(twice, _alert(STATE_REBOUND, 99.0), price=96.8, support=96.0, resistance=104.0)
    assert still.published["state"] == STATE_CONFIRMED


def test_a_confirmed_resistance_break_then_holds_the_new_index_alert() -> None:
    held = IndexAlertHold(_alert("range", 98.0), 98.0, 104.0)
    fresh = _alert(STATE_UP, 104.8)
    once = hold_index_alert(held, fresh, price=104.4, support=98.0, resistance=106.0)
    twice = hold_index_alert(once, fresh, price=104.6, support=98.0, resistance=106.0)
    assert twice.published["state"] == STATE_UP
    assert twice.support == 104.0
    higher = hold_index_alert(twice, _alert(STATE_APPROACH, 108.0), price=105.5, support=98.0, resistance=106.0)
    assert higher.published["state"] == STATE_UP


def test_a_recovery_phrase_yields_after_the_live_index_loses_that_level() -> None:
    held = IndexAlertHold(_alert(STATE_ENDING, 10204.30), 9800.0, 10500.0)
    fresh = _alert(STATE_ENDING, 10204.30)
    fresh["change_percent"] = -0.36
    once = hold_index_alert(
        held, fresh, price=10183.56, support=9800.0, resistance=10500.0, session_change=-0.36
    )
    assert once.published["state"] == STATE_ENDING
    assert once.votes == 1
    twice = hold_index_alert(
        once, fresh, price=10183.56, support=9800.0, resistance=10500.0, session_change=-0.36
    )
    assert twice.published["state"] == STATE_CONFIRMED
    assert twice.published["level"] == 10204.30
    assert REASON_SUPPORT in twice.published["reasons"]
    held_on = hold_index_alert(
        twice, fresh, price=10170.0, support=9800.0, resistance=10500.0, session_change=-0.5
    )
    assert held_on.published["state"] == STATE_CONFIRMED
    shallow = hold_index_alert(
        held, fresh, price=10200.0, support=9800.0, resistance=10500.0, session_change=-0.05
    )
    assert shallow.published["state"] == STATE_ENDING
    assert shallow.votes == 0
    up_day = hold_index_alert(
        held, fresh, price=10183.56, support=9800.0, resistance=10500.0, session_change=0.2
    )
    assert up_day.published["state"] == STATE_ENDING


def test_strong_swings_are_the_nearest_support_and_resistance() -> None:
    closes = [110.0] * 20
    closes[5] = 100.0
    closes[4] = closes[6] = 108.0
    closes[3] = closes[7] = 109.0
    closes[14] = 130.0
    closes[13] = closes[15] = 118.0
    closes[12] = closes[16] = 116.0
    support, resistance = strong_index_levels(closes, 115.0)
    assert support == 100.0
    assert resistance == 130.0
    assert strong_index_levels(closes[:6], 115.0) == (None, None)


def test_stored_net_flow_does_not_count_as_leader_outflow() -> None:
    closes = [100.0] * 24 + [99.0, 98.0]
    leaders = [{"symbol": "2222", "net_flow": -5_000_000}, {"symbol": "1120", "net_flow": -1}]
    row = classify_tasi_index({"history": _history(closes), "leaders": leaders})
    assert row is not None
    assert row["state"] != STATE_CONFIRMED
