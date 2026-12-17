from datetime import datetime, timedelta, timezone

from app.services.intraday_alert import SurgeCooldown, alert_classification_note, classify_intraday_surge
from app.services.shariah import company_name_for


def test_a_break_above_the_open_with_relative_volume_alerts_at_the_onset() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "1120",
            "name": "1120",
            "last_price": 61.40,
            "session_open": 60.55,
            "session_high": 61.40,
            "change_percent": 1.40,
        }
    )
    assert notice is not None
    assert notice["name"] == company_name_for("1120")
    assert notice["name"] != "1120"
    assert notice["last_price"] == 61.40
    assert notice["change_percent"] == 1.40
    assert notice["liquidity_kind"] == "momentum"
    assert "+1.40%" in notice["message"]
    assert "61.40" in notice["message"]
    assert "زخم فوق الافتتاح" in notice["message"]
    assert notice["name"] in notice["message"]
    assert "(1120)" in notice["message"]
    assert "سيولة" in notice["reason"]
    assert "الهدف محاذٍ" in notice["reason"]


def test_the_trigger_waits_for_the_break_and_rejects_a_move_that_already_stretched() -> None:
    assert classify_intraday_surge(_row(change=0.06, volume_ratio=4.0)) is None
    assert classify_intraday_surge(_row(change=0.12, volume_ratio=4.0)) is None
    assert classify_intraday_surge(_row(change=0.91, volume_ratio=8.0)) is None
    assert classify_intraday_surge(_row(change=1.75, volume_ratio=4.0)) is None
    assert classify_intraday_surge(_row(change=3.4, volume_ratio=4.0)) is None
    assert classify_intraday_surge(_row(change=0.8, volume_ratio=1.04)) is None
    assert classify_intraday_surge(_row(change=0.8, volume_ratio=1.05)) is None
    assert (
        classify_intraday_surge(
            _row(last_price=61.10, session_open=61.20, session_high=61.20, change=0.8, volume_ratio=3)
        )
        is None
    )


def test_a_gap_in_the_day_change_does_not_block_the_first_push_through_the_open() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "1120",
            "last_price": 10.12,
            "session_open": 10.0,
            "session_high": 10.12,
            "change_percent": 2.4,
            "volume_ratio": 1.8,
        }
    )
    assert notice is not None
    assert notice["change_percent"] == 1.2


def test_a_multi_percent_high_does_not_alert_after_the_move() -> None:
    assert (
        classify_intraday_surge(
            {
                "symbol": "1120",
                "last_price": 10.15,
                "session_open": 10.0,
                "session_high": 10.32,
                "change_percent": 1.5,
                "volume_ratio": 3,
            }
        )
        is None
    )
    fresh = classify_intraday_surge(
        {
            "symbol": "1120",
            "last_price": 10.16,
            "session_open": 10.0,
            "session_high": 10.16,
            "change_percent": 1.6,
        }
    )
    assert fresh is not None
    assert fresh["change_percent"] == 1.6


def test_missing_block_and_flow_fields_still_use_the_volume_baseline() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "1150",
            "last_price": 21.40,
            "session_open": 21.00,
            "session_high": 21.40,
            "change_percent": 1.90,
        }
    )
    assert notice is not None
    assert notice["liquidity_kind"] == "momentum"
    assert notice["name"] == company_name_for("1150")


def test_a_held_lift_does_not_need_volume_or_a_fixed_percent_wall() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "2222",
            "last_price": 26.90,
            "session_open": 26.70,
            "session_high": 26.90,
            "session_low": 26.70,
            "ichimoku_trend": "up",
        }
    )
    assert notice is not None
    assert notice["liquidity_kind"] == "momentum"

    assert (
        classify_intraday_surge(
            {
                "symbol": "2222",
                "last_price": 26.90,
                "session_open": 26.70,
                "change_percent": 0.75,
            }
        )
        is None
    )
    assert (
        classify_intraday_surge(
            {
                "symbol": "2222",
                "last_price": 26.90,
                "session_open": 26.70,
                "change_percent": 0.75,
                "net_flow": 250_000,
            }
        )
        is None
    )


def test_flow_fallback_uses_a_directional_reading_only_when_the_tape_omitted_the_fields() -> None:
    omitted = classify_intraday_surge(
        {
            "symbol": "7010",
            "last_price": 41.20,
            "session_open": 40.90,
            "session_high": 41.20,
            "change_percent": 0.73,
        }
    )
    assert omitted is not None
    assert omitted["liquidity_kind"] == "momentum"
    assert omitted["liquidity_state"] == "absent"
    thin = classify_intraday_surge(
        {
            "symbol": "7010",
            "last_price": 41.20,
            "session_open": 40.90,
            "session_high": 41.20,
            "change_percent": 0.73,
            "volume": 90_000,
            "avg_volume": 100_000,
        }
    )
    assert thin is None


