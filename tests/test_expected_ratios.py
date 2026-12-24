from __future__ import annotations

from datetime import date, datetime, timedelta

from app.services.expected_ratios import scan_expected_ratios, score_snapshot
from app.services.tasi_clock import TASI_TZ


def _prior_bars(count: int = 30) -> list[dict]:
    start = date(2026, 10, 1)
    bars: list[dict] = []
    for index in range(count):
        wide = index >= count - 20
        close = 47.5 if wide else 45.0
        bars.append(
            {
                "date": (start + timedelta(days=index)).isoformat(),
                "open": close - 0.2,
                "high": 50.0 if wide else 46.0,
                "low": 46.5 if wide else 44.0,
                "close": close,
                "volume": 1_000_000,
            }
        )
    return bars


def _footprint(symbol: str, **overrides: object) -> dict:
    row = {
        "symbol": symbol,
        "close": 49.2,
        "high": 49.4,
        "low": 48.3,
        "open": 48.5,
        "volume": 2_200_000,
        "session_date": "2026-11-26",
        "bars": _prior_bars(),
    }
    row.update(overrides)
    return row


def test_prebreakout_footprint_clears_75_and_stays_inside_the_daily_limit() -> None:
    row = score_snapshot(_footprint("1120"))
    assert row is not None
    assert row["confidence"] >= 75
    assert row["name"]
    assert "إغلاق عند القمة" in row["reason"]
    assert "سيولة تجميعية 2.2x" in row["reason"]
    assert row["trigger_price"] == "50.00"
    assert row["expected_low"] == 5.8
    assert row["expected_high"] == 9.5
    assert row["expected_label"] == "+5.8% إلى +9.5%"
    assert row["expected_high"] <= 9.5
    assert row["expected_low"] < row["expected_high"]


def test_a_distant_swing_cannot_set_tomorrows_breakout() -> None:
    start = date(2026, 10, 1)
    bars: list[dict] = []
    for index in range(24):
        bars.append(
            {
                "date": (start + timedelta(days=index)).isoformat(),
                "open": 27.2,
                "high": 38.42 if index == 10 else 28.05,
                "low": 26.9,
                "close": 27.4,
                "volume": 1_000_000,
            }
        )
    near = score_snapshot(
        _footprint("1120", close=27.80, high=28.10, low=27.20, open=27.40, volume=1_500_000, bars=bars)
    )
    assert near is not None
    assert near["close_price"] == 27.80
    assert near["trigger_price"] == "28.05"

    distant = score_snapshot(
        _footprint(
            "1120",
            close=27.80,
            high=27.80,
            low=27.20,
            open=27.40,
            volume=1_500_000,
            bars=[{**bar, "high": 38.42, "low": 26.4} for bar in bars],
        )
    )
    assert distant is not None
    trigger = float(distant["trigger_price"])
    assert distant["close_price"] == 27.80
    assert 27.80 < trigger <= round(27.80 * 1.08, 2)
    assert distant["trigger_price"] != "38.42"


def test_weak_close_stays_below_the_confidence_floor() -> None:
    row = score_snapshot(
        _footprint(
            "1120",
            close=47.6,
            high=50.5,
            low=46.4,
            open=49.8,
            volume=800_000,
            vwap=49.4,
        )
    )
    assert row is not None
    assert row["confidence"] < 75


def test_distressed_financials_cannot_clear_75() -> None:
    healthy = score_snapshot(_footprint("1120"))
    distressed = score_snapshot(_footprint("2010"))
    assert healthy is not None and distressed is not None
    assert healthy["confidence"] >= 75
    assert distressed["confidence"] < 75
    assert distressed["confidence"] <= healthy["confidence"] - 28


