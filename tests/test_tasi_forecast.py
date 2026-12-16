from app.services.tasi_forecast import forecast_index, parse_monthly_chart


def _rows(closes: list[float], *, volume: float | list[float] = 100.0, year: int = 2015) -> list[dict]:
    rows = []
    for index, close in enumerate(closes):
        month = (index % 12) + 1
        y = year + index // 12
        amount = volume[index] if isinstance(volume, list) else volume
        rows.append({"date": f"{y:04d}-{month:02d}-01", "close": close, "volume": amount})
    return rows


def test_a_rebound_from_the_lower_decade_is_an_upside_opportunity() -> None:
    closes = [14000 - index * 50 for index in range(100)]
    closes += [9000 + index * 80 for index in range(20)]
    reading = forecast_index(_rows(closes, volume=120))
    assert reading["coverage"] == "decade"
    assert reading["direction"] == "up"
    assert reading["stance"] == "opportunity"
    assert reading["support"] < reading["last"] <= reading["upside"]
    assert reading["caution_level"] > reading["last"]


def test_a_rollover_near_the_decade_high_raises_caution() -> None:
    closes = [6000 + index * 60 for index in range(110)]
    closes += [12540 - index * 90 for index in range(10)]
    volumes = [100.0] * 110 + [40.0] * 10
    reading = forecast_index(_rows(closes, volume=volumes))
    assert reading["coverage"] == "decade"
    assert reading["position"] >= 0.82
    assert reading["stance"] == "caution"
    assert reading["direction"] in {"down", "flat"}


def test_a_short_record_does_not_invent_levels() -> None:
    reading = forecast_index(_rows([10000, 10100, 9900, 10050]))
    assert reading["coverage"] == "none"
    assert reading["stance"] == "caution"
    assert reading["direction"] == "flat"
    assert reading["upside"] is None
    assert reading["support"] is None


def test_a_partial_window_cannot_call_an_opportunity() -> None:
    closes = [8000 + index * 30 for index in range(18)]
    reading = forecast_index(_rows(closes, year=2024))
    assert reading["coverage"] == "partial"
    assert reading["stance"] != "opportunity"


def test_monthly_chart_keeps_the_latest_close_in_each_month() -> None:
    payload = {
        "chart": {
            "result": [
                {
                    "timestamp": [1_704_067_200, 1_706_745_600, 1_735_689_600],
                    "indicators": {"quote": [{"close": [11000, 11250, None], "volume": [10, 12, 4]}]},
                }
            ]
        }
    }
    rows = parse_monthly_chart(payload)
    assert len(rows) == 2
    assert rows[-1]["close"] == 11250
