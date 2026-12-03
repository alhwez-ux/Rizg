"""A higher completed close boosts rank. It does not drop the baseline name."""

from __future__ import annotations

from copy import deepcopy
from datetime import date, datetime, timedelta

from app.services.daily_opportunities import scan_daily_opportunities
from app.services.entry_snapshot_store import EntrySnapshotStore
from app.services.expected_ratios import REBOUND_CLOSE_BOOST, scan_expected_ratios, score_snapshot
from app.services.rebound_confirmation import CONFIRM_BADGE, confirm_rebound_close
from app.services.tasi_clock import TASI_TZ

FINAL = datetime(2026, 11, 26, 16, 0, tzinfo=TASI_TZ)
NOON = datetime(2026, 11, 26, 12, 0, tzinfo=TASI_TZ)
LATER = datetime(2026, 11, 29, 12, 0, tzinfo=TASI_TZ)


def _swing(last_close: float) -> list[dict]:
    start = date(2026, 10, 1)
    closes = [100, 98, 96, 94, 92, 90, 89, 88.4, 88.2, 88.6, 88.9, last_close]
    bars: list[dict] = []
    for index, close in enumerate(closes):
        bars.append(
            {
                "date": (start + timedelta(days=index)).isoformat(),
                "open": close,
                "high": round(close + 0.6, 4),
                "low": round(close - 0.4, 4),
                "close": close,
                "volume": 1_000_000,
            }
        )
    return bars


def _ratio(symbol: str, close: float = 49.2, **overrides: object) -> dict:
    from tests.test_expected_ratios import _footprint

    row = _footprint(symbol, close=close)
    bars = deepcopy(row["bars"])
    bars[-15]["close"] = 51.0
    bars[-15]["high"] = 51.4
    row["bars"] = bars
    row.update(overrides)
    return row


def _daily(symbol: str, history: list[dict], **overrides: object) -> dict:
    row = {
        "symbol": symbol,
        "last_price": 90.0,
        "session_low": 89.4,
        "support": 89.6,
        "volume": 1_600_000,
        "session_date": "2026-11-26",
        "history": history,
    }
    row.update(overrides)
    return row


def test_confirmed_close_ranks_above_the_same_name_without_the_boost(monkeypatch) -> None:
    snapshot = _ratio("1120")
    boosted = score_snapshot(snapshot, moment=FINAL)
    assert boosted is not None
    assert boosted["rebound_badge"] == CONFIRM_BADGE
    assert boosted["name"] != "1120"
    assert boosted["previous_close"] == 47.5
    assert boosted["change_percent"] > 0
    assert boosted["confidence"] <= 100
    assert boosted["expected_high"] <= 9.5

    monkeypatch.setattr("app.services.expected_ratios.confirm_rebound_close", lambda *args, **kwargs: None)
    plain = score_snapshot(snapshot, moment=FINAL)
    assert plain is not None
    assert plain["rebound_badge"] == ""
    assert plain["rebound_boost"] == 0
    assert plain["symbol"] == "1120"
    assert boosted["trigger_price"] == plain["trigger_price"]
    assert boosted["expected_high"] == plain["expected_high"]
    assert boosted["expected_low"] == plain["expected_low"]
    assert boosted["confidence"] == min(100, plain["confidence"] + REBOUND_CLOSE_BOOST)
    assert (boosted["confidence"], 1) > (plain["confidence"], 0)


def test_failed_close_pivot_or_volume_keeps_the_baseline_without_a_badge() -> None:
    equal = score_snapshot(_ratio("1120", 47.5, high=47.8, low=46.8), moment=FINAL)
    below = score_snapshot(_ratio("1120", 47.0, high=47.4, low=46.4), moment=FINAL)
    under_pivot = score_snapshot(_ratio("2222", support=49.6), moment=FINAL)
    weak = score_snapshot(_ratio("1120", volume=1_050_000, high=52.0, low=46.0), moment=FINAL)
    for row in (equal, below, under_pivot, weak):
        assert row is not None
        assert row["rebound_badge"] == ""
        assert row["rebound_boost"] == 0

    listed = scan_expected_ratios(
        snapshots=[_ratio("1120"), _ratio("2222", support=49.6)],
        moment=FINAL,
    )
    assert [row["symbol"] for row in listed["data"]] == ["1120", "2222"]
    assert listed["data"][0]["rebound_badge"] == CONFIRM_BADGE
    assert listed["data"][0]["confidence"] > listed["data"][1]["confidence"]
    assert listed["data"][1]["rebound_badge"] == ""
    assert listed["data"][1]["confidence"] >= 75


def test_intraday_print_before_the_close_is_final_gets_no_badge() -> None:
    flat = _swing(88.9)
    flat[-2]["close"] = 88.9
    snapshot = _ratio("1120", 95.0, bars=flat)
    verdict = confirm_rebound_close(snapshot, moment=NOON)
    assert verdict is None
    row = score_snapshot(snapshot, moment=NOON)
    assert row is not None
    assert row["rebound_badge"] == ""
    assert row["close_price"] == 95.0


def test_later_session_print_does_not_replace_the_completed_close() -> None:
    bars = _swing(89.0)
    bars.append(
        {
            "date": "2026-11-26",
            "open": 89.2,
            "high": 90.8,
            "low": 89.1,
            "close": 90.4,
            "volume": 1_600_000,
        }
    )
    bars.append(
        {
            "date": "2026-11-29",
            "open": 70.0,
            "high": 71.0,
            "low": 60.0,
            "close": 61.0,
            "volume": 9_000_000,
        }
    )
    verdict = confirm_rebound_close(
        {
            "symbol": "1120",
            "close": 61.0,
            "last_price": 61.0,
            "session_date": "2026-11-29",
            "volume": 9_000_000,
            "bars": bars,
        },
        moment=LATER,
    )
    assert verdict is not None
    assert verdict["close_price"] == 90.4
    assert verdict["previous_close"] == 89.0
    assert verdict["badge"] == CONFIRM_BADGE
    assert verdict["close_price"] != 61.0


