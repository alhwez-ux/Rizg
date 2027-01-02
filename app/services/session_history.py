"""Import prior TASI main-market daily closes for end-of-day scans."""

from __future__ import annotations

import gc
import json
import logging
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import httpx

from app.models.screener import is_tasi_main_symbol
from app.services.tasi_clock import TASI_TZ, latest_completed_session, now_riyadh

logger = logging.getLogger(__name__)

YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}.SR"
YAHOO_SPARK = "https://query1.finance.yahoo.com/v7/finance/spark"
_LIVE_CHUNK = 50
_FETCH_WORKERS = 2
_FETCH_LOCK = threading.Lock()
_RIYADH = TASI_TZ
_RANGE = "3mo"
_CHART_WORKERS = _FETCH_WORKERS
_VOLUME_FLOOR = 10_000.0
_OFFICIAL_SESSION = Path(__file__).resolve().parents[1] / "data" / "official_session.json"
_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
_FETCH_BUDGET_SECONDS = 10.0
_LISTINGS_PATH = Path(__file__).resolve().parents[1] / "data" / "tasi_main_symbols.json"


def listed_main_market_symbols() -> list[str]:
    try:
        raw = json.loads(_LISTINGS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, ValueError):
        return []
    if not isinstance(raw, list):
        return []
    return main_market_symbols(str(item) for item in raw)


def main_market_symbols(symbols: Iterable[str]) -> list[str]:
    ordered: list[str] = []
    seen: set[str] = set()
    for raw in symbols:
        ticker = str(raw or "").strip().upper().split(".", 1)[0]
        if not is_tasi_main_symbol(ticker) or ticker in seen:
            continue
        seen.add(ticker)
        ordered.append(ticker)
    return ordered


def parse_spark_bars(
    payload: dict[str, Any],
    *,
    today: date | None = None,
    sessions: int = 10,
) -> list[dict[str, Any]]:
    """Turn a Yahoo spark payload into dated close/volume bars before today."""

    cutoff = today or now_riyadh().date()
    want = max(1, min(int(sessions), 40))
    rows: list[dict[str, Any]] = []
    for item in _spark_results(payload):
        ticker = str(item.get("symbol") or "").strip().upper().replace(".SR", "")
        if not is_tasi_main_symbol(ticker):
            continue
        chart = _first_response(item)
        stamps = chart.get("timestamp") if isinstance(chart, dict) else None
        quote = _quote_block(chart)
        closes = quote.get("close") if isinstance(quote, dict) else None
        volumes = quote.get("volume") if isinstance(quote, dict) else None
        if not isinstance(stamps, list) or not isinstance(closes, list):
            continue
        series: list[dict[str, Any]] = []
        for index, stamp in enumerate(stamps):
            day = _riyadh_day(stamp)
            if day is None or day >= cutoff:
                continue
            close = _positive(closes[index] if index < len(closes) else None)
            if close is None:
                continue
            volume = _number(volumes[index] if isinstance(volumes, list) and index < len(volumes) else 0) or 0.0
            series.append(_ohlc_row(ticker, day, close, volume, quote, index))
        series.sort(key=lambda row: str(row.get("date") or ""))
        rows.extend(series[-want:])
    return rows