def test_maharah_style_push_above_the_open_is_not_blocked_by_quiet_volume() -> None:
    assert (
        classify_intraday_surge(
            {
                "symbol": "1831",
                "name": "مهارة",
                "last_price": 3.14,
                "session_open": 3.10,
                "session_high": 3.14,
                "change_percent": 1.29,
                "volume_ratio": 0.4,
            }
        )
        is None
    )
    notice = classify_intraday_surge(
        {
            "symbol": "1831",
            "name": "مهارة",
            "last_price": 3.14,
            "session_open": 3.10,
            "session_high": 3.14,
            "change_percent": 1.29,
            "volume_ratio": 1.8,
        }
    )
    assert notice is not None
    assert notice["symbol"] == "1831"
    assert notice["name"] == company_name_for("1831")
    assert notice["last_price"] == 3.14
    assert notice["change_percent"] == 1.29
    assert notice["liquidity_kind"] == "momentum"
    assert "زخم فوق الافتتاح" in notice["message"]
    assert "+1.29%" in notice["message"]
    bare = classify_intraday_surge(
        {
            "symbol": "1831",
            "last_price": 3.14,
            "session_open": 3.10,
            "session_high": 3.14,
        }
    )
    assert bare is not None
    assert bare["liquidity_kind"] == "momentum"
    early = classify_intraday_surge(
        {
            "symbol": "1831",
            "name": "مهارة",
            "last_price": 3.13,
            "session_open": 3.10,
            "session_low": 3.10,
            "session_high": 3.14,
            "ichimoku_trend": "down",
            "volume_ratio": 4.0,
        }
    )
    assert early is None
    assert (
        classify_intraday_surge(
            {
                "symbol": "1831",
                "last_price": 3.12,
                "session_open": 3.10,
                "session_high": 3.12,
            }
        )
        is not None
    )
    gate = SurgeCooldown()
    start = datetime(2026, 12, 10, 8, 0, tzinfo=timezone.utc)
    opened = gate.admit(notice, start)
    assert opened is not None
    gate.release("1831")
    assert gate.admit(notice, start + timedelta(minutes=30)) is None


def test_a_wick_or_distribution_is_not_an_intraday_launch() -> None:
    assert (
        classify_intraday_surge(
            {
                "symbol": "1831",
                "last_price": 3.125,
                "session_open": 3.10,
                "session_high": 3.16,
                "volume_ratio": 4.0,
            }
        )
        is None
    )
    held = classify_intraday_surge(
        {
            "symbol": "1831",
            "last_price": 3.14,
            "session_open": 3.10,
            "session_high": 3.15,
        }
    )
    assert held is not None
    assert (
        classify_intraday_surge(
            {
                "symbol": "1831",
                "last_price": 3.14,
                "session_open": 3.10,
                "session_high": 3.14,
                "inflow": 20,
                "outflow": 80,
            }
        )
        is None
    )


def test_today_comparison_keeps_americana_and_drops_the_sub_one_percent_names() -> None:
    americana = classify_intraday_surge(
        {
            "symbol": "6015",
            "last_price": 2.69,
            "session_open": 2.64,
            "session_low": 2.64,
            "session_high": 2.69,
            "ichimoku_trend": "up",
        }
    )
    assert americana is not None
    assert americana["symbol"] == "6015"
    assert americana["name"] == company_name_for("6015")
    assert americana["change_percent"] == 1.89
    assert americana["liquidity_kind"] == "momentum"
    assert (
        classify_intraday_surge(
            {
                "symbol": "1831",
                "last_price": 3.13,
                "session_open": 3.10,
                "session_low": 3.10,
                "session_high": 3.14,
                "ichimoku_trend": "هابط",
                "volume_ratio": 6,
            }
        )
        is None
    )
    assert (
        classify_intraday_surge(
            {
                "symbol": "1120",
                "last_price": 61.10,
                "session_open": 60.55,
                "session_low": 60.45,
                "session_high": 61.15,
                "ichimoku_trend": "تذبذب",
                "volume_ratio": 5,
            }
        )
        is None
    )
    same_size_but_held = classify_intraday_surge(
        {
            "symbol": "1120",
            "last_price": 61.10,
            "session_open": 60.55,
            "session_low": 60.55,
            "session_high": 61.10,
            "ichimoku_trend": "صاعد",
        }
    )
    assert same_size_but_held is not None
    faded = classify_intraday_surge(
        {
            "symbol": "1831",
            "last_price": 3.136,
            "session_open": 3.10,
            "session_high": 3.16,
            "ichimoku_trend": "down",
        }
    )
    assert faded is None


def test_prohibited_funds_and_debt_names_never_alert() -> None:
    assert classify_intraday_surge(_row(symbol="1010")) is None
    assert classify_intraday_surge(_row(symbol="5274")) is None
    assert classify_intraday_surge(_row(symbol="4701")) is None
    assert (
        classify_intraday_surge(
            {
                "symbol": "1120",
                "name": "صكوك الراجحي",
                "last_price": 61.65,
                "session_open": 61.20,
                "change_percent": 0.74,
                "volume_ratio": 2,
            }
        )
        is None
    )
    assert (
        classify_intraday_surge(
            {
                "symbol": "1120",
                "name": "صندوق الخبير للنمو والدخل المتداول",
                "last_price": 61.65,
                "session_open": 61.20,
                "change_percent": 0.74,
                "volume_ratio": 2,
            }
        )
        is None
    )


