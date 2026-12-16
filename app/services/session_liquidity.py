"""Display-only session turnover for إجمالي السيولة.

Picks the fullest turnover already stored for the loaded session.
It does not change value_traded, tape accumulation, or any signal formula.
"""

from __future__ import annotations

from typing import Any


def _positive(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number <= 0 or number in (float("inf"), float("-inf")):
        return None
    return number


def display_session_liquidity(
    *,
    book_value: Any,
    book_day: Any,
    tape_value: Any,
    published: Any,
    today: str,
    in_session: bool,
) -> float:
    """Fullest same-session turnover among the book, the tape, and the published print."""

    shown = _positive(published)
    if not in_session:
        return shown or 0.0
    book = _positive(book_value)
    book_today = book if str(book_day or "")[:10] == str(today or "")[:10] else None
    tape = _positive(tape_value)
    pool = [value for value in (book_today, tape, shown) if value is not None]
    if not pool:
        return 0.0
    return max(pool)
