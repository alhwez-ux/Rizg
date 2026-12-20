from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[2]
_CANDIDATES = (
    _ROOT / "web" / "prisma" / "tasi-universe.json",
    _ROOT / "data" / "tasi_compliance.json",
)
_OSAIMI_CANDIDATES = (
    _ROOT / "web" / "data" / "osaimi-shariah.json",
    _ROOT / "data" / "osaimi_shariah.json",
)
_LISTED_NAMES_PATH = _ROOT / "web" / "prisma" / "tasi-listed-names.json"
_ASSIGNMENTS_PATH = _ROOT / "data" / "shariah_assignments.json"
_status_overlay: dict[str, str] = {}
_assignment_cache: dict[str, str] | None = None
_ASSIGNMENT_STATUSES = {"PURE", "MIXED", "PROHIBITED"}
_ASSIGNMENT_ALIASES = {
    "PURE": "PURE",
    "HALAL": "PURE",
    "نقي": "PURE",
    "نقية": "PURE",
    "MIXED": "MIXED",
    "مختلط": "MIXED",
    "مختلطة": "MIXED",
    "PROHIBITED": "PROHIBITED",
    "HARAM": "PROHIBITED",
    "محرم": "PROHIBITED",
    "محرّم": "PROHIBITED",
    "محرمة": "PROHIBITED",
    "محرّمة": "PROHIBITED",
}
_ARABIC_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
_ALEF = str.maketrans("أإآٱ", "اااا")
_SYMBOL_RE = re.compile(r"^\d{4}$")


@lru_cache(maxsize=1)
def compliance_universe() -> tuple[dict[str, object], ...]:
    for path in _CANDIDATES:
        if not path.exists():
            continue
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(payload, list):
            return tuple(item for item in payload if isinstance(item, dict))
    return ()


def apply_status_overlay(symbol: str, status: str) -> None:
    ticker = (symbol or "").strip().upper()
    category = (status or "").strip().upper()
    if ticker and category:
        _status_overlay[ticker] = category


def reset_status_overlay() -> None:
    _status_overlay.clear()


def current_status(symbol: str) -> str | None:
    ticker = (symbol or "").strip().upper()
    if not ticker:
        return None
    overlay = _status_overlay.get(ticker)
    if overlay:
        return overlay
    for item in compliance_universe():
        if str(item.get("symbol") or "").strip().upper() == ticker:
            status = str(item.get("currentStatus") or "").strip().upper()
            return status or None
    return None


@lru_cache(maxsize=1)
def osaimi_reference() -> dict[str, object]:
    for path in _OSAIMI_CANDIDATES:
        if not path.exists():
            continue
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(payload, dict) and isinstance(payload.get("companies"), list):
            return payload
    return {}


@lru_cache(maxsize=1)
def osaimi_compliance() -> dict[str, bool]:
    listed: dict[str, bool] = {}
    for item in osaimi_reference().get("companies") or []:
        if not isinstance(item, dict):
            continue
        ticker = str(item.get("symbol") or "").strip().upper()
        if ticker:
            listed[ticker] = bool(item.get("compliant"))
    return listed


def osaimi_last_updated() -> str | None:
    value = str(osaimi_reference().get("lastUpdated") or "").strip()
    return value or None


def prohibited_symbols() -> set[str]:
    blocked = {
        str(item["symbol"]).strip().upper()
        for item in compliance_universe()
        if item.get("symbol") and classified_status(str(item["symbol"])) == "PROHIBITED"
    }
    for ticker, status in _status_overlay.items():
        if status == "PROHIBITED":
            blocked.add(ticker)
        else:
            blocked.discard(ticker)
    return blocked


_UNLISTED_SYMBOLS = frozenset({"4701"})
_DEBT_SYMBOLS = frozenset({"1113"})
_DEBT_WORDS = re.compile(r"صكوك|سندات|sukuk|bonds?", re.IGNORECASE)
_SUKUK_SYMBOL = re.compile(r"^5\d{3}$")


def is_unlisted_symbol(symbol: str) -> bool:
    """Ticker is not a Tadawul listing. Display exclusion only."""

    ticker = str(symbol or "").strip().translate(_ARABIC_DIGITS).upper()
    return ticker in _UNLISTED_SYMBOLS


