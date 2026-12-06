from datetime import date, datetime, timedelta

from app.services.tasi_clock import TASI_TZ
from app.services.weekly_gift import reference_session, scan_weekly_gift


def test_a_completed_close_returns_the_next_session_pick() -> None:
    sunday = datetime(2026, 12, 6, 16, 0, tzinfo=TASI_TZ)
    assert reference_session(sunday).isoformat() == "2026-12-06"
    payload = scan_weekly_gift(snapshots=[_gift("1120", end=date(2026, 12, 6))], moment=sunday)
    assert payload["session_date"] == "2026-12-06"
    assert payload["next_session_date"] == "2026-12-07"
    assert payload["message"] == ""
    pick = payload["pick"]
    assert pick["symbol"] == "1120"
    assert pick["qualified"] is True
    assert pick["accumulation_met"] is True
    assert pick["rebound_met"] is True
    assert pick["breakout_met"] is True
    assert "راجحي" in pick["name"]
    assert pick["name"] != "1120"
    _assert_plan(pick)
    assert float(pick["breakout_price"]) < pick["close_price"]
    assert "لم يتحقق" not in pick["accumulation"]
    assert "لم يتحقق" not in pick["rebound"]
    assert "لم يتحقق" not in pick["breakout"]


def test_several_full_pillars_are_ranked_and_capped() -> None:
    moment = datetime(2026, 12, 3, 16, 0, tzinfo=TASI_TZ)
    names = [
        ("1120", 5_000_000),
        ("1140", 4_000_000),
        ("1150", 3_000_000),
        ("1020", 2_500_000),
        ("1182", 2_200_000),
    ]
    payload = scan_weekly_gift(
        snapshots=[_gift(symbol, last_volume=volume) for symbol, volume in names],
        moment=moment,
    )
    symbols = [row["symbol"] for row in payload["picks"]]
    assert symbols == ["1120", "1140", "1150", "1020"]
    assert "1182" not in symbols
    assert all(row["qualified"] is True for row in payload["picks"])
    assert payload["pick"]["symbol"] == "1120"
    _assert_plan(payload["pick"])


def test_fallback_is_the_single_highest_score_and_marks_the_miss() -> None:
    moment = datetime(2026, 12, 3, 16, 0, tzinfo=TASI_TZ)
    stronger = _gift("1120", last_volume=850_000)
    weaker = _gift("1140", last_volume=700_000)
    payload = scan_weekly_gift(snapshots=[weaker, stronger], moment=moment)
    assert len(payload["picks"]) == 1
    pick = payload["picks"][0]
    assert pick["symbol"] == "1120"
    assert pick["qualified"] is False
    assert pick["accumulation_met"] is False
    assert "لم يتحقق" in pick["accumulation"]
    assert pick["rebound_met"] is True
    assert pick["breakout_met"] is True
    assert payload["message"] == ""
    _assert_plan(pick)


def test_prohibited_debt_and_pure_filter() -> None:
    moment = datetime(2026, 12, 3, 16, 0, tzinfo=TASI_TZ)
    sukuk = _gift("2010")
    sukuk["name"] = "صكوك سابك"
    bond = _gift("5274")
    bond["name"] = "سندات اختبار"
    snapshots = [sukuk, bond, _gift("1010"), _gift("2222"), _gift("1120")]
    mixed = scan_weekly_gift(snapshots=snapshots, pure_only=False, moment=moment)
    symbols = [row["symbol"] for row in mixed["picks"]]
    assert "1120" in symbols
    assert "2222" in symbols
    assert "1010" not in symbols
    assert "2010" not in symbols
    assert "5274" not in symbols
    pure = scan_weekly_gift(snapshots=snapshots, pure_only=True, moment=moment)
    assert [row["symbol"] for row in pure["picks"]] == ["1120"]


def test_a_later_print_does_not_replace_the_reference_close() -> None:
    moment = datetime(2026, 12, 4, 11, 0, tzinfo=TASI_TZ)
    gift = _gift("1120")
    gift["bars"].append(
        {
            "date": "2026-12-04",
            "open": 30,
            "high": 31,
            "low": 29,
            "close": 30.5,
            "volume": 5_000_000,
        }
    )

    class Book:
        def close_history(self, symbol: str) -> list[dict]:
            return gift["bars"]

        def get(self, symbol: str) -> dict:
            return {
                "session_date": "2026-12-03",
                "last_price": 40,
                "volume": 9_000_000,
                "high": 41,
                "low": 39,
            }

    class Feed:
        _quotes = Book()

        def _universe_symbols(self) -> list[str]:
            return ["1120"]

    payload = scan_weekly_gift(Feed(), moment=moment)
    assert payload["session_date"] == "2026-12-03"
    assert payload["pick"]["close_price"] == 24.6
    assert payload["next_session_date"] == "2026-12-06"


