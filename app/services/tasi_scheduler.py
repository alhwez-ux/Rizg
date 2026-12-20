from __future__ import annotations

import asyncio
import gc
import logging
from collections.abc import Callable
from typing import Any

from apscheduler.schedulers.asyncio import AsyncIOScheduler

from app.core.config import Settings, get_settings
from app.services.shariah import company_name_for, is_prohibited
from app.services.tasi_clock import (
    TASI_TZ,
    is_intraday_window,
    now_riyadh,
    phase_label,
    session_phase,
)

logger = logging.getLogger(__name__)


def _collect_after(method: Callable) -> Callable:
    """Drop the quote payload a scheduler job just built before the next run."""

    async def wrapped(self: TasiMarketScheduler, *args: Any, **kwargs: Any) -> Any:
        try:
            return await method(self, *args, **kwargs)
        finally:
            gc.collect()

    return wrapped


DEFAULT_SCAN_SYMBOLS = [
    "2222",
    "1120",
    "1180",
    "7010",
    "1150",
    "1211",
    "2010",
    "1010",
    "2082",
    "2280",
    "4190",
    "7203",
    "4030",
    "1140",
]

WEEKDAYS = "sun,mon,tue,wed,thu"


class TasiMarketScheduler:
    """TASI session jobs: 09:30 open prep, 2-minute tape scan, 15:30 close refresh."""

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        sahm: Any = None,
        telegram: Any = None,
        ranking_sync: Any = None,
        watchlist: Any = None,
        tickchart: Any = None,
        scheduler: AsyncIOScheduler | None = None,
        enable_scheduler: bool = True,
    ) -> None:
        self._settings = settings or get_settings()
        self._sahm = None
        self._telegram = telegram
        self._ranking_sync = ranking_sync
        self._watchlist = watchlist
        self._tickchart = tickchart
        self.scheduler = scheduler or AsyncIOScheduler(
            timezone=TASI_TZ,
            job_defaults={"coalesce": True, "max_instances": 1, "misfire_grace_time": 60},
        )
        self._enabled = enable_scheduler and self._settings.tasi_scheduler_enabled
        self._last: dict[str, Any] = {"open": None, "scan": None, "close": None}
        self._guard: Any = None

    def bind_connection_guard(self, guard: Any) -> None:
        self._guard = guard

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self.scheduler.configure(event_loop=loop)

    def start(self) -> None:
        if not self._enabled:
            logger.info("TASI market scheduler is disabled")
            return
        interval = max(1, int(self._settings.tasi_scan_interval_minutes))
        self.scheduler.add_job(
            self.prepare_open,
            "cron",
            id="tasi_open_prep",
            day_of_week=WEEKDAYS,
            hour=self._settings.tasi_open_hour,
            minute=self._settings.tasi_open_minute,
            replace_existing=True,
            coalesce=True,
            max_instances=1,
            misfire_grace_time=1800,
        )
        self.scheduler.add_job(
            self.scan_session,
            "interval",
            id="tasi_intraday_scan",
            minutes=interval,
            replace_existing=True,
            coalesce=True,
            max_instances=1,
            misfire_grace_time=60,
        )
        self.scheduler.add_job(
            self.close_market,
            "cron",
            id="tasi_close_refresh",
            day_of_week=WEEKDAYS,
            hour=self._settings.tasi_close_hour,
            minute=self._settings.tasi_close_minute,
            replace_existing=True,
            coalesce=True,
            max_instances=1,
            misfire_grace_time=1800,
        )
        if not self.scheduler.running:
            self.scheduler.start()
        logger.info(
            "TASI scheduler started (open %02d:%02d, scan every %sm 10:00-15:00, close %02d:%02d Asia/Riyadh)",
            self._settings.tasi_open_hour,
            self._settings.tasi_open_minute,
            interval,
            self._settings.tasi_close_hour,
            self._settings.tasi_close_minute,
        )

    def shutdown(self) -> None:
        if self.scheduler.running:
            self.scheduler.shutdown(wait=False)

    def status(self) -> dict[str, Any]:
        current = now_riyadh()
        phase = session_phase(current)
        jobs: list[dict[str, Any]] = []
        try:
            scheduled = self.scheduler.get_jobs()
        except Exception:
            scheduled = []
        for job in scheduled:
            nxt = getattr(job, "next_run_time", None)
            jobs.append({"id": job.id, "next_run_at": nxt.isoformat() if nxt else None})
        return {
            "success": True,
            "enabled": self._enabled,
            "running": bool(self.scheduler.running),
            "timezone": "Asia/Riyadh",
            "clock": current.isoformat(),
            "phase": phase,
            "phase_label": phase_label(phase),
            "intraday": is_intraday_window(current),
            "jobs": jobs,
            "last": dict(self._last),
        }

    @_collect_after
    async def prepare_open(self) -> dict[str, Any]:
        """09:30 — load opening quotes and previous closes."""

        feed = self._tickchart
        refresher = getattr(feed, "ensure_public_quotes", None) if feed is not None else None
        if callable(refresher):
            try:
                await asyncio.to_thread(refresher)
            except Exception:
                logger.exception("public quote refresh failed before the open")
        current = now_riyadh()
        quotes = await self._collect_quotes()
        payload = {
            "job": "open",
            "ran_at": current.isoformat(),
            "symbols": len(quotes),
            "quotes": quotes,
        }
        self._last["open"] = {"job": "open", "ran_at": payload["ran_at"], "symbols": payload["symbols"]}
        await self._notify(
            "رزق · تجهيز افتتاح تاسي 09:30\n"
            f"تم فحص إغلاقات وأسعار {len(quotes)} رمزاً قبل الجلسة."
        )
        logger.info("TASI open prep scanned %s symbols", len(quotes))
        return payload

    @_collect_after
    async def scan_session(self, *, force: bool = False) -> dict[str, Any]:
        """Every 2 minutes during 10:00-15:00 — liquidity, volume, traps, alerts."""

        current = now_riyadh()
        feed = self._tickchart
        if force or is_intraday_window(current):
            refresher = getattr(feed, "ensure_public_quotes", None) if feed is not None else None
            if callable(refresher):
                try:
                    await asyncio.to_thread(refresher)
                except Exception:
                    logger.exception("public quote refresh failed")
        guard = getattr(self, "_guard", None)
        if not force and guard is not None and not guard.is_connected:
            scanner = getattr(feed, "scan_explosive_watch", None) if feed is not None else None
            if callable(scanner):
                try:
                    await asyncio.to_thread(scanner)
                except Exception:
                    logger.exception("explosive under-watch scan failed")
            return {"job": "scan", "skipped": True, "reason": "disconnected", "ran_at": current.isoformat()}
        if not force and not is_intraday_window(current):
            return {"job": "scan", "skipped": True, "reason": "outside_session", "ran_at": current.isoformat()}
        symbols = self._scan_symbols()
        alerts: list[dict[str, Any]] = []
        scanned = 0
        if feed is None or not getattr(feed, "enabled", False):
            payload = {
                "job": "scan",
                "ran_at": current.isoformat(),
                "scanned": 0,
                "alerts": 0,
                "reason": "tickchart_disabled",
            }
            self._last["scan"] = payload
            return payload
        for symbol in symbols:
            try:
                report = feed.radar_report(symbol)
            except Exception:
                logger.exception("TASI TickChart scan failed for %s", symbol)
                continue
            if not report.get("last_price"):
                continue
            scanned += 1
            if not _is_actionable(report):
                continue
            sent = False
            if self._telegram is not None:
                try:
                    sent = bool(await self._telegram.send_radar_event(report))
                except Exception:
                    logger.exception("failed to send TASI scan alert for %s", symbol)
            alerts.append(
                {
                    "symbol": symbol,
                    "name": company_name_for(symbol) or symbol,
                    "signal": report.get("signal"),
                    "trap": bool(report.get("trap")),
                    "score": report.get("score"),
                    "volume": report.get("session_volume"),
                    "change_percent": report.get("change_percent"),
                    "notified": sent,
                }
            )
        scanner = getattr(feed, "scan_explosive_watch", None)
        if callable(scanner):
            try:
                for row in scanner() or []:
                    alerts.append(
                        {
                            "symbol": row.get("symbol"),
                            "name": row.get("name") or row.get("symbol"),
                            "signal": row.get("flag") or "تحت المراقبة",
                            "trap": False,
                            "score": row.get("score"),
                            "volume": row.get("volume"),
                            "change_percent": row.get("change_percent"),
                            "notified": False,
                        }
                    )
            except Exception:
                logger.exception("explosive under-watch scan failed")
        getter = getattr(feed, "opportunities", None) if feed is not None else None
        if callable(getter):
            try:
                extra = list(getter() or [])
            except Exception:
                extra = []
            for row in extra:
                if row.get("entry") is False:
                    continue
                notified = await self._notify_opportunity(row)
                alerts.append(
                    {
                        "symbol": row.get("symbol"),
                        "name": row.get("name") or row.get("symbol"),
                        "signal": "entry",
                        "trap": False,
                        "notified": notified,
                    }
                )
        payload = {
            "job": "scan",
            "ran_at": current.isoformat(),
            "scanned": scanned,
            "alerts": len(alerts),
            "signals": alerts,
        }
        self._last["scan"] = {
            "job": "scan",
            "ran_at": payload["ran_at"],
            "scanned": scanned,
            "alerts": len(alerts),
        }
        logger.info("TASI session scan: %s symbols, %s alerts", scanned, len(alerts))
        return payload

    @_collect_after
    async def close_market(self) -> dict[str, Any]:
        """15:30 — recompute ranking matrix and refresh recommendations from last close."""

        current = now_riyadh()
        ranking_updated = 0
        rec_rows: list[dict[str, Any]] = []
        feed = self._tickchart
        refresher = getattr(feed, "ensure_public_quotes", None) if feed is not None else None
        if callable(refresher):
            try:
                await asyncio.to_thread(refresher)
            except Exception:
                logger.exception("public quote refresh failed at the close")
        if feed is not None:
            closer = getattr(feed, "close_recommendations", None)
            rec_rows = list(closer() if callable(closer) else feed.opportunities())
        recs = len(rec_rows)
        payload = {
            "job": "close",
            "ran_at": current.isoformat(),
            "ranking_updated": ranking_updated,
            "recommendations": recs,
        }
        self._last["close"] = payload
        for row in rec_rows:
            await self._notify_opportunity(row)
        await self._notify(
            "رزق · إغلاق تاسي 15:30\n"
            f"مصفوفة التصنيف: {ranking_updated} شركة\n"
            f"لوحة التوصيات: {recs} فرصة من آخر إغلاق."
        )
        logger.info("TASI close refresh ranking=%s recs=%s", ranking_updated, recs)
        return payload

    async def run(self, job: str, *, force: bool = False) -> dict[str, Any]:
        if job == "open":
            return await self.prepare_open()
        if job == "scan":
            return await self.scan_session(force=force)
        if job == "close":
            return await self.close_market()
        raise ValueError(job)

    def _scan_symbols(self) -> list[str]:
        seen: list[str] = []
        source: list[str] = []
        getter = getattr(self._watchlist, "symbols", None)
        if callable(getter):
            source.extend(str(item) for item in (getter() or []))
        source.extend(DEFAULT_SCAN_SYMBOLS)
        limit = max(4, int(self._settings.tasi_scan_limit))
        for symbol in source:
            ticker = symbol.strip().upper()
            if not ticker or ticker in seen or is_prohibited(ticker):
                continue
            seen.append(ticker)
            if len(seen) >= limit:
                break
        return seen

    async def _collect_quotes(self) -> list[dict[str, Any]]:
        feed = self._tickchart
        symbols = self._scan_symbols()
        if feed is None:
            return [{"symbol": item, "name": company_name_for(item) or item} for item in symbols]
        rows: list[dict[str, Any]] = []
        for symbol in symbols:
            report = feed.radar_report(symbol)
            rows.append(
                {
                    "symbol": symbol,
                    "name": company_name_for(symbol) or symbol,
                    "last": report.get("last_price"),
                    "change_percent": report.get("change_percent"),
                    "volume": report.get("session_volume"),
                    "value_traded": report.get("session_value"),
                }
            )
        return rows

    async def _notify_opportunity(self, row: dict[str, Any]) -> bool:
        bot = self._telegram
        if bot is None:
            return False
        from app.services.close_alert_gate import is_active_trading_session, is_close_recommendation_label, session_alert_title

        raw_signal = str(row.get("signal_type") or row.get("title") or "")
        if is_active_trading_session() and is_close_recommendation_label(raw_signal):
            raw_signal = session_alert_title(raw_signal)
        report = {
            "symbol": row.get("symbol"),
            "name": row.get("name"),
            "signal": "entry",
            "reasons": [
                item
                for item in (row.get("reason"), raw_signal or row.get("signal_type"), row.get("message"))
                if item
            ],
            "last_price": row.get("close_price") or row.get("entry_price") or row.get("last_price"),
        }
        sender = getattr(bot, "send_radar_event", None)
        if sender is None:
            return False
        try:
            result = sender(report)
            if asyncio.iscoroutine(result):
                return bool(await result)
            return bool(result)
        except Exception:
            logger.exception("failed to send opportunity alert for %s", row.get("symbol"))
            return False

    async def _notify(self, text: str) -> None:
        bot = self._telegram
        if bot is None or not getattr(bot, "enabled", False):
            return
        try:
            await bot.send_message(text)
        except Exception:
            logger.exception("TASI scheduler telegram notify failed")


def _is_actionable(report: dict[str, Any]) -> bool:
    if report.get("trap") or report.get("under_watch") or report.get("explosive"):
        return True
    signal = str(report.get("signal") or "neutral")
    if signal in {"entry", "exit", "trap"}:
        return True
    try:
        return float(report.get("score")) >= 70
    except (TypeError, ValueError):
        return False