def is_debt_instrument(symbol: str, name: str | None = None, sector: str | None = None) -> bool:
    """Sukuk and bonds. A 5xxx code stays only when it is a known equity such as 5110."""

    ticker = str(symbol or "").strip().translate(_ARABIC_DIGITS).upper()
    if not ticker:
        return False
    if ticker in _DEBT_SYMBOLS:
        return True
    label = " ".join(part for part in (name, sector, listed_name_map().get(ticker, "")) if part)
    if _DEBT_WORDS.search(label):
        return True
    if not _SUKUK_SYMBOL.fullmatch(ticker):
        return False
    return all(str(item.get("symbol") or "").strip().upper() != ticker for item in compliance_universe())


def is_prohibited(symbol: str) -> bool:
    ticker = (symbol or "").strip().upper()
    if not ticker:
        return False
    return classified_status(ticker) == "PROHIBITED"


MAX_DEBT_RATIO = 0.33
MAX_INTEREST_SECURITIES = 0.33
MAX_IMPURE_INCOME = 0.05
PURE_DEBT_RATIO = 0.12
PURE_IMPURE_INCOME = 0.005
STATUS_AR = {"PURE": "نقي", "MIXED": "مختلط", "PROHIBITED": "محرم"}


def classify_shariah(
    *,
    debt_ratio: float | None = None,
    impure_income_ratio: float | None = None,
    interest_securities_ratio: float | None = None,
    core_prohibited: bool = False,
) -> str:
    """AAOIFI-style TASI screen: نقي / مختلط / محرم from financial ratios.

    محرم when the core business is non-compliant, non-permissible income is
    5%+, or interest-bearing debt/securities exceed 33% of market cap.
    نقي when those ratios are near zero. Otherwise مختلط (passed the 5%/33%
    gates but still needs purification).
    """

    if core_prohibited:
        return "PROHIBITED"
    impure = _ratio(impure_income_ratio)
    debt = _ratio(debt_ratio)
    securities = _ratio(interest_securities_ratio)
    # AAOIFI-style: ratios must not exceed 5% / 33%. Equality still passes the gate.
    if impure > MAX_IMPURE_INCOME or debt > MAX_DEBT_RATIO or securities > MAX_INTEREST_SECURITIES:
        return "PROHIBITED"
    if impure <= PURE_IMPURE_INCOME and debt <= PURE_DEBT_RATIO and securities <= PURE_DEBT_RATIO:
        return "PURE"
    return "MIXED"


def classified_status(symbol: str) -> str | None:
    ticker = (symbol or "").strip().upper()
    if not ticker:
        return None
    overlay = _status_overlay.get(ticker)
    if overlay:
        return overlay
    listed = osaimi_compliance().get(ticker)
    universe_row = next(
        (item for item in compliance_universe() if str(item.get("symbol") or "").strip().upper() == ticker),
        None,
    )
    if listed is True:
        return "PURE"
    if universe_row is not None:
        stored = str(universe_row.get("currentStatus") or "").strip().upper()
        debt = _float(universe_row.get("debtRatio") or universe_row.get("debt_ratio"))
        impure = _float(universe_row.get("impureIncomeRatio") or universe_row.get("impure_income_ratio"))
        securities = _float(universe_row.get("interestSecuritiesRatio") or universe_row.get("interest_securities_ratio"))
        computed = classify_shariah(
            debt_ratio=debt,
            impure_income_ratio=impure,
            interest_securities_ratio=securities,
            core_prohibited=stored == "PROHIBITED",
        )
        screened = "PROHIBITED" if stored == "PROHIBITED" else (
            stored or computed if debt is None and impure is None and securities is None else computed or stored
        )
        if listed is False:
            return "PROHIBITED" if screened == "PROHIBITED" else "MIXED"
        return screened
    if listed is False:
        return "MIXED"
    return shariah_assignments().get(ticker)


def is_pure(symbol: str) -> bool:
    return classified_status(symbol) == "PURE"


def shariah_label(symbol: str) -> str:
    status = classified_status(symbol) or ""
    return STATUS_AR.get(status, "")


