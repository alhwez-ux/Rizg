from datetime import datetime, timedelta

from app.services.tasi_clock import TASI_TZ
from app.services.weekly_gift import reference_thursday, scan_weekly_gift


def test_thursday_after_the_close_uses_that_session() -> None:
    moment = datetime(2026, 12, 3, 16, 0, tzinfo=TASI_TZ)
    assert reference_thursday(moment).isoformat() == "2026-12-03"
    payload = scan_weekly_gift(snapshots=[_gift("1120"), _gift("1010"), _gift("5274")], moment=moment)
    assert payload["active"] is True
    assert payload["session_date"] == "2026-12-03"
    assert payload["pick"]["symbol"] == "1120"
    assert payload["pick"]["name"]
    assert payload["pick"]["name"] != "1120"
    close = payload["pick"]["close_price"]
    assert close == 24.6
    breakout = float(payload["pick"]["breakout_price"])
    stop = float(payload["pick"]["stop_loss"])
    targets = [float(payload["pick"][key]) for key in ("target_1", "target_2", "target_3")]
    assert breakout < close
    assert stop < close
    assert close - stop <= close * 0.06 + 0.01
    assert targets[0] < targets[1] < targets[2]
    assert targets[0] > close
    assert targets[2] <= round(close * 1.10, 2)
    assert "تجميع" in payload["pick"]["accumulation"] or "سيولة" in payload["pick"]["accumulation"]
    assert payload["message"] == ""


def test_a_quiet_thursday_is_not_forced_into_a_pick() -> None:
    moment = datetime(2026, 12, 3, 16, 0, tzinfo=TASI_TZ)
    quiet = _gift("1120")
    for bar in quiet["bars"]:
        bar["volume"] = 800_000
    payload = scan_weekly_gift(snapshots=[quiet], moment=moment)
    assert payload["pick"] is None
    assert "لا يوجد سهم" in payload["message"]


def test_pure_filter_and_debt_names_stay_out() -> None:
    moment = datetime(2026, 12, 3, 16, 0, tzinfo=TASI_TZ)
    sukuk = _gift("1120")
    sukuk["name"] = "صكوك الراجحي"
    payload = scan_weekly_gift(snapshots=[sukuk, _gift("2222")], pure_only=True, moment=moment)
    assert payload["pick"] is None


def test_a_later_print_does_not_replace_thursday_close() -> None:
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
            return {"session_date": "2026-12-04", "last_price": 40, "volume": 9_000_000, "high": 41, "low": 39}

    class Feed:
        _quotes = Book()

        def _universe_symbols(self) -> list[str]:
            return ["1120"]

    payload = scan_weekly_gift(Feed(), moment=moment)
    assert payload["session_date"] == "2026-12-03"
    assert payload["pick"]["close_price"] == 24.6


def test_before_thursday_close_the_new_session_is_not_used() -> None:
    early = datetime(2026, 12, 3, 11, 0, tzinfo=TASI_TZ)
    assert reference_thursday(early).isoformat() == "2026-11-26"
    payload = scan_weekly_gift(snapshots=[_gift("1120")], moment=early)
    assert payload["session_date"] == "2026-11-26"
    assert payload["pick"] is None
    weekend = scan_weekly_gift(snapshots=[_gift("1120")], moment=datetime(2026, 12, 5, 12, 0, tzinfo=TASI_TZ))
    assert weekend["session_date"] == "2026-12-03"
    assert weekend["pick"]["symbol"] == "1120"


def _gift(symbol: str) -> dict:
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
    day = datetime(2026, 12, 3, tzinfo=TASI_TZ).date()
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
                "volume": 2_000_000 if close == 24.6 else 800_000,
            }
        )
        day -= timedelta(days=1)
    bars.reverse()
    return {"symbol": symbol, "bars": bars}
