"""Institutional footprint + smart-money flow score from TASI TickChart tapes."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.fundamental_alignment import align_smart_kind
from app.services.shariah import company_name_for, is_debt_instrument, is_fund_instrument, is_prohibited, sector_for
from app.services.signals import is_valid_long_plan, long_trade_levels
from app.services.tasi_clock import now_riyadh, phase_label, session_phase

KIND_ACCUMULATION = "accumulation"
KIND_DISTRIBUTION = "distribution"
KIND_WATCH = "watch"

SIGNAL_ACCUMULATION = "تجميع صناديق"
SIGNAL_DISTRIBUTION = "تصريف مؤسسي"
SIGNAL_WATCH = "مراقبة مؤسسية"

BADGE_FUNDS = "صناديق"
BADGE_PORTFOLIO = "محفظة كبرى"
BADGE_DISTRIBUTION = "تصريف مؤسسي"
BADGE_WATCH = "مراقبة"

MIN_INST_VALUE = 50_000.0
MIN_SCORE_ACCUMULATION = 55.0
MIN_SCORE_DISTRIBUTION = 52.0
MIN_SCORE_WATCH = 45.0
PORTFOLIO_SCORE = 82.0
PORTFOLIO_BLOCK_VALUE = 1_000_000.0

HINT = (
    "أين تذهب الأموال الكبيرة: أعلى صافي تدفق نقدي مع صفقات كتل خلال الجلسة. "
    "الظهور هنا لا يعني فرصة دخول سريعة."
)
ESTIMATE_HINT = (
    "لا توجد صفقات كتل في تغذية الجلسة. التقدير من قفزة السيولة مقابل الأساس "
    "(1.3× مراقبة، 1.8× دخول أو خروج، وقناعة أعلى من 2.5×) مع صافٍ اتجاهي لا يقل عن 60% "
    "ومتوافق مع موقع السعر من متوسط الجلسة."
)

SPIKE_WATCH_MIN = 1.3
SPIKE_SIGNAL_MIN = 1.8
SPIKE_STRONG_MIN = 2.5
FLOW_SHARE_MIN = 0.60

ESTIMATE_IN = "تقدير: دخول سيولة"
ESTIMATE_OUT = "تقدير: خروج سيولة"
ESTIMATE_WATCH = "تقدير: مراقبة سيولة"

GENUINE_TITLE = "شراء حقيقي — صناديق البنوك وكبار المستثمرين"
GENUINE_VERIFIED = "شراء مؤسسي/كتل موثق"
GENUINE_ESTIMATE = "تقدير شراء كبير مؤكد"
GENUINE_ESTIMATE_STRONG = "تقدير شراء كبير — قناعة أعلى"
GENUINE_BUY_LIMIT = 20
_BLOCK_LIST_KEYS = ("block_records", "institutional_blocks", "block_prints")
_ARABIC_NAME = re.compile(r"[\u0600-\u06FF]")
_BARE_CODE = re.compile(r"^\d{4}$")


def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number in (float("inf"), float("-inf")):
        return None
    return number


def _clamp(value: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, value))


def _wall_qty(wall: Any) -> float:
    if not isinstance(wall, dict):
        return 0.0
    return max(0.0, _num(wall.get("quantity")) or 0.0)


def _wall_price(wall: Any) -> float | None:
    if not isinstance(wall, dict):
        return None
    price = _num(wall.get("price"))
    return price if price is not None and price > 0 else None


def score_institutional_flow(snapshot: dict[str, Any]) -> dict[str, Any]:
    """Measure smart-money dominance versus retail on a single TASI tape snapshot.

    Institutional Flow Score is 0–100:
      32% share of tape value that is institutional
      28% directional conviction (|institutional MFI − 50| × 2)
      18% block-print density
      14% clustered size near support / bid wall
       8% Level-2 wall alignment
    """

    inst_in = max(0.0, _num(snapshot.get("institutional_inflow")) or 0.0)
    inst_out = max(0.0, _num(snapshot.get("institutional_outflow")) or 0.0)
    retail_in = max(0.0, _num(snapshot.get("retail_inflow")) or 0.0)
    retail_out = max(0.0, _num(snapshot.get("retail_outflow")) or 0.0)
    inst_total = inst_in + inst_out
    retail_total = retail_in + retail_out
    all_flow = inst_total + retail_total
    inst_share = (inst_total / all_flow * 100.0) if all_flow > 0 else 0.0
    retail_share = (100.0 - inst_share) if all_flow > 0 else 0.0

    inst_mfi = _num(snapshot.get("institutional_mfi"))
    if inst_mfi is None:
        inst_mfi = (inst_in / inst_total * 100.0) if inst_total > 0 else 50.0
    retail_mfi = _num(snapshot.get("retail_mfi"))
    if retail_mfi is None:
        retail_mfi = (retail_in / retail_total * 100.0) if retail_total > 0 else 50.0

    blocks = max(0, int(_num(snapshot.get("block_trades")) or 0))
    clustered_buys = max(0, int(_num(snapshot.get("clustered_buys")) or 0))
    clustered_sells = max(0, int(_num(snapshot.get("clustered_sells")) or 0))
    clustered = max(0, int(_num(snapshot.get("clustered")) or (clustered_buys + clustered_sells)))
    cluster_run = max(0, int(_num(snapshot.get("cluster_run")) or 0))
    near_bid = bool(snapshot.get("near_bid_wall"))
    bid_qty = _wall_qty(snapshot.get("bid_wall"))
    ask_qty = _wall_qty(snapshot.get("ask_wall"))

    dominance = inst_share
    conviction = abs(inst_mfi - 50.0) * 2.0
    block_score = min(blocks / 8.0, 1.0) * 100.0
    cluster_raw = max(clustered, cluster_run * 1.2, clustered_buys, clustered_sells)
    cluster_score = min(cluster_raw / 6.0, 1.0) * 100.0
    if near_bid and clustered_buys >= 3:
        cluster_score = min(100.0, cluster_score + 15.0)

    wall_score = 0.0
    if bid_qty > 0 and bid_qty >= max(ask_qty, 1.0) * 1.5:
        wall_score = 80.0 if inst_mfi >= 52 else 40.0
    elif ask_qty > 0 and ask_qty >= max(bid_qty, 1.0) * 1.5:
        wall_score = 80.0 if inst_mfi <= 48 else 40.0
    if near_bid:
        wall_score = max(wall_score, 70.0)

    score = (
        0.32 * dominance
        + 0.28 * conviction
        + 0.18 * block_score
        + 0.14 * cluster_score
        + 0.08 * wall_score
    )
    return {
        "score": round(_clamp(score), 1),
        "inst_share": round(_clamp(inst_share), 1),
        "retail_share": round(_clamp(retail_share), 1),
        "inst_mfi": round(_clamp(inst_mfi), 1),
        "retail_mfi": round(_clamp(retail_mfi), 1),
        "net_inst": inst_in - inst_out,
        "inst_total": inst_total,
        "retail_total": retail_total,
        "blocks": blocks,
        "clustered": clustered,
        "clustered_buys": clustered_buys,
        "clustered_sells": clustered_sells,
        "cluster_run": cluster_run,
        "near_bid_wall": near_bid,
        "bid_wall_qty": bid_qty,
        "ask_wall_qty": ask_qty,
    }


def explicit_block_count(snapshot: dict[str, Any]) -> int:
    """How many explicit block prints the feed actually carried.

    Missing, null, blank, and empty lists are not block records. A positive
    count or a non-empty block list is.
    """

    for key in _BLOCK_LIST_KEYS:
        records = snapshot.get(key)
        if isinstance(records, list) and records:
            return len(records)
    if "block_trades" not in snapshot:
        return 0
    raw = snapshot.get("block_trades")
    if raw is None or raw == "":
        return 0
    if isinstance(raw, list):
        return len(raw)
    parsed = _num(raw)
    if parsed is None:
        return 0
    return max(0, int(parsed))


def _spike_multiple(snapshot: dict[str, Any]) -> float | None:
    """Largest liquidity multiple versus the session baseline or the tape ratio."""

    candidates: list[float] = []
    for key in ("volume_ratio", "minute_volume_ratio", "liquidity_flow"):
        value = _num(snapshot.get(key))
        if value is not None and value > 0:
            candidates.append(value)
    volume = _num(snapshot.get("volume") if snapshot.get("volume") not in (None, "") else snapshot.get("session_volume"))
    baseline = None
    for key in ("average_volume", "avg_volume", "baseline_volume"):
        baseline = _num(snapshot.get(key))
        if baseline is not None and baseline > 0:
            break
        baseline = None
    if volume is not None and volume > 0 and baseline is not None and baseline > 0:
        candidates.append(volume / baseline)
    if not candidates:
        return None
    return round(max(candidates), 2)


def _flow_legs(snapshot: dict[str, Any]) -> tuple[float | None, float | None, float | None]:
    inflow = _num(snapshot.get("inflow"))
    outflow = _num(snapshot.get("outflow"))
    if inflow is None and outflow is None:
        inst_in = _num(snapshot.get("institutional_inflow"))
        inst_out = _num(snapshot.get("institutional_outflow"))
        retail_in = _num(snapshot.get("retail_inflow"))
        retail_out = _num(snapshot.get("retail_outflow"))
        parts = (inst_in, inst_out, retail_in, retail_out)
        if any(part is not None and part > 0 for part in parts):
            inflow = max(0.0, inst_in or 0.0) + max(0.0, retail_in or 0.0)
            outflow = max(0.0, inst_out or 0.0) + max(0.0, retail_out or 0.0)
    net = _num(snapshot.get("net_flow"))
    if net is None and inflow is not None and outflow is not None:
        net = inflow - outflow
    total = max(0.0, inflow or 0.0) + max(0.0, outflow or 0.0)
    if total <= 0 and net is not None and net != 0:
        inflow = max(net, 0.0)
        outflow = max(-net, 0.0)
    if net is None or net == 0 or (max(0.0, inflow or 0.0) + max(0.0, outflow or 0.0)) <= 0:
        return None, None, net
    return max(0.0, inflow or 0.0), max(0.0, outflow or 0.0), net


def _session_vwap(snapshot: dict[str, Any]) -> float | None:
    vwap = _num(snapshot.get("session_vwap") if snapshot.get("session_vwap") not in (None, "") else snapshot.get("vwap"))
    if vwap is not None and vwap > 0:
        return vwap
    value = _num(snapshot.get("session_value") if snapshot.get("session_value") not in (None, "") else snapshot.get("value_traded"))
    volume = _num(snapshot.get("session_volume") if snapshot.get("session_volume") not in (None, "") else snapshot.get("volume"))
    if value is None or volume is None or value <= 0 or volume <= 0:
        return None
    return value / volume


def _estimate_score(spike: float, share: float) -> float:
    share_pts = _clamp((share - FLOW_SHARE_MIN) / (1.0 - FLOW_SHARE_MIN) * 100.0)
    if spike >= SPIKE_STRONG_MIN:
        base = 82.0 + min(10.0, (spike - SPIKE_STRONG_MIN) * 4.0)
    elif spike >= SPIKE_SIGNAL_MIN:
        span = SPIKE_STRONG_MIN - SPIKE_SIGNAL_MIN
        base = 62.0 + min(16.0, (spike - SPIKE_SIGNAL_MIN) / span * 16.0)
    else:
        span = SPIKE_SIGNAL_MIN - SPIKE_WATCH_MIN
        base = 46.0 + min(8.0, (spike - SPIKE_WATCH_MIN) / span * 8.0)
    return round(_clamp(base * 0.75 + share_pts * 0.25), 1)


def estimate_liquidity_flow(snapshot: dict[str, Any]) -> dict[str, Any] | None:
    """Estimate large-flow direction when the feed has no explicit block prints.

    A name qualifies only when the liquidity multiple, the directional net-flow
    share, and the price-versus-VWAP side all agree.
    """

    if explicit_block_count(snapshot) >= 1:
        return None
    symbol = str(snapshot.get("symbol") or "").strip().upper()
    if not is_tasi_main_symbol(symbol) or _blocked_name(symbol, snapshot):
        return None
    spike = _spike_multiple(snapshot)
    if spike is None or spike < SPIKE_WATCH_MIN:
        return None
    inflow, outflow, net = _flow_legs(snapshot)
    if inflow is None or outflow is None or net is None or net == 0:
        return None
    total = inflow + outflow
    if total <= 0:
        return None
    buy_share = inflow / total
    sell_share = outflow / total
    if net > 0 and buy_share + 1e-9 >= FLOW_SHARE_MIN:
        direction = "in"
        dominant = buy_share
    elif net < 0 and sell_share + 1e-9 >= FLOW_SHARE_MIN:
        direction = "out"
        dominant = sell_share
    else:
        return None
    price = _num(snapshot.get("last_price") or snapshot.get("price") or snapshot.get("close"))
    vwap = _session_vwap(snapshot)
    if price is None or price <= 0 or vwap is None or vwap <= 0:
        return None
    if direction == "in" and price + 1e-9 < vwap:
        return None
    if direction == "out" and price > vwap + 1e-9:
        return None
    strong = spike >= SPIKE_STRONG_MIN
    if spike >= SPIKE_SIGNAL_MIN:
        label = ESTIMATE_IN if direction == "in" else ESTIMATE_OUT
        kind = KIND_ACCUMULATION if direction == "in" else KIND_DISTRIBUTION
    else:
        label = ESTIMATE_WATCH
        kind = KIND_WATCH
    share_pct = round(dominant * 100.0, 1)
    side = "دخول سيولة" if direction == "in" else "خروج سيولة"
    reason = f"{label} — قفزة سيولة {spike:.2f}× وصافي اتجاهي {share_pct:.0f}%"
    if kind == KIND_WATCH:
        reason = f"{reason} — {side}"
    elif strong:
        reason = f"{reason} — قناعة أعلى"
    score = _estimate_score(spike, dominant)
    return {
        "symbol": symbol,
        "name": snapshot.get("name") or company_name_for(symbol) or symbol,
        "sector": snapshot.get("sector") or sector_for(symbol) or "",
        "last_price": price,
        "net_flow": net,
        "institutional_flow_score": score,
        "inst_share_pct": 0.0,
        "retail_share_pct": 0.0,
        "institutional_mfi": None,
        "retail_mfi": None,
        "block_trades": 0,
        "last_block_value": None,
        "clustered": 0,
        "clustered_buys": 0,
        "cluster_run": 0,
        "near_bid_wall": False,
        "bid_wall": None,
        "ask_wall": None,
        "signal": label,
        "signal_kind": kind,
        "badge": label,
        "reason": reason,
        "entry": None,
        "target": None,
        "stop": None,
        "plan_ok": False,
        "score": score,
        "estimated": True,
        "spike_multiple": spike,
        "flow_share_pct": share_pct,
    }


def _is_bare_code(value: str) -> bool:
    return bool(_BARE_CODE.fullmatch(value.strip()))


def arabic_company_name(symbol: str, fallback: Any = None) -> str:
    """Real Arabic company name. A bare ticker is never a display name."""

    ticker = str(symbol or "").strip().upper()
    listed = company_name_for(ticker)
    if listed and not _is_bare_code(listed) and _ARABIC_NAME.search(listed):
        return listed
    raw = str(fallback or "").strip()
    if raw and raw != ticker and not _is_bare_code(raw) and _ARABIC_NAME.search(raw):
        return raw
    return ""


def _blocked_name(symbol: str, snapshot: dict[str, Any]) -> bool:
    name = str(snapshot.get("name") or "")
    sector = str(snapshot.get("sector") or "")
    listed = company_name_for(symbol)
    if is_prohibited(symbol):
        return True
    if is_debt_instrument(symbol, name, sector) or is_fund_instrument(symbol, name, sector):
        return True
    return bool(listed) and (is_debt_instrument(symbol, listed, sector) or is_fund_instrument(symbol, listed, sector))


def _last_price(snapshot: dict[str, Any]) -> float | None:
    price = _num(snapshot.get("last_price") or snapshot.get("price") or snapshot.get("close"))
    if price is None or price <= 0:
        return None
    return price


def _supports_vwap(snapshot: dict[str, Any]) -> bool:
    price = _last_price(snapshot)
    vwap = _session_vwap(snapshot)
    if price is None or vwap is None or vwap <= 0:
        return False
    return price + 1e-9 >= vwap


def _verified_institutional_inflow(snapshot: dict[str, Any]) -> bool:
    inst_in = _num(snapshot.get("institutional_inflow"))
    inst_out = _num(snapshot.get("institutional_outflow"))
    if inst_in is None and inst_out is None:
        return False
    inflow = max(0.0, inst_in or 0.0)
    outflow = max(0.0, inst_out or 0.0)
    if inflow < MIN_INST_VALUE or inflow <= outflow:
        return False
    mfi = _num(snapshot.get("institutional_mfi"))
    if mfi is None and inflow + outflow > 0:
        mfi = inflow / (inflow + outflow) * 100.0
    return mfi is None or mfi >= 54.0


def _distribution_pressure(snapshot: dict[str, Any], classified: dict[str, Any] | None) -> bool:
    if classified and classified.get("signal_kind") == KIND_DISTRIBUTION:
        return True
    tape = _num(snapshot.get("net_flow"))
    if tape is not None and tape < 0:
        return True
    inst_in = _num(snapshot.get("institutional_inflow"))
    inst_out = _num(snapshot.get("institutional_outflow"))
    if inst_in is not None or inst_out is not None:
        if max(0.0, inst_in or 0.0) - max(0.0, inst_out or 0.0) < 0:
            return True
    if classified is not None:
        class_net = _num(classified.get("net_flow"))
        if class_net is not None and class_net < 0:
            return True
    return False


def _positive_net(snapshot: dict[str, Any], classified: dict[str, Any] | None) -> bool:
    if _distribution_pressure(snapshot, classified):
        return False
    found = False
    tape = _num(snapshot.get("net_flow"))
    if tape is not None and tape > 0:
        found = True
    inst_in = _num(snapshot.get("institutional_inflow"))
    inst_out = _num(snapshot.get("institutional_outflow"))
    if inst_in is not None or inst_out is not None:
        if max(0.0, inst_in or 0.0) - max(0.0, inst_out or 0.0) > 0:
            found = True
    if classified is not None:
        class_net = _num(classified.get("net_flow"))
        if class_net is not None and class_net > 0:
            found = True
    return found


def _buy_size(snapshot: dict[str, Any], classified: dict[str, Any] | None) -> tuple[float, float]:
    inst_in = max(0.0, _num(snapshot.get("institutional_inflow")) or 0.0)
    inst_out = max(0.0, _num(snapshot.get("institutional_outflow")) or 0.0)
    inst_net = inst_in - inst_out
    inflow, _outflow, net = _flow_legs(snapshot)
    tape_net = net if net is not None and net > 0 else 0.0
    block_value = _num(snapshot.get("last_block_value")) or 0.0
    if block_value < 0:
        block_value = 0.0
    class_net = _num(classified.get("net_flow")) if classified else None
    class_pos = class_net if class_net is not None and class_net > 0 else 0.0
    value = max(inst_net, tape_net, inflow or 0.0, block_value, class_pos, 0.0)
    volume = _num(snapshot.get("volume"))
    if volume is None or volume <= 0:
        volume = _num(snapshot.get("session_volume")) or 0.0
    return round(max(value, 0.0), 2), round(max(volume or 0.0, 0.0), 2)


def assess_genuine_buy(snapshot: dict[str, Any], classified: dict[str, Any] | None = None) -> dict[str, Any] | None:
    """Tier a real bank-fund / large-investor buy, or reject it.

    Verified tier: explicit block prints or verified institutional inflow,
    positive net flow, and price holding the session VWAP.
    Estimate tier: no explicit blocks, liquidity spike >= 1.8× (stronger at
    2.5×), at least 60% of the tape on the buy side, and the same VWAP support.
    Outflow, prohibited names, and sukuk never qualify.
    """

    symbol = str(snapshot.get("symbol") or "").strip().upper()
    if not is_tasi_main_symbol(symbol) or _blocked_name(symbol, snapshot):
        return None
    name = arabic_company_name(symbol, snapshot.get("name") or (classified or {}).get("name"))
    if not name:
        return None
    if not _positive_net(snapshot, classified) or not _supports_vwap(snapshot):
        return None
    buy_value, buy_volume = _buy_size(snapshot, classified)
    if buy_value <= 0 and buy_volume <= 0:
        return None
    blocks = explicit_block_count(snapshot)
    verified_flow = _verified_institutional_inflow(snapshot)
    if blocks >= 1 or verified_flow:
        if buy_value < MIN_INST_VALUE:
            return None
        if blocks >= 1 and verified_flow:
            reason = f"{GENUINE_VERIFIED} — كتل موثّقة وتدفق مؤسسي موجب فوق متوسط الجلسة"
        elif blocks >= 1:
            reason = f"{GENUINE_VERIFIED} — {blocks} صفقة كتل وصافي شراء موجب فوق متوسط الجلسة"
        else:
            reason = f"{GENUINE_VERIFIED} — تدفق مؤسسي موثّق وصافي شراء موجب فوق متوسط الجلسة"
        net = _num(snapshot.get("net_flow"))
        if net is None or net <= 0:
            net = _num((classified or {}).get("net_flow")) or buy_value
        return {
            "symbol": symbol,
            "name": name,
            "tier": "verified",
            "badge": GENUINE_VERIFIED,
            "strength": "standard",
            "buy_value": buy_value,
            "buy_volume": buy_volume,
            "reason": reason,
            "net_flow": net,
            "score": round(max(_num((classified or {}).get("score")) or 0.0, 70.0), 1),
            "spike": _spike_multiple(snapshot),
            "share": None,
        }
    if blocks >= 1:
        return None
    spike = _spike_multiple(snapshot)
    if spike is None or spike < SPIKE_SIGNAL_MIN:
        return None
    inflow, outflow, net = _flow_legs(snapshot)
    if inflow is None or outflow is None or net is None or net <= 0:
        return None
    total = inflow + outflow
    if total <= 0 or inflow / total + 1e-9 < FLOW_SHARE_MIN:
        return None
    strong = spike >= SPIKE_STRONG_MIN
    badge = GENUINE_ESTIMATE_STRONG if strong else GENUINE_ESTIMATE
    share = round((inflow / total) * 100.0, 1)
    reason = f"{badge} — قفزة سيولة {spike:.2f}× وصافي شرائي {share:.0f}% فوق متوسط الجلسة"
    return {
        "symbol": symbol,
        "name": name,
        "tier": "estimated",
        "badge": badge,
        "strength": "strong" if strong else "standard",
        "buy_value": buy_value,
        "buy_volume": buy_volume,
        "reason": reason,
        "net_flow": net,
        "score": _estimate_score(spike, inflow / total),
        "spike": spike,
        "share": share,
    }


def _apply_verdict(row: dict[str, Any], verdict: dict[str, Any] | None) -> None:
    row["genuine"] = bool(verdict)
    row["genuine_tier"] = verdict["tier"] if verdict else ""
    row["genuine_badge"] = verdict["badge"] if verdict else ""
    row["genuine_strength"] = verdict["strength"] if verdict else ""
    row["genuine_rank"] = None
    row["buy_value"] = float(verdict["buy_value"]) if verdict else 0.0
    row["buy_volume"] = float(verdict["buy_volume"]) if verdict else 0.0
    if row.get("net_flow") is None:
        row["net_flow"] = float(verdict["net_flow"]) if verdict else 0.0
    if verdict and verdict.get("name"):
        row["name"] = verdict["name"]
    if verdict and verdict["tier"] == "verified":
        row["estimated"] = False


def _materialize_genuine_row(snapshot: dict[str, Any], verdict: dict[str, Any]) -> dict[str, Any]:
    symbol = verdict["symbol"]
    price = _last_price(snapshot)
    entry = target = stop = None
    plan_ok = False
    if verdict["tier"] == "verified":
        entry, target, stop, plan_ok = _long_plan(snapshot)
    blocks = explicit_block_count(snapshot)
    return {
        "symbol": symbol,
        "name": verdict["name"],
        "sector": snapshot.get("sector") or sector_for(symbol) or "",
        "last_price": price,
        "net_flow": verdict["net_flow"],
        "institutional_flow_score": verdict["score"],
        "inst_share_pct": 0.0,
        "retail_share_pct": 0.0,
        "institutional_mfi": _num(snapshot.get("institutional_mfi")),
        "retail_mfi": _num(snapshot.get("retail_mfi")),
        "block_trades": blocks,
        "last_block_value": _num(snapshot.get("last_block_value")),
        "clustered": max(0, int(_num(snapshot.get("clustered")) or 0)),
        "clustered_buys": max(0, int(_num(snapshot.get("clustered_buys")) or 0)),
        "cluster_run": max(0, int(_num(snapshot.get("cluster_run")) or 0)),
        "near_bid_wall": bool(snapshot.get("near_bid_wall")),
        "bid_wall": snapshot.get("bid_wall") if isinstance(snapshot.get("bid_wall"), dict) else None,
        "ask_wall": snapshot.get("ask_wall") if isinstance(snapshot.get("ask_wall"), dict) else None,
        "signal": verdict["badge"],
        "signal_kind": KIND_ACCUMULATION,
        "badge": verdict["badge"],
        "reason": verdict["reason"],
        "entry": entry,
        "target": target,
        "stop": stop,
        "plan_ok": plan_ok,
        "score": verdict["score"],
        "estimated": False,
        "spike_multiple": verdict.get("spike"),
        "flow_share_pct": verdict.get("share"),
        "genuine": True,
        "genuine_tier": verdict["tier"],
        "genuine_badge": verdict["badge"],
        "genuine_strength": verdict["strength"],
        "genuine_rank": None,
        "buy_value": verdict["buy_value"],
        "buy_volume": verdict["buy_volume"],
    }


def _rank_genuine(rows: list[dict[str, Any]]) -> None:
    qualifiers = [row for row in rows if row.get("genuine")]
    qualifiers.sort(key=lambda row: str(row.get("symbol") or ""))
    qualifiers.sort(
        key=lambda row: (float(row.get("buy_value") or 0), float(row.get("buy_volume") or 0)),
        reverse=True,
    )
    kept: set[int] = set()
    for index, row in enumerate(qualifiers[:GENUINE_BUY_LIMIT], start=1):
        row["genuine"] = True
        row["genuine_rank"] = index
        kept.add(id(row))
    for row in qualifiers:
        if id(row) in kept:
            continue
        row["genuine"] = False
        row["genuine_tier"] = ""
        row["genuine_badge"] = ""
        row["genuine_strength"] = ""
        row["genuine_rank"] = None


def _has_footprint(metrics: dict[str, Any]) -> bool:
    if metrics["blocks"] >= 1:
        return True
    if metrics["inst_total"] >= MIN_INST_VALUE:
        return True
    if metrics["clustered"] >= 3 or metrics["cluster_run"] >= 3:
        return True
    if metrics["near_bid_wall"] and metrics["inst_mfi"] >= 55:
        return True
    return False


def _kind(metrics: dict[str, Any]) -> str | None:
    if not _has_footprint(metrics):
        return None
    net = metrics["net_inst"]
    mfi = metrics["inst_mfi"]
    score = metrics["score"]
    clustered_buys = metrics["clustered_buys"]
    clustered_sells = metrics["clustered_sells"]
    blocks = metrics["blocks"]
    near_bid = metrics["near_bid_wall"]
    buy_cluster = clustered_buys >= 3 or (near_bid and clustered_buys >= 2) or metrics["cluster_run"] >= 3
    sell_cluster = clustered_sells >= 3 or metrics["cluster_run"] >= 3
    if (
        net > 0
        and mfi >= 54
        and score >= MIN_SCORE_ACCUMULATION
        and (blocks >= 2 or buy_cluster or (near_bid and mfi >= 58))
    ):
        return KIND_ACCUMULATION
    if (
        net < 0
        and mfi <= 46
        and score >= MIN_SCORE_DISTRIBUTION
        and (blocks >= 2 or sell_cluster)
    ):
        return KIND_DISTRIBUTION
    if score >= MIN_SCORE_WATCH:
        return KIND_WATCH
    return None


def _badge(kind: str, score: float, last_block_value: float | None) -> str:
    if kind == KIND_ACCUMULATION:
        if score >= PORTFOLIO_SCORE or (last_block_value or 0) >= PORTFOLIO_BLOCK_VALUE:
            return BADGE_PORTFOLIO
        return BADGE_FUNDS
    if kind == KIND_DISTRIBUTION:
        return BADGE_DISTRIBUTION
    return BADGE_WATCH


def _reason(kind: str, metrics: dict[str, Any]) -> str:
    share = metrics["inst_share"]
    blocks = metrics["blocks"]
    if kind == KIND_ACCUMULATION:
        if metrics["near_bid_wall"] and metrics["clustered_buys"] >= 3:
            return (
                f"كتل شرائية متجمعة قرب جدار الطلب — الصناديق تهيمن بنسبة {share:.0f}% مقابل التجزئة"
            )
        if blocks >= 2:
            return f"{blocks} صفقات كتل شرائية — تدفق مؤسسي داخل السهم مقابل سيولة تجزئة أضعف"
        return "تجميع مؤسسي موثّق قرب الدعم مع سيطرة الصناديق على الشريط"
    if kind == KIND_DISTRIBUTION:
        return f"كتل بيعية وتدفق مؤسسي خارج — الصناديق تصرّف بنسبة سيطرة {share:.0f}%"
    return "نشاط مؤسسي مختلط — راقب الكتل وجدار الطلب قبل الركوب مع المحافظ"


def _long_plan(snapshot: dict[str, Any]) -> tuple[float | None, float | None, float | None, bool]:
    last = _num(snapshot.get("last_price") or snapshot.get("entry") or snapshot.get("close"))
    if last is None or last <= 0:
        return None, None, None, False
    atr = _num(snapshot.get("atr"))
    floors = [
        value
        for value in (
            _num(snapshot.get("support")),
            _num(snapshot.get("session_low")),
            _num(snapshot.get("swing_low")),
            _wall_price(snapshot.get("bid_wall")),
        )
        if value is not None and 0 < value < last
    ]
    swing = min(floors) if floors else None
    try:
        target, stop = long_trade_levels(last, atr=atr, swing_low=swing)
    except ValueError:
        return round(last, 4), None, None, False
    entry = round(last, 4)
    target_f = round(float(target), 4)
    stop_f = round(float(stop), 4)
    return entry, target_f, stop_f, is_valid_long_plan(entry, target_f, stop_f)


def classify_smart_money(snapshot: dict[str, Any]) -> dict[str, Any] | None:
    """Turn a tape snapshot into a smart-money radar row, or None if retail-only."""

    symbol = str(snapshot.get("symbol") or "").strip().upper()
    if not is_tasi_main_symbol(symbol) or _blocked_name(symbol, snapshot):
        return None
    metrics = score_institutional_flow(snapshot)
    kind = _kind(metrics)
    if kind is None:
        return None
    kind, paper_note = align_smart_kind(kind, symbol, snapshot)
    last_block = _num(snapshot.get("last_block_value"))
    entry = target = stop = None
    plan_ok = False
    if kind == KIND_ACCUMULATION:
        entry, target, stop, plan_ok = _long_plan(snapshot)
    else:
        last = _num(snapshot.get("last_price") or snapshot.get("close"))
        entry = round(last, 4) if last is not None and last > 0 else None
    signal = {
        KIND_ACCUMULATION: SIGNAL_ACCUMULATION,
        KIND_DISTRIBUTION: SIGNAL_DISTRIBUTION,
        KIND_WATCH: SIGNAL_WATCH,
    }[kind]
    badge = _badge(kind, metrics["score"], last_block)
    reason = _reason(kind, metrics)
    if paper_note and kind == KIND_ACCUMULATION:
        reason = f"{paper_note} — {reason}"
    elif paper_note:
        reason = paper_note
    return {
        "symbol": symbol,
        "name": snapshot.get("name") or company_name_for(symbol) or symbol,
        "sector": snapshot.get("sector") or sector_for(symbol) or "",
        "last_price": _num(snapshot.get("last_price")) or entry,
        "net_flow": metrics["net_inst"],
        "institutional_flow_score": metrics["score"],
        "inst_share_pct": metrics["inst_share"],
        "retail_share_pct": metrics["retail_share"],
        "institutional_mfi": metrics["inst_mfi"],
        "retail_mfi": metrics["retail_mfi"],
        "block_trades": metrics["blocks"],
        "last_block_value": last_block,
        "clustered": metrics["clustered"],
        "clustered_buys": metrics["clustered_buys"],
        "cluster_run": metrics["cluster_run"],
        "near_bid_wall": metrics["near_bid_wall"],
        "bid_wall": snapshot.get("bid_wall") if isinstance(snapshot.get("bid_wall"), dict) else None,
        "ask_wall": snapshot.get("ask_wall") if isinstance(snapshot.get("ask_wall"), dict) else None,
        "signal": signal,
        "signal_kind": kind,
        "badge": badge,
        "reason": reason,
        "entry": entry,
        "target": target,
        "stop": stop,
        "plan_ok": plan_ok,
        "score": metrics["score"],
        "estimated": False,
        "spike_multiple": None,
        "flow_share_pct": None,
    }


def snapshots_from_feed(feed: Any) -> list[dict[str, Any]]:
    if feed is None:
        return []
    custom = getattr(feed, "smart_money_snapshots", None)
    if callable(custom):
        try:
            rows = custom()
        except Exception:
            rows = []
        if isinstance(rows, list) and rows:
            return rows
    reports: list[dict[str, Any]] = []
    universe_fn = getattr(feed, "_universe_symbols", None)
    report_fn = getattr(feed, "radar_report", None)
    if not callable(universe_fn) or not callable(report_fn):
        return reports
    for symbol in universe_fn() or []:
        ticker = str(symbol or "").strip().upper()
        if not is_tasi_main_symbol(ticker) or is_prohibited(ticker):
            continue
        try:
            report = report_fn(ticker)
        except Exception:
            continue
        if isinstance(report, dict):
            reports.append(report)
    return reports


def scan_smart_money(
    feed: Any = None,
    *,
    snapshots: list[dict[str, Any]] | None = None,
    moment: Any = None,
    source: str = "TickChart",
) -> dict[str, Any]:
    current = now_riyadh(moment)
    phase = session_phase(current)
    raw = snapshots if snapshots is not None else snapshots_from_feed(feed)
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in raw or []:
        snapshot = item if isinstance(item, dict) else {}
        block_count = explicit_block_count(snapshot)
        classified: dict[str, Any] | None
        if block_count >= 1:
            enriched = snapshot
            if int(_num(snapshot.get("block_trades")) or 0) < 1:
                enriched = {**snapshot, "block_trades": block_count}
            classified = classify_smart_money(enriched)
            if classified is not None and (
                int(classified.get("block_trades") or 0) < 1 or abs(float(classified.get("net_flow") or 0)) <= 0
            ):
                classified = None
            elif classified is not None:
                classified["estimated"] = False
        else:
            classified = estimate_liquidity_flow(snapshot)
        verdict = assess_genuine_buy(snapshot, classified)
        if classified is None:
            if verdict is None:
                continue
            classified = _materialize_genuine_row(snapshot, verdict)
        else:
            _apply_verdict(classified, verdict)
            arabic = arabic_company_name(classified["symbol"], classified.get("name") or snapshot.get("name"))
            if arabic:
                classified["name"] = arabic
        if classified["symbol"] in seen:
            continue
        seen.add(classified["symbol"])
        rows.append(classified)
    _rank_genuine(rows)
    rows.sort(
        key=lambda row: (
            0 if row.get("estimated") else 1,
            abs(float(row.get("net_flow") or 0)),
            float(row.get("spike_multiple") or 0),
            int(row.get("block_trades") or 0),
        ),
        reverse=True,
    )
    accumulation = sum(1 for row in rows if row["signal_kind"] == KIND_ACCUMULATION)
    distribution = sum(1 for row in rows if row["signal_kind"] == KIND_DISTRIBUTION)
    watch = sum(1 for row in rows if row["signal_kind"] == KIND_WATCH)
    scanned = current if isinstance(current, datetime) else now_riyadh()
    estimates = sum(1 for row in rows if row.get("estimated"))
    if rows and estimates == len(rows):
        hint = ESTIMATE_HINT
    elif estimates:
        hint = f"{HINT} عند غياب الكتل يُقدَّر التدفق من قفزة السيولة والصافي."
    else:
        hint = HINT
    return {
        "success": True,
        "session_phase": phase,
        "session_label": phase_label(phase),
        "source": source,
        "count": len(rows),
        "accumulation_count": accumulation,
        "distribution_count": distribution,
        "watch_count": watch,
        "genuine_count": sum(1 for row in rows if row.get("genuine")),
        "hint": hint,
        "scanned_at": scanned.isoformat(),
        "data": rows,
    }
