from datetime import datetime

from app.core.config import Settings
from app.services.alert_stamp import AlertEmitClock
from app.services.liquidity_engine import LiquidityRadarEngine
from app.services.shariah import is_debt_instrument, is_prohibited
from app.services.tasi_clock import TASI_TZ
from app.services.tickchart_integration import TickChartFeed
import app.services.alert_stamp as alert_stamp


class _Broadcaster:
    async def broadcast(self, symbol: str, message: dict) -> None:
        return None

    def subscribed_symbols(self) -> set[str]:
        return set()


def _hhmm(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone(TASI_TZ).strftime("%H:%M")


def _day(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone(TASI_TZ).date().isoformat()


def test_repeated_alerts_keep_hour_minute_and_date(monkeypatch) -> None:
    assert is_prohibited("1010")
    assert is_debt_instrument("1120", "صكوك الراجحي")
    assert is_debt_instrument("5300", "صكوك")
    emit = datetime(2026, 12, 3, 15, 2, tzinfo=TASI_TZ)
    opened = datetime(2026, 12, 3, 15, 9, tzinfo=TASI_TZ)
    newest = datetime(2026, 12, 3, 16, 11, tzinfo=TASI_TZ)
    clock = {"at": opened}

    def frozen(moment: datetime | None = None) -> datetime:
        if moment is None:
            return clock["at"]
        if moment.tzinfo is None:
            return moment.replace(tzinfo=TASI_TZ)
        return moment.astimezone(TASI_TZ)

    monkeypatch.setattr(alert_stamp, "now_riyadh", frozen)
    surge_id = f"surge-2222-{int(emit.timestamp())}"
    market = [
        {"symbol": "7010", "name": "اس تي سي", "signal": "entry", "entry": True, "trap": {}},
        {"symbol": "1010", "name": "الرياض", "signal": "entry", "entry": True, "trap": {}},
        {"symbol": "1120", "name": "صكوك الراجحي", "signal": "entry", "entry": True, "trap": {}},
        {"symbol": "5300", "name": "صكوك", "signal": "entry", "entry": True, "trap": {}},
    ]
    settings = Settings(
        _env_file=None,
        tickchart_api_key="test-key",
        sahmk_api_key="test-key",
        enable_mock_feed=False,
    )
    feed = TickChartFeed(LiquidityRadarEngine(), _Broadcaster(), settings)
    feed._intraday_surge_notices = lambda: [
        {
            "id": surge_id,
            "kind": "surge",
            "symbol": "2222",
            "name": "أرامكو السعودية",
            "title": "انطلاقة لحظية",
            "message": "أرامكو السعودية (2222) — السعر 27.40 · +3.20%",
        }
    ]
    feed._genuine_buy_notices = lambda: []
    feed.market_rows = lambda: list(market)
    feed.opportunities = lambda: []
    feed._under_watch.snapshot = lambda: []

    first = feed.alerts()
    clock["at"] = newest
    second = feed.alerts()
    surge = _by_id(first, surge_id)
    entry = _by_id(first, "entry-7010")
    assert _hhmm(surge["at"]) == "15:02"
    assert _day(surge["at"]) == "2026-12-03"
    assert _hhmm(entry["at"]) == "15:09"
    assert _day(entry["at"]) == "2026-12-03"
    assert _by_id(second, surge_id)["at"] == surge["at"]
    assert _by_id(second, "entry-7010")["at"] == entry["at"]
    assert _hhmm(_by_id(second, "entry-7010")["at"]) == "15:09"
    symbols = {str(item["symbol"]) for item in second}
    names = " ".join(str(item.get("name") or "") for item in second)
    assert "1010" not in symbols
    assert "1120" not in symbols
    assert "5300" not in symbols
    assert "صكوك" not in names
    assert "أرامكو السعودية" in surge["message"]
    assert "27.40" in surge["message"]
    assert "(2222)" in surge["message"]

    market.append({"symbol": "1211", "name": "معادن", "signal": "entry", "entry": True, "trap": {}})
    third = feed.alerts()
    fresh = _by_id(third, "entry-1211")
    assert _hhmm(fresh["at"]) == "16:11"
    assert _day(fresh["at"]) == "2026-12-03"
    assert fresh["at"] != entry["at"]
    assert _by_id(third, "entry-7010")["at"] == entry["at"]
    assert _hhmm(_by_id(third, surge_id)["at"]) == "15:02"


def test_missing_id_keeps_the_first_session_clock(monkeypatch) -> None:
    opened = datetime(2026, 12, 3, 11, 5, tzinfo=TASI_TZ)
    moved = datetime(2026, 12, 3, 11, 40, tzinfo=TASI_TZ)
    clock = {"at": opened}

    def frozen(moment: datetime | None = None) -> datetime:
        if moment is None:
            return clock["at"]
        if moment.tzinfo is None:
            return moment.replace(tzinfo=TASI_TZ)
        return moment.astimezone(TASI_TZ)

    monkeypatch.setattr(alert_stamp, "now_riyadh", frozen)
    stamper = AlertEmitClock()
    notice = {"kind": "opportunity", "symbol": "2280", "name": "المراعي", "title": "فرصة", "message": "مراقبة"}
    first = stamper.stamp(dict(notice))
    clock["at"] = moved
    second = stamper.stamp(dict(notice))
    assert first["at"] == second["at"]
    assert _hhmm(first["at"]) == "11:05"
    assert _day(first["at"]) == "2026-12-03"
    other = stamper.stamp({"kind": "trap", "symbol": "2280", "name": "المراعي", "title": "فخ", "message": "فخ"})
    assert _hhmm(other["at"]) == "11:40"
    assert other["at"] != first["at"]


def _by_id(items: list[dict], notice_id: str) -> dict:
    return next(item for item in items if item.get("id") == notice_id)
