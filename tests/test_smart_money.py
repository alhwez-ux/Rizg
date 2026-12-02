from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.models.schemas import SmartMoneyScanResponse
from app.routers.smart_money import router as smart_money_router
from app.models.screener import is_tasi_main_symbol
from app.services.shariah import is_debt_instrument, is_prohibited, listed_name_map
from app.services.smart_money import (
    BADGE_PORTFOLIO,
    ESTIMATE_IN,
    ESTIMATE_OUT,
    ESTIMATE_WATCH,
    GENUINE_BUY_LIMIT,
    GENUINE_ESTIMATE,
    GENUINE_ESTIMATE_STRONG,
    GENUINE_VERIFIED,
    KIND_ACCUMULATION,
    KIND_DISTRIBUTION,
    KIND_WATCH,
    SIGNAL_ACCUMULATION,
    arabic_company_name,
    assess_genuine_buy,
    classify_smart_money,
    estimate_liquidity_flow,
    scan_smart_money,
    score_institutional_flow,
)
from app.services.signals import is_valid_long_plan


def _accum_snapshot(**overrides):
    row = {
        "symbol": "1120",
        "name": "مصرف الراجحي",
        "sector": "البنوك",
        "last_price": 90.0,
        "atr": 1.1,
        "session_low": 89.4,
        "support": 89.6,
        "block_trades": 5,
        "last_block_value": 2_400_000,
        "institutional_inflow": 8_000_000,
        "institutional_outflow": 400_000,
        "retail_inflow": 900_000,
        "retail_outflow": 1_200_000,
        "institutional_mfi": 95,
        "retail_mfi": 43,
        "clustered": 5,
        "clustered_buys": 5,
        "clustered_sells": 0,
        "cluster_run": 4,
        "near_bid_wall": True,
        "bid_wall": {"price": 89.6, "quantity": 80_000},
        "ask_wall": {"price": 90.2, "quantity": 8_000},
    }
    row.update(overrides)
    return row


def _dist_snapshot(**overrides):
    row = {
        "symbol": "2010",
        "name": "سابك",
        "last_price": 64.0,
        "block_trades": 4,
        "last_block_value": 900_000,
        "institutional_inflow": 200_000,
        "institutional_outflow": 5_500_000,
        "retail_inflow": 800_000,
        "retail_outflow": 700_000,
        "institutional_mfi": 8,
        "retail_mfi": 53,
        "clustered": 4,
        "clustered_buys": 0,
        "clustered_sells": 4,
        "cluster_run": 3,
        "near_bid_wall": False,
        "bid_wall": {"price": 63.8, "quantity": 6_000},
        "ask_wall": {"price": 64.2, "quantity": 40_000},
    }
    row.update(overrides)
    return row


def test_flow_score_favors_institutional_blocks_near_bid_wall() -> None:
    metrics = score_institutional_flow(_accum_snapshot())
    assert metrics["score"] >= 70
    assert metrics["inst_share"] > metrics["retail_share"]
    assert metrics["inst_mfi"] >= 90


def test_retail_tape_has_no_smart_money_row() -> None:
    row = classify_smart_money(
        {
            "symbol": "1120",
            "last_price": 90.0,
            "block_trades": 0,
            "institutional_inflow": 0,
            "institutional_outflow": 0,
            "retail_inflow": 2_000_000,
            "retail_outflow": 1_800_000,
            "retail_mfi": 52,
            "clustered": 0,
        }
    )
    assert row is None


def test_accumulation_row_carries_verified_long_plan() -> None:
    row = classify_smart_money(_accum_snapshot())
    assert row is not None
    assert row["signal_kind"] == KIND_ACCUMULATION
    assert row["signal"] == SIGNAL_ACCUMULATION
    assert row["badge"] == BADGE_PORTFOLIO
    assert row["institutional_flow_score"] >= 70
    assert row["plan_ok"] is True
    assert is_valid_long_plan(row["entry"], row["target"], row["stop"])
    assert row["target"] > row["entry"] > row["stop"] > 0


def test_distribution_row_does_not_offer_a_long_plan() -> None:
    row = classify_smart_money(_dist_snapshot())
    assert row is not None
    assert row["signal_kind"] == KIND_DISTRIBUTION
    assert row["plan_ok"] is False
    assert row["target"] is None
    assert row["stop"] is None