def parse_spark_market(
    payload: dict[str, Any],
    *,
    today: date | None = None,
    sessions: int = 10,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Prior closes before today plus the latest last-price quote (today if present)."""

    cutoff = today or now_riyadh().date()
    want = max(1, min(int(sessions), 40))
    bars: list[dict[str, Any]] = []
    quotes: list[dict[str, Any]] = []
    for item in _spark_results(payload):
        ticker = str(item.get("symbol") or "").strip().upper().replace(".SR", "")
        if not is_tasi_main_symbol(ticker):
            continue
        chart = _first_response(item)
        stamps = chart.get("timestamp") if isinstance(chart, dict) else None
        quote = _quote_block(chart)
        closes = quote.get("close") if isinstance(quote, dict) else None
        volumes = quote.get("volume") if isinstance(quote, dict) else None
        if not isinstance(stamps, list) or not isinstance(closes, list):
            continue
        meta = chart.get("meta") if isinstance(chart.get("meta"), dict) else {}
        market_price = _positive(meta.get("regularMarketPrice"))
        last_index = len(stamps) - 1
        series: list[dict[str, Any]] = []
        for index, stamp in enumerate(stamps):
            day = _riyadh_day(stamp)
            close = _positive(closes[index] if index < len(closes) else None)
            if close is None and index == last_index and market_price is not None:
                close = market_price
            if day is None or close is None:
                continue
            volume = _number(volumes[index] if isinstance(volumes, list) and index < len(volumes) else 0) or 0.0
            series.append(_ohlc_row(ticker, day, close, volume, quote, index))
        series.sort(key=lambda row: str(row.get("date") or ""))
        if not series:
            continue
        prior = [row for row in series if str(row["date"]) < cutoff.isoformat()][-want:]
        bars.extend(prior)
        last = series[-1]
        earlier = [row for row in series if str(row["date"]) < str(last["date"])]
        prev = earlier[-1]["close"] if earlier else None
        change = None
        if prev and prev > 0:
            change = round(((last["close"] - prev) / prev) * 100, 4)
        quotes.append(
            {
                "symbol": ticker,
                "last_price": last["close"],
                "volume": last.get("volume") or 0.0,
                "prev_close": prev,
                "change_percent": change,
                "session_date": date.fromisoformat(last["date"]),
                **_session_ohlc(last, meta),
            }
        )
    return bars, quotes


def parse_live_prints(payload: dict[str, Any], *, today: date | None = None) -> list[dict[str, Any]]:
    """Today's last price from Yahoo meta. A print from another session is left out."""

    cutoff = today or now_riyadh().date()
    rows: list[dict[str, Any]] = []
    for item in _spark_results(payload):
        ticker = str(item.get("symbol") or "").strip().upper().replace(".SR", "")
        if not is_tasi_main_symbol(ticker):
            continue
        chart = _first_response(item)
        if not isinstance(chart, dict):
            continue
        meta = chart.get("meta") if isinstance(chart.get("meta"), dict) else {}
        price = _positive(meta.get("regularMarketPrice"))
        moment = _epoch(meta.get("regularMarketTime"))
        day = _riyadh_day(meta.get("regularMarketTime"))
        if day != cutoff:
            price, moment = None, None
        price, moment = _newer_same_day_close(chart, cutoff, price, moment)
        if price is None or moment is None or _riyadh_day(moment) != cutoff:
            continue
        prev = _positive(meta.get("previousClose") or meta.get("chartPreviousClose"))
        if prev and prev > 0:
            change = round(((price - prev) / prev) * 100, 4)
        else:
            change = _number(meta.get("regularMarketChangePercent"))
        volume = _positive(meta.get("regularMarketVolume"))
        rows.append(
            {
                "symbol": ticker,
                "last_price": price,
                "volume": volume or 0.0,
                "prev_close": prev,
                "change_percent": change,
                "session_date": cutoff,
                "market_time": datetime.fromtimestamp(moment, tz=timezone.utc).isoformat(),
                **_session_ohlc({}, meta),
            }
        )
    return rows


def fetch_live_session_prints(
    symbols: Iterable[str] | None = None,
    *,
    today: date | None = None,
    client: httpx.Client | None = None,
) -> list[dict[str, Any]]:
    """Pull today's last price for the main market. Missing chunks keep the previous book."""

    tickers = main_market_symbols(symbols or listed_main_market_symbols())
    if not tickers:
        return []
    cutoff = today or now_riyadh().date()
    chunks = _symbol_batches(tickers, _LIVE_CHUNK)

    def take(chunk: list[str], http: httpx.Client) -> list[dict[str, Any]]:
        if len(chunk) > _LIVE_CHUNK:
            rows: list[dict[str, Any]] = []
            for part in _symbol_batches(chunk, _LIVE_CHUNK):
                rows.extend(take(part, http))
            return rows
        try:
            response = http.get(
                YAHOO_SPARK,
                params={
                    "symbols": ",".join(f"{symbol}.SR" for symbol in chunk),
                    "range": "1d",
                    "interval": "1d",
                },
            )
            response.raise_for_status()
            body = response.json()
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code if exc.response is not None else 0
            if status == 400 and len(chunk) > 1:
                mid = len(chunk) // 2
                logger.warning("yahoo rejected a %s-symbol quote url; splitting the batch", len(chunk))
                return take(chunk[:mid], http) + take(chunk[mid:], http)
            logger.warning("live session quote chunk failed: status=%s symbols=%s", status, len(chunk))
            return []
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("live session quote chunk failed: %s symbols=%s", type(exc).__name__, len(chunk))
            return []
        if not isinstance(body, dict):
            return []
        return parse_live_prints(body, today=cutoff)

    if client is not None:
        quotes: list[dict[str, Any]] = []
        for chunk in chunks:
            quotes.extend(take(chunk, client))
        return quotes

    with _FETCH_LOCK:
        quotes = []
        workers = min(_FETCH_WORKERS, max(1, len(chunks)))
        try:
            with ThreadPoolExecutor(max_workers=workers) as pool:
                futures = [pool.submit(_download_live_chunk, chunk, cutoff) for chunk in chunks]
                for future in as_completed(futures):
                    try:
                        quotes.extend(future.result() or [])
                    except Exception:
                        logger.warning("live session quote batch failed", exc_info=True)
            covered = {str(row.get("symbol") or "") for row in quotes}
            missing = [symbol for symbol in tickers if symbol not in covered]
            if len(quotes) < max(1, len(tickers) // 5):
                logger.warning(
                    "live spark returned %s/%s symbols; reading chart meta for a slice",
                    len(quotes),
                    len(tickers),
                )
                quotes.extend(_fetch_chart_metas(_next_meta_window(missing, 24), today=cutoff))
        finally:
            gc.collect()
        return quotes


_meta_cursor = 0


def _next_meta_window(symbols: list[str], size: int) -> list[str]:
    global _meta_cursor
    count = len(symbols)
    if count == 0:
        return []
    width = max(1, min(int(size), count))
    start = _meta_cursor % count
    window = [symbols[(start + offset) % count] for offset in range(width)]
    _meta_cursor = (start + width) % count
    return window


def _fetch_chart_metas(symbols: list[str], *, today: date) -> list[dict[str, Any]]:
    """One-symbol chart meta, used when the batched spark request comes back empty."""

    if not symbols:
        return []
    quotes: list[dict[str, Any]] = []
    workers = min(_FETCH_WORKERS, len(symbols))

    def one(symbol: str) -> list[dict[str, Any]]:
        try:
            with _http_client(5.0) as http:
                response = http.get(
                    YAHOO_CHART.format(symbol=symbol),
                    params={"range": "1d", "interval": "1d"},
                )
                response.raise_for_status()
                body = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("live chart meta failed for %s: %s", symbol, exc)
            return []
        chart = body.get("chart") if isinstance(body, dict) else None
        result = chart.get("result") if isinstance(chart, dict) else None
        if not isinstance(result, list) or not result or not isinstance(result[0], dict):
            return []
        item = dict(result[0])
        meta = item.get("meta") if isinstance(item.get("meta"), dict) else {}
        item["symbol"] = str(meta.get("symbol") or f"{symbol}.SR")
        return parse_live_prints({"spark": {"result": [item]}}, today=today)

    with ThreadPoolExecutor(max_workers=workers) as pool:
        for future in as_completed(pool.submit(one, symbol) for symbol in symbols):
            try:
                quotes.extend(future.result() or [])
            except Exception:
                logger.warning("live chart meta batch failed", exc_info=True)
    return quotes


def _symbol_batches(symbols: list[str], size: int) -> list[list[str]]:
    """Keep each Yahoo symbol list short enough that the request URL is accepted."""

    step = max(1, min(int(size), _LIVE_CHUNK))
    return [symbols[index : index + step] for index in range(0, len(symbols), step)]


def _download_live_chunk(chunk: list[str], today: date) -> list[dict[str, Any]]:
    try:
        with _http_client(6.0) as http:
            return fetch_live_session_prints(chunk, today=today, client=http)
    except httpx.HTTPError as exc:
        logger.warning("live session quote chunk failed: %s", exc)
        return []


def _http_client(timeout: float) -> httpx.Client:
    """Short-lived client. Keepalive is off so a finished fetch does not retain sockets."""

    return httpx.Client(
        timeout=httpx.Timeout(timeout, connect=min(3.0, timeout)),
        headers={"User-Agent": _UA, "Accept": "application/json"},
        limits=httpx.Limits(max_connections=_FETCH_WORKERS, max_keepalive_connections=0),
    )


def load_official_session(path: Path | None = None) -> dict[str, dict[str, Any]]:
    """Last measured daily close and session volume, keyed by symbol."""

    tape_path = path or _OFFICIAL_SESSION
    try:
        payload = json.loads(tape_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    quotes = payload.get("quotes") if isinstance(payload, dict) else None
    if not isinstance(quotes, dict):
        return {}
    book: dict[str, dict[str, Any]] = {}
    for raw_symbol, item in quotes.items():
        ticker = str(raw_symbol or "").strip().upper()
        if not is_tasi_main_symbol(ticker) or not isinstance(item, dict):
            continue
        price = _positive(item.get("last_price"))
        if price is None:
            continue
        book[ticker] = {
            "last_price": price,
            "volume": _positive(item.get("volume")),
            "session_date": str(item.get("session_date") or "")[:10],
        }
    return book


def save_official_session(quotes: list[dict[str, Any]], path: Path | None = None) -> int:
    """Persist measured daily closes. A missing volume is left out rather than stored as a print size."""

    book: dict[str, dict[str, Any]] = {}
    as_of = ""
    for item in quotes:
        ticker = str(item.get("symbol") or "").strip().upper()
        price = _positive(item.get("last_price"))
        if not is_tasi_main_symbol(ticker) or price is None:
            continue
        volume = _positive(item.get("volume"))
        day = str(item.get("session_date") or "")[:10]
        book[ticker] = {
            "last_price": round(price, 2),
            "volume": None if volume is None else float(int(volume)),
            "session_date": day,
        }
        if day > as_of:
            as_of = day
    if not book:
        return 0
    tape_path = path or _OFFICIAL_SESSION
    tape_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"as_of": as_of, "source": "daily-close", "quotes": book}
    tape_path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return len(book)


def overlay_session_closes(
    rows: list[dict[str, Any]],
    *,
    phase: str,
    official: dict[str, dict[str, Any]] | None = None,
    keep_price: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Replace a print-sized volume with the measured session close. Never invent a price.

    Symbols in `keep_price` already carry a TickerChart price; only an implausible volume is filled.
    """

    book = official if official is not None else load_official_session()
    closed = phase not in {"preopen", "open", "auction"}
    for row in rows:
        if not isinstance(row, dict):
            continue
        ticker = str(row.get("symbol") or "").strip().upper()
        known = book.get(ticker)
        volume = _number(row.get("volume"))
        implausible = volume is None or volume < _VOLUME_FLOOR
        if keep_price and ticker in keep_price:
            if implausible and known is not None and known.get("volume"):
                row["volume"] = known["volume"]
            continue
        if closed and known is not None:
            official_price = known["last_price"]
            known_day = str(known.get("session_date") or "")[:10]
            row_price = _positive(row.get("last_price"))
            stale = bool(known_day) and known_day < latest_completed_session().isoformat()
            same_price = row_price is not None and abs(row_price - official_price) <= 0.02
            if not stale or row_price is None or same_price:
                row["last_price"] = official_price
            if known.get("volume") and (not stale or same_price or implausible):
                row["volume"] = known["volume"]
            elif implausible:
                row["volume"] = None
            continue
        if known is not None and implausible and known.get("volume"):
            row["volume"] = known["volume"]
        elif implausible:
            row["volume"] = None
    return rows


def parse_chart_ohlc(payload: dict[str, Any], *, limit: int = 120) -> list[dict[str, Any]]:
    """Dated OHLC bars from one chart payload. Bars without a high or low are omitted."""

    rows: list[dict[str, Any]] = []
    for item in _spark_results(payload):
        ticker = str(item.get("symbol") or "").strip().upper().replace(".SR", "")
        if not is_tasi_main_symbol(ticker):
            continue
        chart = _first_response(item)
        stamps = chart.get("timestamp") if isinstance(chart, dict) else None
        quote = _quote_block(chart)
        closes = quote.get("close") if isinstance(quote, dict) else None
        volumes = quote.get("volume") if isinstance(quote, dict) else None
        if not isinstance(stamps, list) or not isinstance(closes, list):
            continue
        series: list[dict[str, Any]] = []
        for index, stamp in enumerate(stamps):
            day = _riyadh_day(stamp)
            close = _positive(closes[index] if index < len(closes) else None)
            if day is None or close is None:
                continue
            volume = _number(volumes[index] if isinstance(volumes, list) and index < len(volumes) else 0) or 0.0
            row = _ohlc_row(ticker, day, close, volume, quote, index)
            if row.get("open") is None or row.get("high") is None or row.get("low") is None:
                continue
            series.append(row)
        series.sort(key=lambda row: str(row.get("date") or ""))
        rows.extend(series[-max(1, limit) :])
    return rows


def _session_ohlc(bar: dict[str, Any], meta: dict[str, Any]) -> dict[str, float]:
    """Official session open/high/low. Meta is the live day range; the bar fills gaps."""

    fields = {
        "open": _positive(meta.get("regularMarketOpen")) or _positive(bar.get("open")),
        "high": _positive(meta.get("regularMarketDayHigh")) or _positive(bar.get("high")),
        "low": _positive(meta.get("regularMarketDayLow")) or _positive(bar.get("low")),
    }
    return {key: value for key, value in fields.items() if value is not None}


def _ohlc_row(
    ticker: str,
    day: date,
    close: float,
    volume: float,
    quote: dict[str, Any] | None,
    index: int,
) -> dict[str, Any]:
    row: dict[str, Any] = {"symbol": ticker, "date": day.isoformat(), "close": close, "volume": volume}
    if isinstance(quote, dict):
        for key in ("open", "high", "low"):
            values = quote.get(key)
            value = _positive(values[index] if isinstance(values, list) and index < len(values) else None)
            if value is not None:
                row[key] = value
    return row


def _download_chart(symbol: str, timeout: float) -> dict[str, Any] | None:
    try:
        with _http_client(timeout) as http:
            return _chart_with_client(http, symbol)
    except httpx.HTTPError as exc:
        logger.warning("daily close fetch failed for %s: %s", symbol, exc)
        return None


def _chart_with_client(http: httpx.Client, symbol: str) -> dict[str, Any] | None:
    from app.core.local_only import external_permit

    try:
        with external_permit("query1.finance.yahoo.com"):
            response = http.get(YAHOO_CHART.format(symbol=symbol), params={"range": _RANGE, "interval": "1d"})
            response.raise_for_status()
            body = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("daily close fetch failed for %s: %s", symbol, exc)
        return None
    chart = body.get("chart") if isinstance(body, dict) else None
    result = chart.get("result") if isinstance(chart, dict) else None
    if not isinstance(result, list) or not result or not isinstance(result[0], dict):
        return None
    item = dict(result[0])
    meta = item.get("meta") if isinstance(item.get("meta"), dict) else {}
    item["symbol"] = str(meta.get("symbol") or f"{symbol}.SR")
    return item


def fetch_main_market_closes(
    symbols: Iterable[str] | None = None,
    *,
    sessions: int = 10,
    today: date | None = None,
    client: httpx.Client | None = None,
    budget_seconds: float = _FETCH_BUDGET_SECONDS,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Download prior sessions and the latest close, stopping within the time budget."""

    tickers = main_market_symbols(symbols or listed_main_market_symbols())
    if not tickers:
        return [], []
    cutoff = today or now_riyadh().date()
    budget = max(0.2, float(budget_seconds))
    per_call = min(8.0, max(2.0, budget))
    bars: list[dict[str, Any]] = []
    quotes: list[dict[str, Any]] = []

    def take(item: dict[str, Any] | None) -> None:
        if item is None:
            return
        chunk_bars, chunk_quotes = parse_spark_market(
            {"spark": {"result": [item]}},
            today=cutoff,
            sessions=sessions,
        )
        bars.extend(chunk_bars)
        quotes.extend(chunk_quotes)

    if client is not None:
        for symbol in tickers:
            take(_chart_with_client(client, symbol))
        return bars, quotes

    # A one-card refresh must not sit behind the market-wide fetch or the price never reaches the screen.
    acquired = _FETCH_LOCK.acquire(timeout=0.2 if len(tickers) <= 4 else 20)
    if not acquired:
        return [], []
    try:
        workers = min(_CHART_WORKERS, len(tickers))
        try:
            with ThreadPoolExecutor(max_workers=workers) as pool:
                futures = [pool.submit(_download_chart, symbol, per_call) for symbol in tickers]
                for future in as_completed(futures):
                    take(future.result())
        finally:
            gc.collect()
    finally:
        _FETCH_LOCK.release()
    if len(quotes) < len(tickers):
        logger.warning(
            "daily close fetch returned %s/%s symbols within the worker pool",
            len(quotes),
            len(tickers),
        )
    return bars, quotes


def fetch_prior_session_bars(
    symbols: Iterable[str],
    *,
    sessions: int = 10,
    today: date | None = None,
    client: httpx.Client | None = None,
) -> list[dict[str, Any]]:
    """Download the last `sessions` main-market daily closes before today."""

    bars, _quotes = fetch_main_market_closes(symbols, sessions=sessions, today=today, client=client)
    return bars


def _complete_ohlc(bar: dict[str, Any]) -> bool:
    for key in ("open", "high", "low", "close"):
        value = _positive(bar.get(key))
        if value is None:
            return False
    return True


def fetch_completed_session_bars(
    symbols: Iterable[str] | None = None,
    *,
    completed: date | None = None,
    sessions: int = 12,
    client: httpx.Client | None = None,
    budget_seconds: float = 90.0,
) -> list[dict[str, Any]]:
    """Daily OHLCV through the approved close session, including that session's bar.

    Yahoo spark prints omit high/low, so this path reads the chart endpoint and
    keeps only complete candles. TickerChart bars remain the record on overlap.
    """

    tickers = main_market_symbols(symbols or listed_main_market_symbols())
    if not tickers:
        return []
    day = completed or latest_completed_session()
    stamp = day.isoformat()
    want = max(1, min(int(sessions), 40))
    timeout = min(8.0, max(2.0, float(budget_seconds)))
    kept: list[dict[str, Any]] = []

    def take(item: dict[str, Any] | None) -> None:
        if item is None:
            return
        for bar in parse_chart_ohlc({"spark": {"result": [item]}}, limit=want):
            bar_day = str(bar.get("date") or "")[:10]
            if len(bar_day) == 10 and bar_day <= stamp and _complete_ohlc(bar):
                kept.append({**bar, "source": "yahoo"})

    if client is not None:
        for symbol in tickers:
            take(_chart_with_client(client, symbol))
        return kept

    workers = min(4, len(tickers))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(_download_chart, symbol, timeout) for symbol in tickers]
        for future in as_completed(futures):
            try:
                take(future.result())
            except Exception:
                logger.warning("completed-session chart batch failed", exc_info=True)
    if not kept:
        logger.warning("completed-session chart fetch returned no complete bars for %s symbols", len(tickers))
    return kept


def _spark_results(payload: Any) -> list[dict[str, Any]]:
    if not isinstance(payload, dict):
        return []
    spark = payload.get("spark") if isinstance(payload.get("spark"), dict) else payload
    rows = spark.get("result") if isinstance(spark, dict) else None
    if not isinstance(rows, list):
        return []
    return [item for item in rows if isinstance(item, dict)]


def _first_response(item: dict[str, Any]) -> dict[str, Any]:
    responses = item.get("response")
    if isinstance(responses, list) and responses and isinstance(responses[0], dict):
        return responses[0]
    return item if "timestamp" in item else {}


def _quote_block(chart: dict[str, Any]) -> dict[str, Any]:
    indicators = chart.get("indicators") if isinstance(chart.get("indicators"), dict) else {}
    quotes = indicators.get("quote") if isinstance(indicators, dict) else None
    if isinstance(quotes, list) and quotes and isinstance(quotes[0], dict):
        return quotes[0]
    return {}


def _epoch(stamp: Any) -> float | None:
    try:
        value = float(stamp)
    except (TypeError, ValueError):
        return None
    if value <= 0:
        return None
    return value


def _newer_same_day_close(
    chart: dict[str, Any],
    cutoff: date,
    price: float | None,
    moment: float | None,
) -> tuple[float | None, float | None]:
    """Use a chart close only when its exchange time is later than the meta print."""

    timestamps = chart.get("timestamp") if isinstance(chart.get("timestamp"), list) else []
    closes = _quote_block(chart).get("close")
    if not isinstance(closes, list):
        return price, moment
    best_price, best_moment = price, moment
    for index, stamp in enumerate(timestamps):
        if index >= len(closes):
            break
        close = _positive(closes[index])
        epoch = _epoch(stamp)
        if close is None or epoch is None or _riyadh_day(stamp) != cutoff:
            continue
        if best_moment is None or epoch > best_moment:
            best_price = close
            best_moment = epoch
    return best_price, best_moment


def _riyadh_day(stamp: Any) -> date | None:
    try:
        value = int(stamp)
    except (TypeError, ValueError):
        return None
    if value <= 0:
        return None
    return datetime.fromtimestamp(value, tz=_RIYADH).date()


def _positive(value: Any) -> float | None:
    number = _number(value)
    return number if number is not None and number > 0 else None


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or abs(number) == float("inf"):
        return None
    return number

