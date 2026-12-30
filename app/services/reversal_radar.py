"""Medium-term reversal radar: Bollinger, RSI, EMA 200, and confirmed liquidity.

This reading is separate from the platform guidance labels and from the
existing technical score. A missing high, low, or liquidity print stays silent.
"""

from __future__ import annotations

import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Any

from app.models.screener import is_tasi_main_symbol
from app.services.shariah import company_name_for, is_debt_instrument, is_prohibited, is_unlisted_symbol, sector_for
from app.services.tasi_clock import now_riyadh

BB_PERIOD = 20
BB_MULT = 2.0
RSI_PERIOD = 14
EMA_PERIOD = 200
RSI_OS = 30.0
RSI_OB = 70.0
STOP_CUSHION = 0.0015
VOLUME_FLOOR = 10_000.0
VOLUME_CONFIRM = 1.5
VOLUME_SPIKE = 4.0
THIN_RANGE = 0.002
TOUCH_LOOKBACK = 5

ENTRY_ABOVE_EMA = "السعر فوق متوسط 200"
ENTRY_LOWER_BAND = "ملامسة أو اختراق الحد السفلي لبولنجر"
ENTRY_RSI_TURN = "RSI عند 30 أو دونه ثم انحناء للأعلى"
ENTRY_RECLAIM = "شمعة خضراء أغلقت داخل بولنجر مع عودة RSI فوق 30"
EXIT_UPPER_BAND = "ملامسة أو اختراق الحد العلوي لبولنجر"
EXIT_RSI_HOT = "RSI عند 70 أو فوقه"
EXIT_REVERSAL = "شمعة انعكاس هابطة مع كسر RSI تحت 70"
PARTIAL_MID = "جني جزئي عند الخط الأوسط لبولنجر ونقل الوقف لنقطة الدخول"

LIQ_CONFIRMED = "confirmed"
LIQ_THIN = "thin"
LIQ_ANOMALOUS = "anomalous"
LIQ_ABSENT = "absent"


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


def _positive(value: Any) -> float | None:
    number = _num(value)
    if number is None or number <= 0:
        return None
    return number


def _blocked(symbol: str, name: str | None = None, sector: str | None = None) -> bool:
    ticker = str(symbol or "").strip().upper()
    label = f"{name or ''} {sector or ''}"
    if not is_tasi_main_symbol(ticker):
        return True
    if is_unlisted_symbol(ticker) or is_prohibited(ticker) or is_debt_instrument(ticker, name, sector):
        return True
    return "صندوق" in label


def _sma(values: list[float], period: int) -> float | None:
    if period < 1 or len(values) < period:
        return None
    window = values[-period:]
    return sum(window) / period


def _stdev(values: list[float], period: int) -> float | None:
    mean = _sma(values, period)
    if mean is None:
        return None
    window = values[-period:]
    variance = sum((value - mean) ** 2 for value in window) / period
    return variance ** 0.5


def _ema(values: list[float], period: int) -> float | None:
    if period < 1 or len(values) < period:
        return None
    weight = 2.0 / (period + 1)
    current = sum(values[:period]) / period
    for price in values[period:]:
        current = price * weight + current * (1.0 - weight)
    return current


def _rsi_tail(closes: list[float], period: int = RSI_PERIOD) -> list[float]:
    if period < 2 or len(closes) < period + 1:
        return []
    gain = 0.0
    loss = 0.0
    for index in range(1, period + 1):
        delta = closes[index] - closes[index - 1]
        if delta >= 0:
            gain += delta
        else:
            loss -= delta
    avg_gain = gain / period
    avg_loss = loss / period
    series: list[float] = [_rsi_value(avg_gain, avg_loss)]
    for index in range(period + 1, len(closes)):
        delta = closes[index] - closes[index - 1]
        up = delta if delta > 0 else 0.0
        down = -delta if delta < 0 else 0.0
        avg_gain = (avg_gain * (period - 1) + up) / period
        avg_loss = (avg_loss * (period - 1) + down) / period
        series.append(_rsi_value(avg_gain, avg_loss))
    return series