def test_smart_money_keeps_block_flow_and_skips_plain_liquidity() -> None:
    payload = scan_smart_money(
        snapshots=[
            _dist_snapshot(symbol="2222", name="أرامكو", institutional_outflow=20_000_000, block_trades=6),
            _accum_snapshot(),
            {
                "symbol": "1180",
                "last_price": 40.0,
                "block_trades": 0,
                "institutional_inflow": 9_000_000,
                "institutional_outflow": 100_000,
                "institutional_mfi": 90,
            },
        ]
    )
    symbols = [row["symbol"] for row in payload["data"]]
    assert "1180" not in symbols
    assert symbols[0] == "2222"
    assert "1120" in symbols
    assert all(int(row["block_trades"]) >= 1 for row in payload["data"])


def test_scan_ranks_fund_accumulation_ahead_of_distribution() -> None:
    payload = scan_smart_money(
        snapshots=[_dist_snapshot(), _accum_snapshot(), {"symbol": "9999"}],
        moment=None,
    )
    assert payload["accumulation_count"] == 1
    assert payload["distribution_count"] == 1
    assert payload["data"][0]["symbol"] == "1120"
    assert payload["data"][0]["signal_kind"] == KIND_ACCUMULATION


def _spike_snapshot(**overrides):
    row = {
        "symbol": "1120",
        "name": "مصرف الراجحي",
        "last_price": 91.0,
        "session_vwap": 90.0,
        "volume": 1_800_000,
        "average_volume": 1_000_000,
        "volume_ratio": 1.8,
        "inflow": 700_000,
        "outflow": 300_000,
        "net_flow": 400_000,
        "block_trades": 0,
    }
    row.update(overrides)
    return row


def test_liquidity_spike_estimates_inflow_at_one_point_eight() -> None:
    row = estimate_liquidity_flow(_spike_snapshot())
    assert row is not None
    assert row["estimated"] is True
    assert row["signal"] == ESTIMATE_IN
    assert row["badge"] == ESTIMATE_IN
    assert row["signal_kind"] == KIND_ACCUMULATION
    assert row["spike_multiple"] == 1.8
    assert row["flow_share_pct"] == 70.0
    assert row["plan_ok"] is False
    assert "1.80×" in row["reason"]
    assert "70%" in row["reason"]


def test_liquidity_spike_at_two_point_five_keeps_the_inflow_label_with_higher_conviction() -> None:
    mild = estimate_liquidity_flow(_spike_snapshot(volume_ratio=1.9, volume=1_900_000))
    strong = estimate_liquidity_flow(_spike_snapshot(volume_ratio=2.5, volume=2_500_000))
    assert mild is not None and strong is not None
    assert mild["signal"] == ESTIMATE_IN
    assert strong["signal"] == ESTIMATE_IN
    assert strong["spike_multiple"] == 2.5
    assert strong["institutional_flow_score"] > mild["institutional_flow_score"]
    assert "قناعة أعلى" in strong["reason"]


def test_early_liquidity_spike_is_a_watch_estimate() -> None:
    row = estimate_liquidity_flow(_spike_snapshot(volume_ratio=1.5, volume=1_500_000))
    assert row is not None
    assert row["signal"] == ESTIMATE_WATCH
    assert row["signal_kind"] == KIND_WATCH
    assert row["spike_multiple"] == 1.5
    edge = estimate_liquidity_flow(_spike_snapshot(volume_ratio=1.79, volume=1_790_000))
    assert edge is not None
    assert edge["signal"] == ESTIMATE_WATCH


def test_liquidity_spike_estimates_outflow_below_vwap() -> None:
    row = estimate_liquidity_flow(
        _spike_snapshot(
            symbol="2010",
            last_price=63.0,
            session_vwap=64.0,
            volume_ratio=2.2,
            inflow=200_000,
            outflow=800_000,
            net_flow=-600_000,
        )
    )
    assert row is not None
    assert row["signal"] == ESTIMATE_OUT
    assert row["signal_kind"] == KIND_DISTRIBUTION
    assert row["flow_share_pct"] == 80.0


