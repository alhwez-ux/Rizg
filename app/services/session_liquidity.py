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
    share_turnover: Any = None,
) -> float:
    """Fullest same-session turnover among the book, the tape, the published print, and price × volume.

    A later calendar day keeps the published print and does not mix in an older book.
    """

    shown = _positive(published)
    same_day = str(book_day or "")[:10] == str(today or "")[:10]
    if not in_session and not same_day:
        return shown or 0.0
    book = _positive(book_value) if same_day else None
    tape = _positive(tape_value)
    shares = _positive(share_turnover)
    pool = [value for value in (book, tape, shown, shares) if value is not None]
    if not pool:
        return 0.0
    return max(pool)