def _rsi_value(avg_gain: float, avg_loss: float) -> float:
    if avg_loss == 0:
        return 50.0 if avg_gain == 0 else 100.0
    rs = avg_gain / avg_loss
    return 100.0 - (100.0 / (1.0 + rs))


def _bars(history: Any) -> list[dict[str, float | bool]]:
    rows: list[dict[str, float | bool]] = []
    if not isinstance(history, list):
        return rows
    for item in history:
        if not isinstance(item, dict):
            continue
        close = _positive(item.get("close") or item.get("last_price"))
        if close is None:
            continue
        high = _positive(item.get("high"))
        low = _positive(item.get("low"))
        open_ = _positive(item.get("open"))
        volume = _num(item.get("volume"))
        rows.append(
            {
                "open": open_ if open_ is not None else close,
                "high": high if high is not None else close,
                "low": low if low is not None else close,
                "close": close,
                "volume": 0.0 if volume is None or volume < 0 else volume,
                "ranged": high is not None and low is not None,
            }
        )
    return rows


_RIYADH = timezone(timedelta(hours=3))
_SERIES_TTL = 30 * 60
_SERIES_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_FRAME_CAP = 40


def _as_datetime(stamp: Any) -> datetime | None:
    if isinstance(stamp, datetime):
        return stamp
    if isinstance(stamp, (int, float)) and stamp > 0:
        seconds = float(stamp) / 1000.0 if float(stamp) > 10_000_000_000 else float(stamp)
        return datetime.fromtimestamp(seconds, tz=timezone.utc)
    if isinstance(stamp, str) and stamp.strip():
        text = stamp.strip().replace("Z", "+00:00")
        try:
            return datetime.fromisoformat(text)
        except ValueError:
            return None
    return None