def test_liquidity_fallback_rejects_weak_spike_mixed_flow_and_vwap_mismatch() -> None:
    assert estimate_liquidity_flow(_spike_snapshot(volume_ratio=1.2, volume=1_200_000)) is None
    mixed = _spike_snapshot(inflow=550_000, outflow=450_000, net_flow=100_000)
    assert estimate_liquidity_flow(mixed) is None
    below = _spike_snapshot(last_price=89.0, session_vwap=90.0)
    assert estimate_liquidity_flow(below) is None
    assert estimate_liquidity_flow(_spike_snapshot(session_vwap=None, value_traded=None, session_value=None)) is None


def test_missing_or_empty_block_fields_use_the_liquidity_fallback() -> None:
    for blocks in (None, "", 0):
        row = estimate_liquidity_flow(_spike_snapshot(block_trades=blocks))
        assert row is not None
        assert row["estimated"] is True
    missing = _spike_snapshot()
    missing.pop("block_trades")
    assert estimate_liquidity_flow(missing)["estimated"] is True
    empty_list = estimate_liquidity_flow(_spike_snapshot(block_records=[]))
    assert empty_list is not None and empty_list["estimated"] is True


def test_explicit_blocks_stay_unestimated_and_plain_flow_stays_hidden() -> None:
    payload = scan_smart_money(
        snapshots=[
            _accum_snapshot(),
            _spike_snapshot(symbol="1211", name="معادن", volume_ratio=2.4, volume=2_400_000, net_flow=2_000_000),
            {
                "symbol": "1180",
                "last_price": 40.0,
                "block_trades": 0,
                "institutional_inflow": 9_000_000,
                "institutional_outflow": 100_000,
                "institutional_mfi": 90,
            },
        ]
    )
    by_symbol = {row["symbol"]: row for row in payload["data"]}
    assert by_symbol["1120"]["estimated"] is False
    assert by_symbol["1120"]["badge"] == BADGE_PORTFOLIO
    assert by_symbol["1211"]["estimated"] is True
    assert by_symbol["1211"]["signal"] == ESTIMATE_IN
    assert "1180" not in by_symbol
    assert payload["data"][0]["symbol"] == "1120"


def test_smart_money_scan_endpoint() -> None:
    class _Feed:
        def smart_money_snapshots(self):
            return [_accum_snapshot()]

    app = FastAPI()
    app.include_router(smart_money_router)
    app.state.tickchart = _Feed()
    client = TestClient(app)
    response = client.get("/api/v1/smart-money/scan")
    assert response.status_code == 200
    body = SmartMoneyScanResponse.model_validate(response.json())
    assert body.count == 1
    assert body.accumulation_count == 1
    assert body.data[0].badge == BADGE_PORTFOLIO
    assert body.data[0].target is not None
    assert body.data[0].stop is not None
    assert body.data[0].target > body.data[0].entry > body.data[0].stop
    assert body.data[0].genuine is False


def _eligible_names(limit: int) -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    for symbol, name in sorted(listed_name_map().items()):
        if is_prohibited(symbol) or is_debt_instrument(symbol, name) or not is_tasi_main_symbol(symbol):
            continue
        if not arabic_company_name(symbol, name):
            continue
        found.append((symbol, name))
        if len(found) >= limit:
            break
    return found


def test_genuine_buy_verified_tier_needs_blocks_or_inflow_plus_vwap() -> None:
    held = _accum_snapshot(last_price=91.0, session_vwap=90.0, net_flow=7_600_000)
    verdict = assess_genuine_buy(held)
    assert verdict is not None
    assert verdict["tier"] == "verified"
    assert verdict["badge"] == GENUINE_VERIFIED
    assert verdict["name"] == "الراجحي"
    assert verdict["name"] != "1120"
    assert assess_genuine_buy(_accum_snapshot(last_price=89.0, session_vwap=90.0)) is None
    inflow_only = {
        "symbol": "1211",
        "name": "1211",
        "last_price": 48.0,
        "session_vwap": 47.0,
        "institutional_inflow": 3_000_000,
        "institutional_outflow": 100_000,
        "institutional_mfi": 92,
        "net_flow": 2_400_000,
        "block_trades": 0,
    }
    verified = assess_genuine_buy(inflow_only)
    assert verified is not None
    assert verified["tier"] == "verified"
    assert verified["name"] == "معادن"


