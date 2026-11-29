"""Opening-auction breakout check for the saved expected-ratio list.

A name is confirmed only when price holds above the trigger and session VWAP
on two separated reads, opening relative volume is at least 1.8x, and net
flow is positive. A cross without that liquidity is a weak breakout.
"""

from __future__ import annotations

import json
import threading
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Mapping

from app.services.expected_ratio_store import load_expected_snapshot, save_expected_snapshot
from app.services.expected_ratios import DISCLAIMER, scan_expected_ratios
from app.services.shariah import is_prohibited, is_pure, shariah_label
from app.services.tasi_clock import latest_completed_session, now_riyadh, phase_label, session_phase

CONFIRMED = "اختراق مؤكد"
WEAK = "اختراق بضعف سيولة"
NEAR = "قريب من الاختراق"
FAILED = "تراجع دون المستوى"
WAITING = "بانتظار التسعير"

RVOL_MIN = 1.8
RVOL_STRONG = 2.5
NEAR_GAP = 0.006
OPENING_SHARE = 0.10
MIN_SAMPLE_GAP = timedelta(seconds=8)
_SAMPLE_PATH = Path("data/opening_breakout_samples.json")
_MAX_SAMPLES = 6

HINT_ACTIVE = (
    "أول 30 دقيقة (09:30–10:00). الاختراق المؤكد يثبت فوق سعر الاختراق ومتوسط الجلسة "
    "مع حجم افتتاح 1.8× على الأقل وتدفق داخل موجب. ما دون ذلك يُعرض كاختراق بضعف سيولة."
)
HINT_IDLE = "التنبيه يعمل في أول 30 دقيقة من الجلسة، من 09:30 إلى 10:00 بتوقيت الرياض."


def classify_opening(trigger: float, samples: list[Mapping[str, Any]]) -> dict[str, Any]:
    """Classify the latest opening print. Confirmation needs two qualified reads."""

    last = samples[-1] if samples else None
    price = _positive(last.get("price") if last else None)
    if trigger <= 0 or price is None:
        return _reading(WAITING, "بانتظار تسعير الافتتاح", None, None)
    rvol = _opening_rvol(last or {})
    net = _net_flow(last or {})
    above = price > trigger
    if above and not _liquidity_ok(rvol, net):
        return _reading(WEAK, _weak_detail(rvol, net), rvol, net)
    if above and _sustained(samples, trigger):
        return _reading(CONFIRMED, _confirmed_detail(rvol), rvol, net)
    if above or price >= trigger * (1 - NEAR_GAP):
        return _reading(NEAR, _near_detail(above, samples), rvol, net)
    return _reading(FAILED, "تراجع دون سعر الاختراق", rvol, net)