def screen_universe(*, pure_only: bool = False) -> list[dict[str, object]]:
    rows: list[dict[str, object]] = []
    for item in compliance_universe():
        symbol = str(item.get("symbol") or "").strip().upper()
        if not symbol:
            continue
        status = classified_status(symbol)
        if status == "PROHIBITED":
            continue
        if pure_only and status != "PURE":
            continue
        rows.append(
            {
                "symbol": symbol,
                "name": company_name_for(symbol) or item.get("companyNameAr") or symbol,
                "sector": str(item.get("sector") or sector_for(symbol) or "أخرى"),
                "status": status,
                "status_ar": STATUS_AR.get(status or "", ""),
                "debt_ratio": _float(item.get("debtRatio")),
                "impure_income_ratio": _float(item.get("impureIncomeRatio")),
                "purification_rate": _float(item.get("purificationRate")),
            }
        )
    seen = {str(row["symbol"]) for row in rows}
    for symbol, status in shariah_assignments().items():
        if symbol in seen or status == "PROHIBITED":
            continue
        if pure_only and status != "PURE":
            continue
        if is_unlisted_symbol(symbol) or is_debt_instrument(symbol):
            continue
        rows.append(
            {
                "symbol": symbol,
                "name": company_name_for(symbol) or symbol,
                "sector": sector_for(symbol),
                "status": status,
                "status_ar": STATUS_AR.get(status, ""),
                "debt_ratio": None,
                "impure_income_ratio": None,
                "purification_rate": None,
            }
        )
    return rows


def reset_shariah_assignments() -> None:
    global _assignment_cache
    _assignment_cache = None


