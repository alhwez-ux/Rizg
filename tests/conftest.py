from __future__ import annotations

import os
from collections.abc import Iterator

os.environ.setdefault("RIZG_DISABLE_PUBLIC_QUOTES", "1")
os.environ.setdefault("LOCAL_BRIDGE_MODE", "0")

import pytest

from app.services.sahm_quota import SahmQuota, reset_sahm_quota_for_tests, set_sahm_quota_for_tests
from app.services.liquidity_engine import reset_live_signal_engine
from app.services.signals import SignalEngine


@pytest.fixture(autouse=True)
def _isolate_sahm_quota() -> Iterator[None]:
    """Keep the free-tier counter in memory so tests never share production quota."""

    set_sahm_quota_for_tests(SahmQuota(daily_limit=10_000, path=None))
    yield
    reset_sahm_quota_for_tests()


@pytest.fixture(autouse=True)
def _isolate_data_files(tmp_path_factory: pytest.TempPathFactory, monkeypatch: pytest.MonkeyPatch) -> None:
    """Stores built without an explicit path must never write into this machine's data/ folder."""

    from app.services import (
        analyst_consensus,
        daily_opportunities,
        entry_snapshot_store,
        expected_calibration,
        expected_ratio_store,
        followed,
        last_quotes,
        ranking_store,
        session_epoch,
        under_watch,
        watchlist,
    )

    root = tmp_path_factory.mktemp("data")
    for module in (
        entry_snapshot_store,
        expected_calibration,
        expected_ratio_store,
        followed,
        last_quotes,
        ranking_store,
        session_epoch,
        under_watch,
        watchlist,
    ):
        monkeypatch.setattr(module, "_DEFAULT_PATH", root / module._DEFAULT_PATH.name)
    monkeypatch.setattr(
        daily_opportunities,
        "_DEFAULT_STORE",
        entry_snapshot_store.EntrySnapshotStore(root / "intraday_entry_snapshots.json"),
    )
    monkeypatch.setattr(
        analyst_consensus,
        "_STORE",
        entry_snapshot_store.EntrySnapshotStore(root / "analyst_entry_snapshots.json"),
    )


@pytest.fixture(autouse=True)
def _instant_live_signals() -> Iterator[None]:
    """Unit tests of raw tape rules should not wait on the live confirmation latch."""

    reset_live_signal_engine(SignalEngine(confirm_hits=1, sample_seconds=0))
    yield
    reset_live_signal_engine(None)


@pytest.fixture(autouse=True)
def _isolate_sahm_quota() -> Iterator[None]:
    """Keep the free-tier counter in memory so tests never share production quota."""

    set_sahm_quota_for_tests(SahmQuota(daily_limit=10_000, path=None))
    yield
    reset_sahm_quota_for_tests()