def test_a_qualifying_print_names_the_nearest_target_and_liquidity_state() -> None:
    held = classify_intraday_surge(_row())
    assert held is not None
    assert held["alert_price"] == 60.90
    assert held["target_price"] == 61.80
    assert held["liquidity_state"] == "absent"
    assert "الهدف 61.80" in held["message"]
    assert "السيولة غير متوفرة" in held["message"]
    aimed = classify_intraday_surge(
        {
            "symbol": "1120",
            "last_price": 60.90,
            "session_open": 60.00,
            "session_high": 60.90,
            "resistance": 63.00,
            "liquidity_target": 62.40,
            "volume_ratio": 1.8,
            "inflow": 70,
            "outflow": 30,
        }
    )
    assert aimed is not None
    assert aimed["target_price"] == 62.40
    assert aimed["liquidity_state"] == "strong"
    assert aimed["liquidity_multiple"] == 1.8
    assert "سيولة قوية" in aimed["message"]
    assert (
        classify_intraday_surge(
            {
                "symbol": "1120",
                "last_price": 60.90,
                "session_open": 60.00,
                "session_high": 60.90,
                "target_price": 60.50,
            }
        )
        is None
    )
    assert (
        classify_intraday_surge(
            {
                "symbol": "1120",
                "last_price": 60.90,
                "session_open": 60.00,
                "session_high": 60.90,
                "inflow": 55,
                "outflow": 45,
            }
        )
        is None
    )


def test_a_fade_under_the_fired_price_keeps_one_id_and_the_retrace_note() -> None:
    from app.services.intraday_alert import RETRACE_NOTE

    gate = SurgeCooldown()
    start = datetime(2026, 12, 14, 8, 28, tzinfo=timezone.utc)
    first = classify_intraday_surge(
        {
            "symbol": "2200",
            "last_price": 5.10,
            "session_open": 5.00,
            "session_high": 5.10,
            "volume_ratio": 2.0,
        }
    )
    assert first is not None
    assert gate.consider(first, start) is None
    opened = gate.consider(first, start + timedelta(seconds=30))
    assert opened is not None
    assert (
        classify_intraday_surge(
            {
                "symbol": "2200",
                "last_price": 5.05,
                "session_open": 5.00,
                "session_high": 5.10,
                "volume_ratio": 2.0,
            }
        )
        is None
    )
    assert gate.retrace("2200", 5.095, start + timedelta(minutes=1)) is None
    note = gate.retrace("2200", 5.00, start + timedelta(minutes=32))
    assert note is not None
    assert note["id"] == opened["id"]
    assert note["alert_price"] == 5.10
    assert note["target_price"] == opened["target_price"]
    assert note["retrace"] is True
    assert note["message"].startswith(RETRACE_NOTE)
    assert gate.admit(first, start + timedelta(minutes=40)) is None


def test_a_pullback_does_not_reopen_the_surge_in_the_same_session() -> None:
    gate = SurgeCooldown(seconds=900)
    start = datetime(2026, 12, 3, 11, 0, tzinfo=timezone.utc)
    first = classify_intraday_surge(_row())
    assert first is not None
    opened = gate.admit(first, start)
    assert opened is not None
    again = gate.admit(first, start + timedelta(minutes=20))
    assert again is not None
    assert again["id"] == opened["id"]
    gate.release("1120")
    assert gate.admit(first, start + timedelta(minutes=5)) is None
    assert gate.admit(first, start + timedelta(minutes=16)) is None
    assert gate.admit(first, start + timedelta(hours=3)) is None
    next_session = gate.admit(first, start + timedelta(days=1))
    assert next_session is not None
    assert next_session["id"] != opened["id"]


def _row(**overrides: object) -> dict:
    payload: dict[str, object] = {
        "symbol": "1120",
        "last_price": 60.90,
        "session_open": 60.00,
        "session_high": 60.90,
        "change_percent": 1.5,
    }
    if "change" in overrides:
        payload["change_percent"] = overrides.pop("change")
        payload.pop("session_open", None)
        payload.pop("session_high", None)
    payload.update(overrides)
    return payload


def test_a_strong_move_still_at_the_high_is_a_launch() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "1120",
            "last_price": 10.99,
            "session_open": 10.00,
            "session_high": 10.99,
            "session_low": 9.80,
            "volume_ratio": 2.4,
        }
    )
    assert notice is not None
    assert notice["change_percent"] == 9.9
    assert notice["liquidity_state"] == "strong"
    faded = classify_intraday_surge(
        {
            "symbol": "1120",
            "last_price": 10.40,
            "session_open": 10.00,
            "session_high": 10.99,
            "volume_ratio": 2.4,
        }
    )
    assert faded is None


def test_history_note_names_the_classification_without_changing_the_trigger() -> None:
    assert "اختراق بعد اختبار" in alert_classification_note("توصية إغلاق — اختراق بعد اختبار 📈", "إغلاق فوق المقاومة")
    assert "مراقبة" in alert_classification_note("تحت المراقبة", "ارتفاع الحجم")
    assert alert_classification_note("فرصة دخول") == ""
