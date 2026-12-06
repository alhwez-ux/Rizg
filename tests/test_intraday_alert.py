from datetime import datetime, timedelta, timezone

from app.services.intraday_alert import SurgeCooldown, classify_intraday_surge
from app.services.shariah import company_name_for


def test_three_percent_with_relative_volume_alerts_the_live_print() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "1120",
            "name": "1120",
            "last_price": 61.65,
            "close": 86.40,
            "change_percent": 3.42,
            "volume_ratio": 1.5,
            "block_trades": 0,
        }
    )
    assert notice is not None
    assert notice["name"] == company_name_for("1120")
    assert notice["name"] != "1120"
    assert notice["last_price"] == 61.65
    assert notice["change_percent"] == 3.42
    assert notice["liquidity_kind"] == "rvol"
    assert "+3.42%" in notice["message"]
    assert "61.65" in notice["message"]
    assert "1.50×" in notice["message"]
    assert notice["name"] in notice["message"]
    assert "(1120)" in notice["message"]


def test_the_trigger_rejects_a_move_under_the_early_threshold_or_thin_volume() -> None:
    assert classify_intraday_surge(_row(change=2.49, volume_ratio=4.0)) is None
    assert classify_intraday_surge(_row(change=2.5, volume_ratio=1.29)) is None
    assert classify_intraday_surge(_row(change=2.5, volume_ratio=1.3)) is not None


def test_missing_block_and_flow_fields_still_use_the_volume_baseline() -> None:
    notice = classify_intraday_surge(
        {
            "symbol": "1150",
            "last_price": 21.40,
            "change_percent": 3.1,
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
            "change_percent": 3.05,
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
                "change_percent": 3.05,
            }
        )
        is None
    )
    assert (
        classify_intraday_surge(
            {
                "symbol": "2222",
                "last_price": 26.90,
                "change_percent": 3.05,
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
            "change_percent": 4.25,
            "volume": 90_000,
            "avg_volume": 100_000,
        }
    )
    assert notice is None


def test_prohibited_and_debt_names_never_alert() -> None:
    assert classify_intraday_surge(_row(symbol="1010", change=6, volume_ratio=3)) is None
    assert classify_intraday_surge(_row(symbol="5274", change=6, volume_ratio=3)) is None
    assert (
        classify_intraday_surge(
            {"symbol": "1120", "name": "صكوك الراجحي", "last_price": 61.0, "change_percent": 4, "volume_ratio": 2}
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
        "change_percent": 3.2,
        "volume_ratio": 1.8,
    }
    if "change" in overrides:
        payload["change_percent"] = overrides.pop("change")
    payload.update(overrides)
    return payload
