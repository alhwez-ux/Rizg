from datetime import datetime, timedelta

from app.services.reversal_radar import (
    LIQ_ANOMALOUS,
    LIQ_CONFIRMED,
    LIQ_THIN,
    confirmed_liquidity,
    evaluate_reversal,
    fold_4h,
    scan_reversal_radar,
)


def _bar(close: float, volume: float = 100_000, *, wick: float = 0.2, green: bool = True) -> dict:
    open_ = close - 0.15 if green else close + 0.15
    return {
        "open": open_,
        "high": max(open_, close) + wick,
        "low": min(open_, close) - wick,
        "close": close,
        "volume": volume,
    }


def _rise(count: int = 240) -> list[dict]:
    return [_bar(40 + index * 0.2) for index in range(count)]


def test_a_short_history_is_not_a_reversal_signal() -> None:
    assert evaluate_reversal(_rise(40), {"net_flow": 1}) is None


def test_thin_and_anomalous_liquidity_are_not_confirmed() -> None:
    candle = {"open": 10, "high": 10.2, "low": 9.9, "close": 10.1, "volume": 1_000, "ranged": True}
    volumes = [100_000.0] * 20 + [1_000.0]
    assert confirmed_liquidity(volumes, candle, {"net_flow": 5}) == LIQ_THIN
    spike = {"open": 10, "high": 10.01, "low": 9.99, "close": 10, "volume": 900_000, "ranged": True}
    assert confirmed_liquidity(volumes[:-1] + [900_000], spike, {"net_flow": 5}) == LIQ_ANOMALOUS
    real = {"open": 10, "high": 10.4, "low": 9.8, "close": 10.3, "volume": 220_000, "ranged": True}
    assert confirmed_liquidity(volumes[:-1] + [220_000], real, {"net_flow": 80_000}) == LIQ_CONFIRMED


def test_prohibited_fund_unlisted_and_sukuk_stay_out() -> None:
    history = _rise()
    rows = scan_reversal_radar(
        snapshots=[
            {"symbol": "1010", "name": "الرياض", "history": history, "net_flow": 10, "last_price": 80},
            {"symbol": "4701", "name": "صندوق الخبير للنمو والدخل المتداول", "history": history, "net_flow": 10},
            {"symbol": "1120", "name": "صندوق الراجحي", "history": history, "net_flow": 10, "last_price": 80},
            {"symbol": "7771", "name": "صكوك الاختبار", "history": history, "net_flow": 10, "last_price": 80},
        ]
    )
    assert rows["data"] == []


def test_a_reclaim_above_the_mean_is_an_entry_and_the_stop_is_under_the_wick() -> None:
    closes = [40 + index * 0.2 for index in range(201)]
    price = closes[-1]
    seq: list[float] = []
    for _ in range(16):
        price *= 0.988
        seq.append(price)
    seq.append(price * 1.06)
    trial = closes[:-17] + seq
    bars = [_bar(close) for close in trial[:-1]]
    bars[-1]["low"] = 60.0
    bars.append(_bar(trial[-1], volume=220_000, wick=0.25, green=True))
    flow = {"net_flow": 50_000, "buy_volume": 80, "sell_volume": 20}
    reading = evaluate_reversal(bars, flow)
    assert reading is not None
    assert reading["entry_ready"] is True
    assert reading["liquidity"] == "confirmed"
    assert reading["stop"] is not None and reading["stop"] < 60.0
    broken = evaluate_reversal(bars, flow, live_price=reading["stop"] * 0.99)
    assert broken is not None and broken["stop_hit"] is True and broken["entry_ready"] is False


def test_a_partial_reading_stays_visible_without_becoming_an_entry() -> None:
    reading = evaluate_reversal(_rise(), {"net_flow": 1})
    assert reading is not None
    assert reading["entry_ready"] is False
    assert reading["exit_ready"] is False
    assert sum(1 for item in reading["entry_checks"] if item["met"]) >= 1
    scanned = scan_reversal_radar(snapshots=[{"symbol": "1120", "name": "الراجحي", "history": _rise(), "net_flow": 1, "last_price": 80}])
    assert [row["symbol"] for row in scanned["data"]] == ["1120"]
    assert scanned["data"][0]["entry_ready"] is False


def test_hourly_candles_fold_into_four_hour_buckets() -> None:
    start = datetime(2026, 12, 8, 8, 0)
    hourly = []
    for step in range(8):
        stamp = start + timedelta(hours=step)
        hourly.append({"timestamp": stamp, "open": 10, "high": 11, "low": 9, "close": 10 + step, "volume": 100})
    folded = fold_4h(hourly)
    assert len(folded) == 2
    assert folded[0]["open"] == 10
    assert folded[0]["close"] == 13
    assert folded[0]["volume"] == 400
    assert folded[1]["high"] == 11
    assert folded[1]["low"] == 9