def shariah_assignments() -> dict[str, str]:
    global _assignment_cache
    if _assignment_cache is not None:
        return _assignment_cache
    loaded: dict[str, str] = {}
    if _ASSIGNMENTS_PATH.exists():
        try:
            payload = json.loads(_ASSIGNMENTS_PATH.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            payload = []
        rows = payload if isinstance(payload, list) else []
        for item in rows:
            if not isinstance(item, dict):
                continue
            ticker = str(item.get("symbol") or "").strip().upper()
            status = _ASSIGNMENT_ALIASES.get(str(item.get("status") or "").strip()) or _ASSIGNMENT_ALIASES.get(
                str(item.get("status") or "").strip().upper()
            )
            if ticker and status in _ASSIGNMENT_STATUSES:
                loaded[ticker] = status
    _assignment_cache = loaded
    return loaded


def remember_shariah_assignment(symbol: str, status: str, name: str | None = None) -> dict[str, str] | None:
    """Store a classification only when the platform lists have none for that symbol."""

    ticker = str(symbol or "").strip().translate(_ARABIC_DIGITS).upper()
    label = " ".join(part for part in (name, company_name_for(ticker)) if part)
    chosen = _ASSIGNMENT_ALIASES.get(str(status or "").strip()) or _ASSIGNMENT_ALIASES.get(str(status or "").strip().upper())
    if (
        not ticker
        or not _SYMBOL_RE.fullmatch(ticker)
        or chosen not in _ASSIGNMENT_STATUSES
        or is_unlisted_symbol(ticker)
        or is_debt_instrument(ticker, label)
        or "صندوق" in label
    ):
        return None
    for item in compliance_universe():
        if str(item.get("symbol") or "").strip().upper() == ticker:
            return None
    stored = dict(shariah_assignments())
    stored[ticker] = chosen
    global _assignment_cache
    _assignment_cache = stored
    try:
        _ASSIGNMENTS_PATH.parent.mkdir(parents=True, exist_ok=True)
        _ASSIGNMENTS_PATH.write_text(
            json.dumps(
                [{"symbol": key, "status": stored[key]} for key in sorted(stored)],
                ensure_ascii=False,
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
    except OSError:
        pass
    return {"symbol": ticker, "status": chosen}


def _ratio(value: float | None) -> float:
    if value is None:
        return 0.0
    return max(0.0, float(value))


def _float(value: object) -> float | None:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def sector_map() -> dict[str, str]:
    mapping: dict[str, str] = {}
    for item in compliance_universe():
        symbol = str(item.get("symbol") or "").strip().upper()
        if not symbol:
            continue
        mapping[symbol] = str(item.get("sector") or "أخرى").strip() or "أخرى"
    return mapping


def sector_for(symbol: str) -> str:
    ticker = (symbol or "").strip().upper()
    return sector_map().get(ticker, "أخرى")


def company_name_for(symbol: str) -> str:
    ticker = (symbol or "").strip().translate(_ARABIC_DIGITS).upper()
    if not ticker:
        return ""
    listed = listed_name_map().get(ticker)
    if listed:
        return listed
    for item in compliance_universe():
        if str(item.get("symbol") or "").strip().upper() != ticker:
            continue
        name = str(item.get("companyNameAr") or item.get("name") or "").strip()
        return name or ticker
    return ticker


@lru_cache(maxsize=1)
def listed_name_map() -> dict[str, str]:
    names: dict[str, str] = {}
    for item in compliance_universe():
        symbol = str(item.get("symbol") or "").strip().upper()
        label = str(item.get("companyNameAr") or item.get("name") or "").strip()
        if symbol and label:
            names[symbol] = label
    if _LISTED_NAMES_PATH.exists():
        try:
            payload = json.loads(_LISTED_NAMES_PATH.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            payload = {}
        if isinstance(payload, dict):
            for symbol, label in payload.items():
                ticker = str(symbol).strip().upper()
                name = str(label or "").strip()
                if ticker and name:
                    names[ticker] = name
    return names


def _norm_query(value: str) -> str:
    text = value.strip().translate(_ARABIC_DIGITS).translate(_ALEF)
    text = re.sub(r"[\s\-_./]+", "", text)
    text = text.replace("ة", "ه").replace("ى", "ي")
    if text.startswith("ال") and len(text) > 3:
        text = text[2:]
    return text.casefold()


def company_catalog() -> dict[str, str]:
    """Listed company names only. Outputs keep the wider name map."""

    return {symbol: name for symbol, name in listed_name_map().items() if _in_company_catalog(symbol)}


def _in_company_catalog(symbol: str) -> bool:
    return symbol in _catalog_symbols()


@lru_cache(maxsize=1)
def _catalog_symbols() -> frozenset[str]:
    if not _LISTED_NAMES_PATH.exists():
        return frozenset()
    try:
        payload = json.loads(_LISTED_NAMES_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return frozenset()
    if not isinstance(payload, dict):
        return frozenset()
    return frozenset(str(symbol).strip().upper() for symbol in payload if str(symbol).strip())


def search_listed_companies(query: str, *, limit: int = 8) -> list[tuple[str, str]]:
    needle = _norm_query(query)
    if not needle or len(needle) < 2:
        return []
    ranked: list[tuple[int, str, str]] = []
    for symbol, name in company_catalog().items():
        if is_unlisted_symbol(symbol) or is_prohibited(symbol):
            continue
        hay = _norm_query(f"{symbol}{name}")
        if needle == _norm_query(symbol) or needle == _norm_query(name):
            ranked.append((0, symbol, name))
        elif hay.startswith(needle) or _norm_query(name).startswith(needle):
            ranked.append((1, symbol, name))
        elif needle in hay:
            ranked.append((2, symbol, name))
    ranked.sort(key=lambda item: (item[0], len(item[2]), item[1]))
    seen: set[str] = set()
    matches: list[tuple[str, str]] = []
    for _, symbol, name in ranked:
        if symbol in seen:
            continue
        seen.add(symbol)
        matches.append((symbol, name))
        if len(matches) >= limit:
            break
    return matches


def resolve_listed_company(query: str) -> tuple[str, str] | None:
    raw = (query or "").strip()
    if not raw:
        return None
    ticker = raw.translate(_ARABIC_DIGITS).upper()
    if _SYMBOL_RE.fullmatch(ticker):
        if is_unlisted_symbol(ticker) or is_prohibited(ticker) or not _in_company_catalog(ticker):
            return None
        return ticker, company_catalog().get(ticker) or company_name_for(ticker)
    matches = search_listed_companies(raw, limit=8)
    if not matches:
        return None
    exact = [item for item in matches if _norm_query(item[1]) == _norm_query(raw) or item[1] == raw]
    if len(exact) == 1:
        return exact[0]
    if len(matches) == 1:
        return matches[0]
    return None