def test_shariah_toggle_drops_prohibited_and_mixed() -> None:
    rows = [_footprint("1120"), _footprint("2222"), _footprint("1010"), _footprint("7010")]
    mixed = scan_expected_ratios(snapshots=rows, pure_only=False, moment=_after_close())
    pure = scan_expected_ratios(snapshots=rows, pure_only=True, moment=_after_close())
    mixed_symbols = [row["symbol"] for row in mixed["data"]]
    pure_symbols = [row["symbol"] for row in pure["data"]]
    assert sorted(mixed_symbols) == ["1120", "2222", "7010"]
    assert pure_symbols == ["7010"]
    assert mixed["disclaimer"].startswith("البيانات المعروضة")
    assert mixed["min_confidence"] == 75


def test_rank_is_confidence_descending() -> None:
    softer = _footprint("2222", close=48.9, high=49.2, low=47.6, open=48.0)
    ranked = scan_expected_ratios(snapshots=[softer, _footprint("1120")], moment=_after_close())
    confidences = [row["confidence"] for row in ranked["data"]]
    assert confidences == sorted(confidences, reverse=True)
    assert ranked["data"][0]["symbol"] == "1120"


def test_feed_uses_the_completed_session_and_ignores_a_later_print() -> None:
    history = [
        *_prior_bars(),
        {
            "date": "2026-11-26",
            "open": 48.5,
            "high": 49.4,
            "low": 48.3,
            "close": 49.2,
            "volume": 2_200_000,
        },
    ]
    book = {
        "1120": {
            "last_price": 55.0,
            "high": 55.2,
            "low": 54.0,
            "open": 54.2,
            "volume": 9_000_000,
            "session_vwap": 54.4,
            "session_date": "2026-11-29",
        }
    }

    class Quotes:
        def get(self, symbol: str) -> dict:
            return book[symbol]

        def close_history(self, symbol: str) -> list[dict]:
            return history if symbol == "1120" else []

    class Feed:
        _quotes = Quotes()

        def _universe_symbols(self) -> list[str]:
            return ["1120"]

    payload = scan_expected_ratios(Feed(), moment=datetime(2026, 11, 29, 12, 0, tzinfo=TASI_TZ))
    assert payload["session_phase"] == "open"
    assert payload["session_date"] == "2026-11-26"
    assert payload["hint"].startswith("قراءة مثبتة")
    assert len(payload["data"]) == 1
    assert payload["data"][0]["close_price"] == 49.2
    assert payload["data"][0]["trigger_price"] == "50.00"


def test_saved_expected_snapshot_drops_prohibited(tmp_path) -> None:
    from app.services.expected_ratio_store import load_expected_snapshot, save_expected_snapshot

    path = tmp_path / "expected.json"
    save_expected_snapshot(
        {
            "session_date": "2026-11-26",
            "scanned_at": "2026-11-26T16:00:00+03:00",
            "data": [
                {"symbol": "1120", "trigger_price": "66.40", "confidence": 92, "shariah_status": "PURE"},
                {"symbol": "1010", "trigger_price": "28.00", "confidence": 99, "shariah_status": "PROHIBITED"},
            ],
        },
        path,
    )
    loaded = load_expected_snapshot(path)
    assert loaded is not None
    assert [row["symbol"] for row in loaded["rows"]] == ["1120"]

    path.write_text(
        '{"formula_version":"chart-v2","session_date":"2026-11-26","rows":[{"symbol":"1010","trigger_price":"28.00","shariah_status":"PROHIBITED"},{"symbol":"2222","trigger_price":"26.10","shariah_status":"MIXED"}]}',
        encoding="utf-8",
    )
    reloaded = load_expected_snapshot(path)
    assert reloaded is not None
    assert [row["symbol"] for row in reloaded["rows"]] == ["2222"]


def test_coiling_setup_clears_75_without_a_tight_final_bar() -> None:
    coiled = score_snapshot(_footprint("1120", bars=_coil_bars(), **_coil_today()))
    expanded = score_snapshot(_footprint("1120", bars=_wide_bars(), **_coil_today()))
    assert coiled is not None and expanded is not None
    assert coiled["confidence"] >= 75
    assert expanded["confidence"] < 75
    assert coiled["confidence"] >= expanded["confidence"] + 10
    assert "انضغاط سعري" in coiled["reason"]


