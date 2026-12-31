from __future__ import annotations

from app.services.alert_quality_gate import (
    FEED_STALE,
    PRICE_MISSING,
    PREV_CLOSE_MISSING,
    RESTRICTED_TITLE,
    STALE_SNAPSHOT,
    WARN_TITLE,
    QuoteFacts,
    block_reason,
    fallback_exit_allowed,
    fallback_liquidity_exit,
    gated_fallback_exit,
    suppress_reason_for_exit,
)


def _facts(**overrides) -> QuoteFacts:
    base = {
        "price_source": "tickerchart-bridge",
        "price": 12.18,
        "prev_close": 12.36,
        "age_sec": 4.0,
        "is_stale_snapshot": False,
        "net_flow": 2_500_000.0,
        "volume_ratio": 2.1,
    }
    base.update(overrides)
    return QuoteFacts(**base)


TRAP = {"id": "trap-4061-bull_trap", "kind": "trap", "symbol": "4061"}


def test_saved_snapshot_is_held_in_and_out_of_session() -> None:
    assert block_reason(TRAP, _facts(is_stale_snapshot=True), trading=True) == STALE_SNAPSHOT
    assert block_reason(TRAP, _facts(is_stale_snapshot=True), trading=False) == STALE_SNAPSHOT


def test_missing_fields_and_old_quotes_hold_every_live_session_alert() -> None:
    assert block_reason(TRAP, _facts(price=None), trading=True) == PRICE_MISSING
    assert block_reason(TRAP, _facts(prev_close=None), trading=True) == PREV_CLOSE_MISSING
    assert block_reason(TRAP, _facts(age_sec=181.0), trading=True) == FEED_STALE
    assert block_reason(TRAP, _facts(age_sec=None), trading=True) == FEED_STALE
    assert block_reason(TRAP, _facts(), trading=True) is None
    assert block_reason(TRAP, _facts(prev_close=None, age_sec=None), trading=False) is None


def _missing_depth_row(**overrides) -> dict:
    row = {
        "symbol": "2010",
        "name": "سابك",
        "last_price": 45.0,
        "session_high": 48.0,
        "session_low": 44.8,
        "session_open": 47.5,
        "quote_mode": "live",
        "live": True,
    }
    row.update(overrides)
    return row


def test_missing_depth_drawdown_is_restricted_not_critical() -> None:
    notice = fallback_liquidity_exit(_missing_depth_row())
    assert notice is not None
    assert notice["title"] == RESTRICTED_TITLE
    assert "طارئ" not in notice["title"]
    assert notice["critical_exit"] is False
    assert notice["low_confidence"] is True
    assert notice["depth_missing"] is True
    warn = fallback_liquidity_exit(_missing_depth_row(last_price=46.3, session_high=48.0))
    assert warn is not None
    assert warn["title"] == WARN_TITLE


def test_missing_depth_exit_is_held_on_last_close_or_stale_quotes() -> None:
    live = {
        "price": 45.0,
        "prev_close": 47.5,
        "age_sec": 4.0,
        "is_stale_snapshot": False,
        "quote_mode": "live",
        "quotes_fresh": True,
        "source_state": "live",
    }
    notice = fallback_liquidity_exit(_missing_depth_row())
    assert notice is not None
    assert fallback_exit_allowed(notice, live) is True
    assert suppress_reason_for_exit(notice, live) is None
    assert gated_fallback_exit(_missing_depth_row(), live) is not None

    last_close = {**live, "quote_mode": "last_close", "quotes_fresh": False, "source_state": "cached_closed", "is_stale_snapshot": True}
    assert fallback_exit_allowed(notice, last_close) is False
    assert suppress_reason_for_exit(notice, last_close) == STALE_SNAPSHOT
    assert gated_fallback_exit(_missing_depth_row(quote_mode="last_close", live=False), last_close) is None

    stale = {**live, "quotes_fresh": False, "source_state": "cached_closed"}
    assert fallback_exit_allowed(notice, stale) is False
    assert suppress_reason_for_exit(notice, stale) == FEED_STALE
    assert gated_fallback_exit(_missing_depth_row(), stale) is None