def fold_4h(hourly: Any) -> list[dict[str, Any]]:
    """Fold timestamped hourly candles into 4-hour Riyadh buckets."""

    buckets: dict[str, dict[str, Any]] = {}
    if not isinstance(hourly, list):
        return []
    for item in hourly:
        if not isinstance(item, dict):
            continue
        stamp = _as_datetime(item.get("timestamp") or item.get("ts") or item.get("date"))
        if stamp is None:
            continue
        if stamp.tzinfo is not None:
            stamp = stamp.astimezone(_RIYADH)
        close = _positive(item.get("close"))
        if close is None:
            continue
        hour = (stamp.hour // 4) * 4
        key = stamp.strftime("%Y-%m-%d") + f"-{hour:02d}"
        high = _positive(item.get("high")) or close
        low = _positive(item.get("low")) or close
        open_ = _positive(item.get("open")) or close
        volume = _num(item.get("volume")) or 0.0
        current = buckets.get(key)
        if current is None:
            buckets[key] = {
                "open": open_,
                "high": high,
                "low": low,
                "close": close,
                "volume": max(0.0, volume),
            }
            continue
        current["high"] = max(float(current["high"]), high)
        current["low"] = min(float(current["low"]), low)
        current["close"] = close
        current["volume"] = float(current["volume"]) + max(0.0, volume)
    return [buckets[key] for key in sorted(buckets)]


def confirmed_liquidity(volumes: list[float], candle: dict[str, float | bool], flow: dict[str, Any]) -> str:
    """Separate a real buy print from a thin tape or a one-bar anomaly."""

    if len(volumes) < 10:
        return LIQ_ABSENT
    prior = [value for value in volumes[-21:-1] if value > 0]
    if len(prior) < 8:
        return LIQ_ABSENT
    ordered = sorted(prior)
    median = ordered[len(ordered) // 2]
    volume = float(candle.get("volume") or 0.0)
    if median <= 0 or volume < VOLUME_FLOOR:
        return LIQ_THIN
    close = float(candle["close"])
    high = float(candle["high"])
    low = float(candle["low"])
    span = (high - low) / close if close > 0 else 0.0
    spiked = volume > median * VOLUME_SPIKE
    if spiked and span < THIN_RANGE:
        return LIQ_ANOMALOUS
    buy = _buy_side(flow)
    if spiked and not buy:
        return LIQ_ANOMALOUS
    if volume < median * VOLUME_CONFIRM or not buy:
        return LIQ_THIN
    return LIQ_CONFIRMED


def _buy_side(flow: dict[str, Any]) -> bool:
    net = _num(flow.get("net_flow"))
    if net is not None and net > 0:
        return True
    inflow = _num(flow.get("institutional_inflow"))
    outflow = _num(flow.get("institutional_outflow"))
    if inflow is not None and outflow is not None and inflow > outflow:
        return True
    buy = _num(flow.get("buy_volume"))
    sell = _num(flow.get("sell_volume"))
    return buy is not None and sell is not None and buy > sell


def _sell_side(flow: dict[str, Any]) -> bool:
    net = _num(flow.get("net_flow"))
    if net is not None and net < 0:
        return True
    inflow = _num(flow.get("institutional_inflow"))
    outflow = _num(flow.get("institutional_outflow"))
    if inflow is not None and outflow is not None and outflow > inflow:
        return True
    buy = _num(flow.get("buy_volume"))
    sell = _num(flow.get("sell_volume"))
    return buy is not None and sell is not None and sell > buy


def _shooting_star(candle: dict[str, float | bool]) -> bool:
    open_ = float(candle["open"])
    close = float(candle["close"])
    high = float(candle["high"])
    low = float(candle["low"])
    body = abs(close - open_)
    upper = high - max(open_, close)
    lower = min(open_, close) - low
    if body <= 0:
        return False
    return close < open_ and upper >= body * 2 and upper > lower


def _bearish_engulfing(previous: dict[str, float | bool], candle: dict[str, float | bool]) -> bool:
    if float(previous["close"]) <= float(previous["open"]):
        return False
    if float(candle["close"]) >= float(candle["open"]):
        return False
    return float(candle["open"]) >= float(previous["close"]) and float(candle["close"]) <= float(previous["open"])


def evaluate_reversal(
    history: Any,
    flow: dict[str, Any] | None = None,
    *,
    timeframe: str = "daily",
    live_price: float | None = None,
) -> dict[str, Any] | None:
    """One timeframe reading, or None when the candle set cannot support EMA 200."""

    bars = _bars(history)
    if len(bars) < EMA_PERIOD:
        return None
    closes = [float(bar["close"]) for bar in bars]
    ema200 = _ema(closes, EMA_PERIOD)
    middle = _sma(closes, BB_PERIOD)
    sigma = _stdev(closes, BB_PERIOD)
    rsi_values = _rsi_tail(closes)
    if ema200 is None or middle is None or sigma is None or len(rsi_values) < 2:
        return None
    lower = middle - BB_MULT * sigma
    upper = middle + BB_MULT * sigma
    candle = bars[-1]
    previous = bars[-2]
    close = float(candle["close"])
    rsi_now = rsi_values[-1]
    rsi_prev = rsi_values[-2]
    volumes = [float(bar["volume"]) for bar in bars]
    liquidity = confirmed_liquidity(volumes, candle, flow or {})
    touch_index = None
    for offset, bar in enumerate(reversed(bars[-TOUCH_LOOKBACK:])):
        if not bar.get("ranged"):
            continue
        band = _band_at(closes[: len(closes) - offset or None], lower if offset == 0 else None)
        level = lower if offset == 0 else band
        if level is None:
            continue
        if float(bar["low"]) <= level:
            touch_index = len(bars) - 1 - offset
            break
    touch = bars[touch_index] if touch_index is not None else None
    stop = None if touch is None else round(float(touch["low"]) * (1.0 - STOP_CUSHION), 4)
    price = _positive(live_price) or close
    stop_hit = stop is not None and price < stop

    above_ema = close > ema200
    lower_touch = touch is not None
    rsi_turn = rsi_prev <= RSI_OS and rsi_now > rsi_prev
    reclaim = (
        close > float(candle["open"])
        and lower < close < upper
        and rsi_prev <= RSI_OS
        and rsi_now > RSI_OS
        and bool(candle.get("ranged"))
    )
    entry_checks = [
        {"id": "ema", "label": ENTRY_ABOVE_EMA, "met": above_ema},
        {"id": "lower", "label": ENTRY_LOWER_BAND, "met": lower_touch},
        {"id": "rsi", "label": ENTRY_RSI_TURN, "met": rsi_turn},
        {"id": "reclaim", "label": ENTRY_RECLAIM, "met": reclaim},
    ]
    upper_touch = bool(candle.get("ranged")) and float(candle["high"]) >= upper
    rsi_hot = rsi_now >= RSI_OB
    reversal = bool(candle.get("ranged")) and close < float(candle["open"]) and (
        _shooting_star(candle) or _bearish_engulfing(previous, candle)
    )
    rsi_break = rsi_prev >= RSI_OB and rsi_now < RSI_OB
    exit_reversal = upper_touch and reversal and rsi_break and _sell_side(flow or {})
    exit_checks = [
        {"id": "upper", "label": EXIT_UPPER_BAND, "met": upper_touch},
        {"id": "hot", "label": EXIT_RSI_HOT, "met": rsi_hot},
        {"id": "reversal", "label": EXIT_REVERSAL, "met": exit_reversal},
    ]
    near_middle = abs(close - middle) / middle <= 0.0035 if middle else False
    partial = near_middle and above_ema and touch is not None and not stop_hit and RSI_OS < rsi_now < RSI_OB
    entry_ready = all(item["met"] for item in entry_checks) and liquidity == LIQ_CONFIRMED and not stop_hit
    exit_ready = all(item["met"] for item in exit_checks)
    met_entry = sum(1 for item in entry_checks if item["met"])
    met_exit = sum(1 for item in exit_checks if item["met"])
    if not entry_ready and not exit_ready and not partial and not stop_hit and met_entry < 1 and met_exit < 1:
        return None
    return {
        "timeframe": "4h" if timeframe == "4h" else "daily",
        "last_price": round(price, 4),
        "ema200": round(ema200, 4),
        "rsi": round(rsi_now, 2),
        "lower": round(lower, 4),
        "middle": round(middle, 4),
        "upper": round(upper, 4),
        "entry_ready": entry_ready,
        "exit_ready": exit_ready,
        "partial_ready": partial,
        "stop": stop,
        "breakeven": round(close, 4) if partial else None,
        "stop_hit": stop_hit,
        "liquidity": liquidity,
        "entry_checks": entry_checks,
        "exit_checks": exit_checks,
        "partial_label": PARTIAL_MID if partial else "",
    }


def _band_at(closes: list[float], fallback: float | None) -> float | None:
    middle = _sma(closes, BB_PERIOD)
    sigma = _stdev(closes, BB_PERIOD)
    if middle is None or sigma is None:
        return fallback
    return middle - BB_MULT * sigma


def _row_rank(row: dict[str, Any]) -> tuple[int, int, str]:
    ready = 0 if row.get("entry_ready") or row.get("exit_ready") else 1
    checks = list(row.get("entry_checks") or []) + list(row.get("exit_checks") or [])
    met = sum(1 for item in checks if isinstance(item, dict) and item.get("met"))
    return ready, -met, str(row.get("symbol") or "")


def _empty_diag() -> dict[str, int]:
    return {
        "evaluated": 0,
        "missingBars": 0,
        "failedSma200": 0,
        "failedBandOrRsi": 0,
        "failedFlow": 0,
        "missingSeries": 0,
        "shown": 0,
    }


def _yahoo_chart(symbol: str, *, interval: str, range_: str) -> dict[str, Any] | None:
    if os.environ.get("RIZG_DISABLE_PUBLIC_QUOTES") == "1":
        return None
    try:
        import httpx
    except Exception:
        return None
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}.SR"
    try:
        with httpx.Client(timeout=8.0, headers={"User-Agent": "Mozilla/5.0 RizgRadar", "Accept": "application/json"}) as http:
            response = http.get(url, params={"interval": interval, "range": range_})
            response.raise_for_status()
            body = response.json()
    except Exception:
        return None
    chart = body.get("chart") if isinstance(body, dict) else None
    result = chart.get("result") if isinstance(chart, dict) else None
    if not isinstance(result, list) or not result or not isinstance(result[0], dict):
        return None
    return result[0]


def _chart_bars(symbol: str, payload: dict[str, Any] | None, *, daily: bool) -> list[dict[str, Any]]:
    if not payload:
        return []
    stamps = payload.get("timestamp")
    indicators = payload.get("indicators") if isinstance(payload.get("indicators"), dict) else {}
    quote = (indicators.get("quote") or [None])[0] if isinstance(indicators, dict) else None
    if not isinstance(stamps, list) or not isinstance(quote, dict):
        return []
    rows: list[dict[str, Any]] = []
    for index, stamp in enumerate(stamps):
        close = _positive((quote.get("close") or [None])[index] if index < len(quote.get("close") or []) else None)
        if close is None:
            continue
        moment = _as_datetime(stamp)
        if moment is None:
            continue
        row = {
            "symbol": symbol,
            "close": close,
            "open": _positive((quote.get("open") or [None])[index] if index < len(quote.get("open") or []) else None) or close,
            "high": _positive((quote.get("high") or [None])[index] if index < len(quote.get("high") or []) else None) or close,
            "low": _positive((quote.get("low") or [None])[index] if index < len(quote.get("low") or []) else None) or close,
            "volume": _num((quote.get("volume") or [None])[index] if index < len(quote.get("volume") or []) else None) or 0.0,
            "timestamp": moment,
        }
        if daily:
            row["date"] = moment.astimezone(_RIYADH).date().isoformat() if moment.tzinfo else moment.date().isoformat()
        rows.append(row)
    return rows


def _cached_series(key: str, loader: Any) -> list[dict[str, Any]]:
    now = time.time()
    hit = _SERIES_CACHE.get(key)
    if hit and now - hit[0] < _SERIES_TTL:
        return [dict(row) for row in hit[1]]
    rows = loader()
    _SERIES_CACHE[key] = (now, rows)
    return [dict(row) for row in rows]


def _daily_year(symbol: str) -> list[dict[str, Any]]:
    return _cached_series(f"{symbol}:1d", lambda: _chart_bars(symbol, _yahoo_chart(symbol, interval="1d", range_="1y"), daily=True)[-260:])


def _hourly_half_year(symbol: str) -> list[dict[str, Any]]:
    return _cached_series(f"{symbol}:60m", lambda: _chart_bars(symbol, _yahoo_chart(symbol, interval="60m", range_="6mo"), daily=False))


def _enrich_snapshot(item: dict[str, Any]) -> dict[str, Any]:
    symbol = str(item.get("symbol") or "").strip().upper()
    history = item.get("history") if isinstance(item.get("history"), list) else []
    hourly = item.get("hourly") if isinstance(item.get("hourly"), list) else []
    next_item = dict(item)
    if len(_bars(history)) < EMA_PERIOD:
        longer = _daily_year(symbol)
        if len(longer) > len(history):
            next_item["history"] = longer
    if len(fold_4h(hourly)) < EMA_PERIOD:
        fetched = _hourly_half_year(symbol)
        if fetched:
            next_item["hourly"] = fetched
    return next_item


def scan_reversal_radar(
    feed: Any = None,
    *,
    snapshots: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    raw = snapshots if snapshots is not None else _snapshots(feed)
    if snapshots is None:
        pending = [item for item in raw or [] if isinstance(item, dict)]
        enriched: list[dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=6) as pool:
            futures = {pool.submit(_enrich_snapshot, item): item for item in pending}
            for future in as_completed(futures):
                original = futures[future]
                try:
                    enriched.append(future.result())
                except Exception:
                    enriched.append(original)
        raw = enriched
    data: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    diagnostics = {"daily": _empty_diag(), "4h": _empty_diag()}
    for item in raw or []:
        if not isinstance(item, dict):
            continue
        symbol = str(item.get("symbol") or "").strip().upper()
        name = str(item.get("name") or company_name_for(symbol) or symbol)
        sector = str(item.get("sector") or sector_for(symbol) or "")
        if _blocked(symbol, name, sector):
            continue
        flow = {
            "net_flow": item.get("net_flow"),
            "institutional_inflow": item.get("institutional_inflow"),
            "institutional_outflow": item.get("institutional_outflow"),
            "buy_volume": item.get("buy_volume"),
            "sell_volume": item.get("sell_volume"),
        }
        hourly_raw = item.get("hourly")
        hourly = fold_4h(hourly_raw)
        frames: list[tuple[str, Any]] = [("daily", item.get("history"))]
        if hourly:
            frames.append(("4h", hourly))
        else:
            diagnostics["4h"]["missingSeries"] += 1
            diagnostics["4h"]["missingBars"] += 1
        for timeframe, history in frames:
            bars = _bars(history)
            diag = diagnostics[timeframe]
            if len(bars) < EMA_PERIOD:
                diag["missingBars"] += 1
                diag["failedSma200"] += 1
                continue
            closes = [float(bar["close"]) for bar in bars]
            if _ema(closes, EMA_PERIOD) is None or _sma(closes, BB_PERIOD) is None or _stdev(closes, BB_PERIOD) is None or len(_rsi_tail(closes)) < 2:
                diag["failedSma200"] += 1
                diag["failedBandOrRsi"] += 1
                continue
            diag["evaluated"] += 1
            reading = evaluate_reversal(history, flow, timeframe=timeframe, live_price=_positive(item.get("last_price")))
            if reading is None:
                diag["failedBandOrRsi"] += 1
                continue
            if reading.get("liquidity") != LIQ_CONFIRMED:
                diag["failedFlow"] += 1
            key = (symbol, reading["timeframe"])
            if key in seen:
                continue
            seen.add(key)
            data.append({"symbol": symbol, "name": name, "sector": sector, **reading})
    data.sort(key=_row_rank)
    kept: list[dict[str, Any]] = []
    for timeframe in ("daily", "4h"):
        frame_rows = [row for row in data if row.get("timeframe") == timeframe][:_FRAME_CAP]
        diagnostics[timeframe]["shown"] = len(frame_rows)
        kept.extend(frame_rows)
    kept.sort(key=_row_rank)
    return {
        "success": True,
        "hint": (
            "رادار الانعكاس للإطار اليومي و4 ساعات: بولنجر و RSI و متوسط 200، "
            "ولا يكتمل الدخول إلا مع سيولة شرائية مؤكدة غير وهمية. وقف الخسارة تحت أدنى ذيل لشمعة ملامسة الحد السفلي."
        ),
        "scanned_at": now_riyadh().isoformat(timespec="seconds"),
        "count": len(kept),
        "diagnostics": diagnostics,
        "data": kept,
    }


def _snapshots(feed: Any) -> list[dict[str, Any]]:
    if feed is None:
        return []
    universe = getattr(feed, "_universe_symbols", None)
    quotes = getattr(feed, "_quotes", None)
    if not callable(universe) or quotes is None or not callable(getattr(quotes, "close_history", None)):
        return []
    rows: list[dict[str, Any]] = []
    get_fn = getattr(quotes, "get", None)
    for symbol in universe() or []:
        ticker = str(symbol or "").strip().upper()
        stored = get_fn(ticker) if callable(get_fn) else {}
        stored = stored if isinstance(stored, dict) else {}
        live = _tape(feed, ticker)
        rows.append(
            {
                "symbol": ticker,
                "name": company_name_for(ticker) or stored.get("name") or ticker,
                "sector": sector_for(ticker),
                "last_price": live.get("last_price") or stored.get("last_price"),
                "history": quotes.close_history(ticker),
                "hourly": stored.get("hourly") if isinstance(stored.get("hourly"), list) else None,
                "net_flow": live.get("net_flow", stored.get("net_flow")),
                "buy_volume": live.get("buy_volume", stored.get("buy_volume")),
                "sell_volume": live.get("sell_volume", stored.get("sell_volume")),
                "institutional_inflow": live.get("institutional_inflow", stored.get("institutional_inflow")),
                "institutional_outflow": live.get("institutional_outflow", stored.get("institutional_outflow")),
            }
        )
    return rows


def _tape(feed: Any, symbol: str) -> dict[str, Any]:
    tapes = getattr(feed, "_tapes", None)
    tape = tapes.get(symbol) if isinstance(tapes, dict) else None
    snap = getattr(tape, "snapshot", None)
    if not callable(snap):
        return {}
    try:
        payload = snap()
    except Exception:
        return {}
    return payload if isinstance(payload, dict) else {}