def test_late_session_accumulation_is_not_rejected_for_a_quiet_close() -> None:
    row = score_snapshot(
        _footprint(
            "1120",
            close=49.5,
            high=49.7,
            low=46.0,
            open=48.4,
            volume=1_800_000,
            change_percent=0.6,
        )
    )
    assert row is not None
    assert row["confidence"] >= 75
    assert "تجميع آخر الجلسة" in row["reason"]


def test_debt_and_sukuk_names_never_score() -> None:
    assert score_snapshot(_footprint("5274")) is None
    assert score_snapshot(_footprint("1120", name="صكوك الراجحي")) is None
    assert score_snapshot(_footprint("4701")) is None


def test_a_held_limit_up_far_under_resistance_is_not_hidden() -> None:
    moment = datetime(2026, 12, 6, 16, 0, tzinfo=TASI_TZ)
    held = _limit_up("4147")
    row = score_snapshot(held, moment=moment)
    assert row is not None
    assert row["name"] == "سي جي إس"
    assert row["strong_close"] is True
    assert row["factors"]["proximity"] == 0.0
    assert row["factors"]["rvol"] > 0
    assert 50 <= row["confidence"] < 75
    ranked = scan_expected_ratios(snapshots=[held], moment=moment)
    assert [item["symbol"] for item in ranked["data"]] == ["4147"]
    assert ranked["min_confidence"] == 75

    faded = _limit_up("4147", close=6.55, high=7.11, low=6.50, open=6.90)
    faded_row = score_snapshot(faded, moment=moment)
    assert faded_row is not None
    assert faded_row["strong_close"] is False
    assert faded_row["factors"]["rvol"] == 0.0
    assert scan_expected_ratios(snapshots=[faded], moment=moment)["data"] == []

    thin = _limit_up("4147", volume=100_000)
    assert scan_expected_ratios(snapshots=[thin], moment=moment)["data"] == []
    assert scan_expected_ratios(snapshots=[_limit_up("2010")], moment=moment)["data"] == []
    assert score_snapshot(_limit_up("1010"), moment=moment) is None
    assert [item["symbol"] for item in scan_expected_ratios(snapshots=[held], pure_only=True, moment=moment)["data"]] == ["4147"]


def test_first_hour_surprise_stays_out_of_the_prior_close_list() -> None:
    moment = datetime(2026, 11, 29, 10, 15, tzinfo=TASI_TZ)
    quotes = [
        _surge("1150", 22.4, 4.6, "2026-11-29"),
        _surge("1120", 55.0, 8.0, "2026-11-29"),
        _surge("1010", 30.0, 6.0, "2026-11-29"),
        _surge("5274", 101.0, 4.0, "2026-11-29"),
        _surge("2222", 28.0, 3.0, "2026-11-26"),
        {**_surge("1211", 48.0, 0.4, "2026-11-29"), "volume_ratio": 3.0},
    ]
    payload = scan_expected_ratios(
        snapshots=[_footprint("2222"), _footprint("1120")],
        live_quotes=quotes,
        moment=moment,
    )
    assert payload["first_hour"] is True
    assert {row["symbol"] for row in payload["data"]} == {"1120", "2222"}
    prior = next(row for row in payload["data"] if row["symbol"] == "1120")
    assert prior["badge"] == "مرشح إغلاق سابق"
    assert prior["close_price"] == 49.2
    assert [row["symbol"] for row in payload["surprises"]] == ["1150"]
    surprise = payload["surprises"][0]
    assert surprise["last_price"] == 22.4
    assert surprise["badge"] == "انطلاقة الساعة الأولى / مفاجأة افتتاحية"
    assert surprise["origin"] == "opening_surprise"

    pure = scan_expected_ratios(
        snapshots=[_footprint("2222"), _footprint("1120")],
        live_quotes=quotes,
        pure_only=True,
        moment=moment,
    )
    assert pure["data"] == []
    assert pure["surprises"] == []

    later = scan_expected_ratios(
        snapshots=[_footprint("2222"), _footprint("1120")],
        live_quotes=quotes,
        moment=datetime(2026, 11, 29, 10, 31, tzinfo=TASI_TZ),
    )
    assert later["first_hour"] is False
    assert later["surprises"] == []
    assert later["data"][0]["close_price"] == 49.2