def test_before_the_close_and_on_the_weekend_the_last_completed_session_stays() -> None:
    early = datetime(2026, 12, 3, 11, 0, tzinfo=TASI_TZ)
    assert reference_session(early).isoformat() == "2026-12-02"
    payload = scan_weekly_gift(snapshots=[_gift("1120")], moment=early)
    assert payload["session_date"] == "2026-12-02"
    assert payload["pick"]["close_price"] != 24.6
    reference = next(bar["close"] for bar in _gift("1120")["bars"] if bar["date"] == "2026-12-02")
    assert payload["pick"]["close_price"] == reference
    weekend = scan_weekly_gift(snapshots=[_gift("1120")], moment=datetime(2026, 12, 5, 12, 0, tzinfo=TASI_TZ))
    assert weekend["session_date"] == "2026-12-03"
    assert weekend["next_session_date"] == "2026-12-06"
    assert weekend["pick"]["symbol"] == "1120"
    assert weekend["pick"]["close_price"] == 24.6


def test_after_the_close_the_daily_gift_uses_todays_close() -> None:
    thursday = _gift("1120", end=date(2026, 12, 3))
    feed = _feed(thursday["bars"], session_date="2026-12-06", last_price=26.4, high=26.5, low=24.7, volume=2_400_000)
    before = scan_weekly_gift(feed, moment=datetime(2026, 12, 6, 15, 29, tzinfo=TASI_TZ))
    assert before["session_date"] == "2026-12-03"
    assert before["pick"]["close_price"] == 24.6
    after = scan_weekly_gift(feed, moment=datetime(2026, 12, 6, 15, 30, tzinfo=TASI_TZ))
    assert after["session_date"] == "2026-12-06"
    assert after["next_session_date"] == "2026-12-07"
    assert after["pick"]["symbol"] == "1120"
    assert after["pick"]["close_price"] == 26.4


def test_a_close_only_bar_keeps_its_close_and_takes_the_official_range() -> None:
    bars = _gift("1120", end=date(2026, 12, 3))["bars"]
    bars.append({"date": "2026-12-06", "close": 26.0, "high": None, "low": None, "open": None, "volume": 2_400_000})
    feed = _feed(bars, session_date="2026-12-06", last_price=30.0, high=26.5, low=24.7, open=24.8, volume=2_400_000)
    payload = scan_weekly_gift(feed, moment=datetime(2026, 12, 6, 16, 0, tzinfo=TASI_TZ))
    assert payload["session_date"] == "2026-12-06"
    assert payload["pick"]["close_price"] == 26.0
    assert payload["pick"]["accumulation_met"] is True


def test_an_empty_feed_keeps_a_short_arabic_status() -> None:
    class Feed:
        def _universe_symbols(self) -> list[str]:
            return []

    payload = scan_weekly_gift(Feed(), moment=datetime(2026, 12, 3, 16, 0, tzinfo=TASI_TZ))
    assert payload["picks"] == []
    assert payload["pick"] is None
    assert "لا تتوفر" in payload["message"]


def _assert_plan(pick: dict) -> None:
    close = pick["close_price"]
    stop = float(pick["stop_loss"])
    targets = [float(pick[key]) for key in ("target_1", "target_2", "target_3")]
    assert stop < close
    assert close - stop <= close * 0.06 + 0.01
    assert targets[0] < targets[1] < targets[2]
    assert targets[0] > close
    assert targets[2] <= round(close * 1.10, 2)


def _feed(bars: list[dict], **quote: object) -> object:
    stored = {"session_date": "2026-12-06", **quote}

    class Book:
        def close_history(self, symbol: str) -> list[dict]:
            return bars

        def get(self, symbol: str) -> dict:
            return stored

    class Feed:
        _quotes = Book()

        def _universe_symbols(self) -> list[str]:
            return ["1120"]

    return Feed()


def _gift(symbol: str, *, end: date | None = None, last_volume: float = 2_000_000) -> dict:
    plan = [
        (21.4, 21.8, 21.2),
        (21.6, 21.9, 21.3),
        (21.5, 21.8, 21.3),
        (21.2, 21.6, 21.0),
        (20.6, 21.2, 20.0),
        (21.0, 21.4, 20.8),
        (21.4, 21.7, 21.1),
        (22.0, 22.3, 21.6),
        (22.4, 22.7, 22.1),
        (22.2, 22.6, 22.15),
        (22.3, 22.5, 22.0),
        (22.8, 23.1, 22.4),
        (23.2, 23.5, 22.9),
        (23.5, 23.8, 23.2),
        (23.7, 24.0, 23.4),
        (23.8, 24.0, 23.5),
        (23.9, 24.0, 23.6),
        (24.6, 24.9, 24.2),
    ]
    day = end or datetime(2026, 12, 3, tzinfo=TASI_TZ).date()
    bars = []
    for close, high, low in reversed(plan):
        while day.weekday() in {4, 5}:
            day -= timedelta(days=1)
        bars.append(
            {
                "date": day.isoformat(),
                "open": close - 0.1,
                "high": high,
                "low": low,
                "close": close,
                "volume": last_volume if close == 24.6 else 800_000,
            }
        )
        day -= timedelta(days=1)
    bars.reverse()
    return {"symbol": symbol, "bars": bars}
