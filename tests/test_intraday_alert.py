from datetime import datetime, timedelta, timezone

from app.services.intraday_alert import SurgeCooldown, classify_intraday_surge
from app.services.shariah import company_name_for


def test_a_break_above_the_open_with_relative_volume_alerts_at_the_onset() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "1120",
            "name": "1120",
            "last_price": 61.65,
            "session_open": 61.20,
            "session_high": 61.65,
            "change_percent": 0.74,
            "volume_ratio": 1.5,
            "block_trades": 0,
        }
    )
    assert notice is not None
    assert notice["name"] == company_name_for("1120")
    assert notice["name"] != "1120"
    assert notice["last_price"] == 61.65
    assert notice["change_percent"] == 0.74
    assert notice["liquidity_kind"] == "rvol"
    assert "+0.74%" in notice["message"]
    assert "61.65" in notice["message"]
    assert "1.50×" in notice["message"]
    assert notice["name"] in notice["message"]
    assert "(1120)" in notice["message"]


def test_the_trigger_waits_for_the_break_and_rejects_a_move_that_already_stretched() -> None:
    assert classify_intraday_surge(_row(change=0.06, volume_ratio=4.0)) is None
    assert classify_intraday_surge(_row(change=0.12, volume_ratio=4.0)) is not None
    assert classify_intraday_surge(_row(change=1.75, volume_ratio=4.0)) is None
    assert classify_intraday_surge(_row(change=3.4, volume_ratio=4.0)) is None
    assert classify_intraday_surge(_row(change=0.8, volume_ratio=1.04)) is None
    assert classify_intraday_surge(_row(change=0.8, volume_ratio=1.05)) is not None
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
            "volume_ratio": 1.05,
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
            "last_price": 10.08,
            "session_open": 10.0,
            "session_high": 10.08,
            "change_percent": 0.8,
            "volume_ratio": 1.6,
        }
    )
    assert fresh is not None
    assert fresh["change_percent"] == 0.8


def test_missing_block_and_flow_fields_still_use_the_volume_baseline() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "1150",
            "last_price": 21.40,
            "session_open": 21.22,
            "session_high": 21.40,
            "change_percent": 0.85,
            "session_volume": 180_000,
            "average_volume": 100_000,
        }
    )
    assert notice is not None
    assert notice["liquidity_multiple"] == 1.8
    assert notice["name"] == company_name_for("1150")


def test_a_buy_flow_surge_qualifies_without_a_block_print_or_volume_ratio() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "2222",
            "last_price": 26.90,
            "session_open": 26.70,
            "session_high": 26.90,
            "change_percent": 0.75,
            "institutional_inflow": 80,
            "institutional_outflow": 20,
        }
    )
    assert notice is not None
    assert notice["liquidity_kind"] == "flow"
    assert "تدفق شرائي مرتفع" in notice["message"]
    assert notice["last_price"] == 26.90
    assert notice["name"] == company_name_for("2222")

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
    notice = classify_intraday_surge(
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
    assert notice is None


def test_maharah_style_push_above_the_open_is_not_blocked_by_quiet_volume() -> None:
    notice = classify_intraday_surge(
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
            "last_price": 3.132,
            "session_open": 3.10,
            "session_high": 3.132,
            "volume_ratio": 0.4,
        }
    )
    assert early is not None
    assert early["change_percent"] == 1.03
    assert (
        classify_intraday_surge(
            {
                "symbol": "1831",
                "last_price": 3.12,
                "session_open": 3.10,
                "session_high": 3.12,
                "volume_ratio": 0.4,
            }
        )
        is None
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
            "volume_ratio": 0.4,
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
        "last_price": 61.65,
        "session_open": 61.20,
        "session_high": 61.65,
        "change_percent": 0.74,
        "volume_ratio": 1.8,
    }
    if "change" in overrides:
        payload["change_percent"] = overrides.pop("change")
        payload.pop("session_open", None)
        payload.pop("session_high", None)
    payload.update(overrides)
    return payload