def test_calibration_nudges_weights_inside_the_base_band(tmp_path) -> None:
    from app.services.expected_calibration import BASE_WEIGHTS, learn, load_weights

    path = tmp_path / "calibration.json"
    rows = [
        {"symbol": "1120", "factors": {"clv": 1.0, "rvol": 0.2, "vcp": 0.1, "proximity": 0.4, "fundamental": 1.0}},
        {"symbol": "1211", "factors": {"clv": 0.9, "rvol": 0.2, "vcp": 0.1, "proximity": 0.3, "fundamental": 0.8}},
        {"symbol": "2222", "factors": {"clv": 0.1, "rvol": 0.9, "vcp": 1.0, "proximity": 0.2, "fundamental": 0.4}},
        {"symbol": "2280", "factors": {"clv": 0.0, "rvol": 0.8, "vcp": 0.9, "proximity": 0.2, "fundamental": 0.3}},
    ]
    outcomes = {"1120": 4.2, "1211": 3.1, "2222": -1.4, "2280": -0.6}
    updated = learn(rows, outcomes, outcome_session="2026-11-29", path=path)
    assert updated is not None
    assert abs(sum(updated.values()) - 100) < 0.2
    for factor, base in BASE_WEIGHTS.items():
        assert base * 0.70 - 0.01 <= updated[factor] <= base * 1.35 + 0.01
    assert updated["clv"] > BASE_WEIGHTS["clv"]
    assert updated["vcp"] < BASE_WEIGHTS["vcp"]
    again = learn(rows, outcomes, outcome_session="2026-11-29", path=path)
    assert again == updated
    assert learn(rows[:1], {"1120": 4.0}, outcome_session="2026-11-30", path=path) is None
    assert load_weights(path) == updated


def _coil_today() -> dict:
    return {
        "close": 49.0,
        "high": 50.0,
        "low": 46.0,
        "open": 48.2,
        "volume": 1_450_000,
        "change_percent": 1.4,
    }


def _coil_bars() -> list[dict]:
    bars: list[dict] = []
    start = date(2026, 10, 1)
    for index in range(16):
        tight = index >= 13
        bars.append(
            {
                "date": (start + timedelta(days=index)).isoformat(),
                "open": 48.6 if tight else 48.0,
                "high": 49.2 if tight else 50.0,
                "low": 48.2 if tight else 46.0,
                "close": 48.8 if tight else 48.0,
                "volume": 1_000_000,
            }
        )
    return bars


def _wide_bars() -> list[dict]:
    bars: list[dict] = []
    start = date(2026, 10, 1)
    for index in range(16):
        bars.append(
            {
                "date": (start + timedelta(days=index)).isoformat(),
                "open": 48.0,
                "high": 50.0,
                "low": 46.0,
                "close": 48.0,
                "volume": 1_000_000,
            }
        )
    return bars


def _limit_up(symbol: str, **overrides: object) -> dict:
    start = date(2026, 10, 1)
    bars: list[dict] = []
    for index in range(24):
        bars.append(
            {
                "date": (start + timedelta(days=index)).isoformat(),
                "open": 6.40,
                "high": 8.10 if index == 3 else 6.55,
                "low": 6.30,
                "close": 6.46,
                "volume": 1_000_000,
            }
        )
    row = _footprint(
        symbol,
        close=7.11,
        high=7.11,
        low=6.50,
        open=6.50,
        volume=2_500_000,
        change_percent=10.0,
        session_date="2026-12-06",
        bars=bars,
    )
    row.update(overrides)
    return row


def _surge(symbol: str, price: float, change: float, session_date: str) -> dict:
    return {
        "symbol": symbol,
        "last_price": price,
        "change_percent": change,
        "volume_ratio": 2.4,
        "session_date": session_date,
        "open": round(price / (1 + change / 100), 2),
    }


def _after_close() -> datetime:
    return datetime(2026, 11, 26, 16, 0, tzinfo=TASI_TZ)