def test_prohibited_sukuk_and_mixed_never_take_the_badge() -> None:
    assert confirm_rebound_close(_ratio("1010", 90.4), moment=FINAL) is None
    assert score_snapshot(_ratio("1010", 90.4), moment=FINAL) is None
    sukuk = _ratio("1120", 90.4, name="صكوك الراجحي")
    assert confirm_rebound_close(sukuk, moment=FINAL) is None
    assert score_snapshot(sukuk, moment=FINAL) is None
    mixed = confirm_rebound_close(_ratio("2222", 90.4), moment=FINAL, pure_only=True)
    assert mixed is None
    payload = scan_expected_ratios(
        snapshots=[_ratio("1010"), sukuk, _ratio("2222"), _ratio("1120")],
        pure_only=True,
        moment=FINAL,
    )
    assert [row["symbol"] for row in payload["data"]] == ["1120"]
    assert payload["data"][0]["rebound_badge"] == CONFIRM_BADGE


def test_daily_confirmed_close_ranks_above_baseline_and_keeps_the_misses(tmp_path) -> None:
    store = EntrySnapshotStore(tmp_path / "daily.json")
    confirmed = _daily("1120", _swing(89.0))
    baseline = _daily("1211", _swing(90.0))
    payload = scan_daily_opportunities(
        snapshots=[baseline, confirmed],
        store=store,
        recommendations=[],
        moment=FINAL,
    )
    rows = {row["symbol"]: row for row in payload["data"]}
    assert set(rows) == {"1120", "1211"}
    assert rows["1120"]["rebound_badge"] == CONFIRM_BADGE
    assert rows["1120"]["name"] != "1120"
    assert rows["1120"]["confirm_close"] == 90.0
    assert rows["1120"]["previous_close"] == 89.0
    assert rows["1120"]["change_percent"] > 0
    assert rows["1120"]["last_price"] == 90.0
    assert rows["1211"]["rebound_badge"] == ""
    assert rows["1120"]["score"] == round(rows["1211"]["score"] + REBOUND_CLOSE_BOOST, 1)
    assert [row["symbol"] for row in payload["data"]][0] == "1120"


def test_daily_misses_stay_listed_at_the_baseline_score(tmp_path) -> None:
    confirmed = _daily("1120", _swing(89.0))
    under_pivot = _daily("1211", _swing(89.0), support=91.0)
    weak = _daily("2010", _swing(89.0), volume=200_000, high=100.0, low=80.0)
    below = _daily("4030", _swing(89.0), last_price=87.0, session_low=86.5, support=86.7)
    payload = scan_daily_opportunities(
        snapshots=[under_pivot, weak, below, confirmed],
        store=EntrySnapshotStore(tmp_path / "misses.json"),
        recommendations=[],
        moment=FINAL,
    )
    rows = {row["symbol"]: row for row in payload["data"]}
    assert set(rows) == {"1120", "1211", "2010", "4030"}
    assert rows["1120"]["rebound_badge"] == CONFIRM_BADGE
    for symbol in ("1211", "2010", "4030"):
        assert rows[symbol]["rebound_badge"] == ""
        assert rows[symbol]["score"] < rows["1120"]["score"]


def test_daily_intraday_print_and_later_session_do_not_rewrite_the_close(tmp_path) -> None:
    flat = _swing(88.9)
    flat[-2]["close"] = 88.9
    intraday = scan_daily_opportunities(
        snapshots=[_daily("1120", flat)],
        store=EntrySnapshotStore(tmp_path / "noon.json"),
        recommendations=[],
        moment=NOON,
    )
    assert intraday["count"] == 1
    assert intraday["data"][0]["rebound_badge"] == ""
    assert intraday["data"][0]["last_price"] == 90.0

    bars = _swing(89.0)
    bars.append(
        {
            "date": "2026-11-26",
            "close": 90.4,
            "high": 90.8,
            "low": 89.1,
            "volume": 1_600_000,
        }
    )
    later = scan_daily_opportunities(
        snapshots=[
            _daily(
                "1120",
                bars,
                last_price=70.0,
                session_low=69.5,
                support=69.7,
                session_date="2026-11-29",
                volume=9_000_000,
            )
        ],
        store=EntrySnapshotStore(tmp_path / "later.json"),
        recommendations=[],
        moment=LATER,
    )
    assert later["count"] == 1
    row = later["data"][0]
    assert row["last_price"] == 70.0
    assert row["confirm_close"] == 90.4
    assert row["previous_close"] == 89.0
    assert row["rebound_badge"] == CONFIRM_BADGE


def test_daily_board_drops_prohibited_sukuk_and_hides_mixed_when_pure(tmp_path) -> None:
    payload = scan_daily_opportunities(
        snapshots=[
            _daily("1120", _swing(89.0), name="صكوك الراجحي"),
            _daily("1010", _swing(89.0)),
            _daily("2222", _swing(89.0)),
            _daily("1120", _swing(89.0)),
        ],
        store=EntrySnapshotStore(tmp_path / "pure.json"),
        recommendations=[],
        moment=FINAL,
        pure_only=True,
    )
    assert [row["symbol"] for row in payload["data"]] == ["1120"]
    assert payload["data"][0]["rebound_badge"] == CONFIRM_BADGE
    assert "صكوك" not in payload["data"][0]["name"]