def test_genuine_buy_estimate_tiers_and_rejects_outflow() -> None:
    standard = assess_genuine_buy(_spike_snapshot())
    assert standard is not None
    assert standard["tier"] == "estimated"
    assert standard["badge"] == GENUINE_ESTIMATE
    assert standard["strength"] == "standard"
    strong = assess_genuine_buy(_spike_snapshot(volume_ratio=2.5, volume=2_500_000))
    assert strong is not None
    assert strong["badge"] == GENUINE_ESTIMATE_STRONG
    assert strong["strength"] == "strong"
    assert assess_genuine_buy(_spike_snapshot(volume_ratio=1.5, volume=1_500_000)) is None
    assert assess_genuine_buy(
        _spike_snapshot(
            symbol="2010",
            name="سابك",
            last_price=63.0,
            session_vwap=64.0,
            inflow=200_000,
            outflow=800_000,
            net_flow=-600_000,
            volume_ratio=2.2,
        )
    ) is None
    blocked = assess_genuine_buy(_spike_snapshot(symbol="1120", name="صكوك الراجحي"))
    assert blocked is None
    prohibited = assess_genuine_buy(
        _spike_snapshot(symbol="1010", name="بنك الرياض", last_price=28, session_vwap=27, volume_ratio=2.2)
    )
    assert prohibited is None


def test_genuine_buy_ranks_by_value_and_keeps_top_20() -> None:
    names = _eligible_names(GENUINE_BUY_LIMIT + 1)
    assert len(names) == GENUINE_BUY_LIMIT + 1
    snapshots = []
    for index, (symbol, name) in enumerate(names):
        value = (index + 1) * 250_000
        snapshots.append(
            {
                "symbol": symbol,
                "name": name,
                "last_price": 20.0,
                "session_vwap": 19.0,
                "volume": 1_000 + index,
                "average_volume": 400,
                "volume_ratio": 2.0,
                "inflow": value,
                "outflow": value * 0.2,
                "net_flow": value * 0.8,
                "block_trades": 0,
            }
        )
    snapshots.append(
        _dist_snapshot(
            symbol="2010",
            name="سابك",
            last_price=63.0,
            session_vwap=64.0,
            net_flow=-9_000_000,
            institutional_outflow=9_000_000,
        )
    )
    payload = scan_smart_money(snapshots=snapshots)
    genuine = sorted((row for row in payload["data"] if row.get("genuine")), key=lambda row: row["genuine_rank"])
    assert payload["genuine_count"] == GENUINE_BUY_LIMIT
    assert len(genuine) == GENUINE_BUY_LIMIT
    values = [row["buy_value"] for row in genuine]
    assert values == sorted(values, reverse=True)
    assert genuine[0]["genuine_rank"] == 1
    assert genuine[-1]["genuine_rank"] == GENUINE_BUY_LIMIT
    assert names[0][0] not in {row["symbol"] for row in genuine}
    assert names[-1][0] == genuine[0]["symbol"]
    assert all(row["name"] and row["name"] != row["symbol"] for row in genuine)
    assert all(row["signal_kind"] != KIND_DISTRIBUTION and float(row["net_flow"]) > 0 for row in genuine)
    assert all(not is_prohibited(row["symbol"]) for row in payload["data"])
    assert all(not is_debt_instrument(row["symbol"], row["name"]) for row in payload["data"])


def test_explicit_blocks_outrank_the_estimate_and_keep_the_verified_badge() -> None:
    payload = scan_smart_money(
        snapshots=[
            _spike_snapshot(symbol="1211", name="معادن", volume_ratio=2.4, volume=2_400_000, net_flow=900_000, inflow=1_000_000, outflow=100_000),
            _accum_snapshot(last_price=91.0, session_vwap=90.0, net_flow=7_600_000),
        ]
    )
    by_symbol = {row["symbol"]: row for row in payload["data"]}
    assert by_symbol["1120"]["genuine"] is True
    assert by_symbol["1120"]["genuine_tier"] == "verified"
    assert by_symbol["1120"]["genuine_badge"] == GENUINE_VERIFIED
    assert by_symbol["1120"]["estimated"] is False
    assert by_symbol["1120"]["name"] == "الراجحي"
    assert by_symbol["1211"]["genuine"] is True
    assert by_symbol["1211"]["genuine_tier"] == "estimated"
    assert by_symbol["1120"]["genuine_rank"] < by_symbol["1211"]["genuine_rank"]
    assert by_symbol["1120"]["buy_value"] > by_symbol["1211"]["buy_value"]