class OpeningSampleBook:
    """Keeps opening prints far enough apart that one tick cannot confirm itself."""

    def __init__(self, path: Path | None = None) -> None:
        self._path = path or _SAMPLE_PATH
        self._guard = threading.RLock()
        self._days: dict[str, dict[str, list[dict[str, Any]]]] = {}
        self._load()

    def samples(self, day: str, symbol: str) -> list[dict[str, Any]]:
        with self._guard:
            return [dict(item) for item in self._days.get(day, {}).get(symbol, [])]

    def note(self, day: str, symbol: str, observation: Mapping[str, Any], moment: datetime) -> list[dict[str, Any]]:
        price = _positive(observation.get("price"))
        if price is None:
            return self.samples(day, symbol)
        stamped = {
            "at": moment.isoformat(),
            "price": price,
            "vwap": _positive(observation.get("vwap") or observation.get("session_vwap")),
            "opening_rvol": _opening_rvol(observation),
            "net_flow": _net_flow(observation),
        }
        with self._guard:
            book = self._days.setdefault(day, {})
            series = book.setdefault(symbol, [])
            if series:
                previous = _moment(series[-1].get("at"))
                if previous is not None and moment - previous < MIN_SAMPLE_GAP:
                    return [dict(item) for item in series]
            series.append(stamped)
            del series[:-_MAX_SAMPLES]
            self._save()
            return [dict(item) for item in series]

    def _load(self) -> None:
        try:
            payload = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return
        days = payload.get("days") if isinstance(payload, dict) else None
        if not isinstance(days, dict):
            return
        for day, symbols in days.items():
            if isinstance(symbols, dict):
                self._days[str(day)] = {
                    str(symbol): [dict(item) for item in rows if isinstance(item, dict)]
                    for symbol, rows in symbols.items()
                    if isinstance(rows, list)
                }

    def _save(self) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._path.write_text(
            json.dumps({"days": self._days}, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )


def scan_opening_breakout(
    feed: Any = None,
    *,
    snapshot: Mapping[str, Any] | None = None,
    quotes: Mapping[str, Mapping[str, Any]] | None = None,
    book: OpeningSampleBook | None = None,
    snapshot_path: Path | None = None,
    pure_only: bool = False,
    moment: datetime | None = None,
) -> dict[str, Any]:
    current = now_riyadh(moment)
    phase = session_phase(current)
    active = phase == "preopen"
    cutoff = latest_completed_session(current).isoformat()
    stored = snapshot if snapshot is not None else load_expected_snapshot(snapshot_path)
    rows = _rows_for_cutoff(stored, cutoff)
    if rows is None:
        computed = scan_expected_ratios(feed, pure_only=False, moment=current)
        if str(computed.get("session_date") or "")[:10] == cutoff:
            rows = list(computed.get("data") or [])
            if rows:
                save_expected_snapshot(computed, snapshot_path)
        else:
            rows = []
    samples = book or OpeningSampleBook()
    opening_day = current.date().isoformat()
    classified: list[dict[str, Any]] = []
    for item in rows:
        if not isinstance(item, Mapping):
            continue
        symbol = str(item.get("symbol") or "").strip().upper()
        if not symbol or is_prohibited(symbol) or (pure_only and not is_pure(symbol)):
            continue
        trigger = _positive(item.get("trigger_price") or item.get("trigger"))
        if trigger is None:
            continue
        observed = _quote_for(feed, quotes, symbol, opening_day) if active else None
        history = (
            samples.note(opening_day, symbol, observed, current)
            if active and observed is not None
            else samples.samples(opening_day, symbol)
        )
        reading = classify_opening(trigger, history if active or history else [])
        if not active and not history:
            reading = _reading(WAITING, "بانتظار نافذة 09:30–10:00", None, None)
        last_price = _positive(history[-1].get("price")) if history else None
        classified.append(
            {
                "symbol": symbol,
                "name": str(item.get("name") or symbol),
                "trigger_price": f"{trigger:.2f}",
                "last_price": None if last_price is None else round(last_price, 2),
                "status": reading["status"],
                "detail": reading["detail"],
                "opening_rvol": reading["opening_rvol"],
                "volume_label": reading["volume_label"],
                "liquidity_label": reading["liquidity_label"],
                "net_flow": reading["net_flow"],
                "confidence": int(item.get("confidence") or 0),
                "shariah_status": item.get("shariah_status"),
                "shariah_label": str(item.get("shariah_label") or shariah_label(symbol)),
            }
        )
    classified.sort(key=lambda row: (_status_rank(row["status"]), -int(row["confidence"]), row["symbol"]))
    confirmed = sum(1 for row in classified if row["status"] == CONFIRMED)
    return {
        "success": True,
        "active": active,
        "session_phase": phase,
        "session_label": phase_label(phase),
        "session_date": cutoff,
        "window_label": "09:30–10:00",
        "min_opening_rvol": RVOL_MIN,
        "strong_opening_rvol": RVOL_STRONG,
        "count": len(classified),
        "confirmed": confirmed,
        "hint": HINT_ACTIVE if active else HINT_IDLE,
        "disclaimer": DISCLAIMER,
        "data": classified,
    }


def _rows_for_cutoff(snapshot: Mapping[str, Any] | None, cutoff: str) -> list[Any] | None:
    if not isinstance(snapshot, Mapping):
        return None
    if str(snapshot.get("session_date") or "")[:10] != cutoff:
        return None
    rows = snapshot.get("rows")
    if rows is None:
        rows = snapshot.get("data")
    return list(rows) if isinstance(rows, list) else None


def _quote_for(
    feed: Any,
    quotes: Mapping[str, Mapping[str, Any]] | None,
    symbol: str,
    opening_day: str,
) -> dict[str, Any] | None:
    """Today's shown price only. A completed close from an earlier session is not an opening print."""

    if quotes is not None and symbol in quotes and isinstance(quotes[symbol], Mapping):
        return dict(quotes[symbol])
    if feed is None:
        return None
    shown = getattr(feed, "_shown_price", None)
    price = _positive(shown(symbol)) if callable(shown) else None
    if price is None:
        return None
    tape = _tape_snapshot(feed, symbol)
    stored = _stored_quote(feed, symbol)
    stored_today = str(stored.get("session_date") or "")[:10] == opening_day
    vwap = _positive(tape.get("vwap") or tape.get("session_vwap")) or _vwap_from_value(tape)
    if vwap is None and stored_today:
        vwap = _positive(stored.get("session_vwap") or stored.get("vwap")) or _vwap_from_value(stored)
    net = _number(tape.get("net_flow"))
    if net is None and stored_today:
        net = _number(stored.get("net_flow"))
    inflow = _number(tape.get("institutional_inflow") if tape.get("institutional_inflow") is not None else tape.get("inflow"))
    outflow = _number(tape.get("institutional_outflow") if tape.get("institutional_outflow") is not None else tape.get("outflow"))
    if (inflow is None or outflow is None) and stored_today:
        inflow = inflow if inflow is not None else _number(stored.get("inflow"))
        outflow = outflow if outflow is not None else _number(stored.get("outflow"))
    volume = _positive(tape.get("session_volume"))
    if volume is None and stored_today:
        volume = _positive(stored.get("session_volume") or stored.get("volume"))
    return {
        "price": price,
        "vwap": vwap,
        "opening_rvol": _positive(tape.get("opening_rvol")),
        "volume_ratio": _positive(tape.get("volume_ratio")),
        "session_volume": volume,
        "average_volume": _positive(tape.get("average_volume")),
        "net_flow": net,
        "inflow": inflow,
        "outflow": outflow,
    }


def _tape_snapshot(feed: Any, symbol: str) -> dict[str, Any]:
    tapes = getattr(feed, "_tapes", None)
    tape = tapes.get(symbol) if isinstance(tapes, Mapping) else None
    snap = getattr(tape, "snapshot", None)
    if not callable(snap):
        return {}
    try:
        found = snap()
    except Exception:
        return {}
    return dict(found) if isinstance(found, dict) else {}


def _stored_quote(feed: Any, symbol: str) -> dict[str, Any]:
    book = getattr(feed, "_quotes", None)
    getter = getattr(book, "get", None)
    if not callable(getter):
        return {}
    try:
        stored = getter(symbol)
    except Exception:
        return {}
    return dict(stored) if isinstance(stored, dict) else {}


def _vwap_from_value(row: Mapping[str, Any]) -> float | None:
    value = _positive(row.get("session_value") or row.get("value_traded"))
    volume = _positive(row.get("session_volume") or row.get("volume"))
    if value is None or volume is None:
        return None
    return value / volume


def _sustained(samples: list[Mapping[str, Any]], trigger: float) -> bool:
    if len(samples) < 2:
        return False
    return all(_qualified(sample, trigger) for sample in samples[-2:])


def _qualified(sample: Mapping[str, Any], trigger: float) -> bool:
    price = _positive(sample.get("price"))
    vwap = _positive(sample.get("vwap") or sample.get("session_vwap"))
    if price is None or vwap is None or price <= trigger or price <= vwap:
        return False
    return _liquidity_ok(_opening_rvol(sample), _net_flow(sample))


def _liquidity_ok(rvol: float | None, net: float | None) -> bool:
    return rvol is not None and rvol >= RVOL_MIN and net is not None and net > 0


def _opening_rvol(sample: Mapping[str, Any]) -> float | None:
    explicit = _positive(sample.get("opening_rvol"))
    if explicit is not None:
        return explicit
    volume = _positive(sample.get("session_volume") or sample.get("volume"))
    average = _positive(sample.get("average_volume"))
    if volume is not None and average is not None:
        baseline = average * OPENING_SHARE
        if baseline > 0:
            return volume / baseline
    return _positive(sample.get("volume_ratio"))


def _net_flow(sample: Mapping[str, Any]) -> float | None:
    net = _number(sample.get("net_flow"))
    if net is not None:
        return net
    inflow = _number(sample.get("inflow") or sample.get("institutional_inflow"))
    outflow = _number(sample.get("outflow") or sample.get("institutional_outflow"))
    if inflow is None or outflow is None:
        return None
    return inflow - outflow


def _reading(status: str, detail: str, rvol: float | None, net: float | None) -> dict[str, Any]:
    return {
        "status": status,
        "detail": detail,
        "opening_rvol": None if rvol is None else round(rvol, 2),
        "volume_label": _volume_label(rvol),
        "liquidity_label": _liquidity_label(net),
        "net_flow": None if net is None else round(net, 2),
    }


def _volume_label(rvol: float | None) -> str:
    if rvol is None:
        return "حجم الافتتاح غير مقاس"
    if rvol >= RVOL_STRONG:
        return f"حجم افتتاح قوي {rvol:.1f}×"
    if rvol >= RVOL_MIN:
        return f"حجم افتتاح {rvol:.1f}×"
    return f"حجم افتتاح {rvol:.1f}× دون الحد {RVOL_MIN:.1f}×"


def _liquidity_label(net: float | None) -> str:
    if net is None:
        return "السيولة غير مقاسة"
    if net > 0:
        return "تدفق داخل موجب"
    return "تدفق غير موجب"


def _weak_detail(rvol: float | None, net: float | None) -> str:
    if rvol is None or rvol < RVOL_MIN:
        shown = "غير مقاس" if rvol is None else f"{rvol:.1f}×"
        return f"السعر فوق الاختراق لكن حجم الافتتاح {shown} دون {RVOL_MIN:.1f}×"
    return "السعر فوق الاختراق دون تدفق داخل موجب"


def _confirmed_detail(rvol: float | None) -> str:
    if rvol is not None and rvol >= RVOL_STRONG:
        return f"ثبات فوق الاختراق والمتوسط مع حجم افتتاح قوي {rvol:.1f}× وتدفق داخل"
    shown = f"{rvol:.1f}×" if rvol is not None else ""
    return f"ثبات فوق الاختراق والمتوسط مع حجم افتتاح {shown} وتدفق داخل موجب"


def _near_detail(above: bool, samples: list[Mapping[str, Any]]) -> str:
    if above and len(samples) < 2:
        return "فوق سعر الاختراق بانتظار قراءة ثانية تثبت الحجم والتدفق"
    if above:
        return "فوق سعر الاختراق بانتظار الثبات فوق متوسط الجلسة مع الحجم"
    return "قريب من سعر الاختراق"


def _status_rank(status: str) -> int:
    return {CONFIRMED: 0, WEAK: 1, NEAR: 2, FAILED: 3, WAITING: 4}.get(status, 5)


def _moment(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return value
    try:
        return datetime.fromisoformat(str(value))
    except ValueError:
        return None


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or abs(number) == float("inf"):
        return None
    return number


def _positive(value: Any) -> float | None:
    number = _number(value)
    if number is None or number <= 0:
        return None
    return number
