"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { entryPriceClass } from "@/components/EntryPriceMark";
import { FinancialGradeBadge } from "@/components/GradeBadge";
import { DataSkeleton } from "@/components/DataSkeleton";
import { LiquidityRadarCard } from "@/components/LiquidityRadarCard";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { CloseRecommendationIcon } from "@/components/CloseRecommendationIcon";
import { PathBadge } from "@/components/PathBadge";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { graduatedTargets } from "@/lib/tradeTargets";
import { useTasiSession } from "@/hooks/useTasiSession";
import { closeSectionLocked } from "@/lib/closeAlertGate";
import { closedSessionDay, hasClosedPin, holdClosedRows } from "@/lib/closedListPin";
import { sessionPollMs } from "@/lib/sessionPoll";
import { ar } from "@/lib/ar";
import { nextCloseRecoSort, orderCloseRecoRows, type CloseRecoSort, type CloseRecoSortColumn } from "@/lib/closeRecoTableSort";
import { formatPercent, formatPrice } from "@/lib/liquidity";
import { signedClass } from "@/lib/market-tone";
import {
  fetchMarketRecommendations,
  freezeRecommendationEntry,
  recommendationResolved,
  riyadhSessionDate,
  type FrozenEntry,
  type MarketRecommendation,
  type RecommendationKind,
  type RecommendationScanMode,
} from "@/lib/recommendations";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { canonicalCloseFields, entryCloseConflict, quoteLinkAttrs, quoteMapBridge, watchQuoteSymbols } from "@/lib/quoteSession";
import { fallbackExitForQuote } from "@/lib/liquidityExitFallback";
import { formatRecommendationCountdown, recommendationWindow } from "@/lib/tasiClock";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";
import { FlowSplitPanel } from "@/components/FlowSplitPanel";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { IctTimingPill } from "@/components/IctTimingPill";
import { useFlowSplit } from "@/hooks/useFlowSplit";
import { useIctTiming } from "@/hooks/useIctTiming";
import type { FlowCandidate } from "@/lib/flowSplit";
import type { IctTimingResult } from "@/lib/ictTiming";

type FilterKind = "all" | RecommendationKind;
type SortKey = "confidence" | "close" | "symbol";

const LIVE_POLL_MS = 12_000;
const CLOSE_POLL_MS = 45_000;

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

export function RecommendationsCard({ shariahFilter = "all" }: { shariahFilter?: ShariahFilter }) {
  const [rows, setRows] = useState<MarketRecommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [late, setLate] = useState(false);
  const [cached, setCached] = useState(false);
  const [sessionLabel, setSessionLabel] = useState<string | null>(null);
  const [scanMode, setScanMode] = useState<RecommendationScanMode | string>("end_of_day");
  const { live: sessionLive, label: sessionPhaseLabel } = useTasiSession();
  const closeLocked = closeSectionLocked();
  const [filter, setFilter] = useState<FilterKind>("all");
  const [sortKey, setSortKey] = useState<SortKey>("confidence");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [selected, setSelected] = useState<MarketRecommendation | null>(null);
  const inflight = useRef(false);
  const slowTimer = useRef(0);
  const loadedRef = useRef(false);
  const rowsRef = useRef<MarketRecommendation[]>([]);
  const entryLocks = useRef(new Map<string, FrozenEntry>());
  const completedRef = useRef(new Set<string>());
  const sessionDateRef = useRef("");
  const { isConnected } = useConnectionGuard();
  const [resolvedTick, setResolvedTick] = useState(0);
  const symbols = useMemo(() => rows.map((row) => row.symbol), [rows]);
  const liveLast = useTapeLastPrices(symbols);
  const quoteSession = useQuoteSession();
  const [windowClock, setWindowClock] = useState(() => Date.now());
  useEffect(() => {
    watchQuoteSymbols(symbols);
  }, [symbols]);
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      if (document.visibilityState === "hidden") return;
      setWindowClock(Date.now());
    };
    const arm = () => {
      window.clearInterval(timer);
      if (document.visibilityState === "hidden") return;
      timer = window.setInterval(tick, 60_000);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") setWindowClock(Date.now());
      arm();
    };
    arm();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const mergeIncoming = useCallback((data: MarketRecommendation[]) => {
    const day = riyadhSessionDate();
    if (sessionDateRef.current !== day) {
      sessionDateRef.current = day;
      entryLocks.current.clear();
      completedRef.current.clear();
    }
    const incoming = new Set(data.map((row) => row.symbol.trim().toUpperCase()).filter(Boolean));
    for (const done of [...completedRef.current]) {
      if (!incoming.has(done)) {
        completedRef.current.delete(done);
        entryLocks.current.delete(done);
      }
    }
    const merged: MarketRecommendation[] = [];
    for (const row of data) {
      const key = row.symbol.trim().toUpperCase();
      if (!key || completedRef.current.has(key) || recommendationResolved(row)) {
        if (key) completedRef.current.add(key);
        continue;
      }
      const frozen = freezeRecommendationEntry(row, entryLocks.current.get(key));
      entryLocks.current.set(key, frozen.lock);
      if (recommendationResolved(frozen.row)) {
        completedRef.current.add(key);
        continue;
      }
      merged.push(frozen.row);
    }
    return merged;
  }, []);

  const load = useCallback(async (force = false) => {
    if (inflight.current) return;
    inflight.current = true;
    if (!loadedRef.current) setLoading(true);
    setError(null);
    window.clearTimeout(slowTimer.current);
    if (rowsRef.current.length > 0) {
      slowTimer.current = window.setTimeout(() => setLate(true), 1_200);
    }
    try {
      const locked = closeSectionLocked();
      const closed = !sessionLive && !locked;
      const day = closedSessionDay();
      const result = await fetchMarketRecommendations({ refresh: force && closed, closeBook: locked });
      const data = locked
        ? result.data
        : closed && !force && hasClosedPin("close-recommendations", day)
          ? holdClosedRows("close-recommendations", result.data, { closed, day })
          : holdClosedRows("close-recommendations", mergeIncoming(result.data), { closed, day, force });
      rowsRef.current = data;
      setRows(data);
      setCached(result.source === "cached" || (result.source === "fallback" && data.length > 0));
      setSessionLabel(result.session_label || null);
      setScanMode(result.scan_mode === "live" ? "live" : "end_of_day");
      loadedRef.current = true;
      setLoaded(true);
      setError(null);
      setLate(false);
      setSelected((current) => {
        if (!current) return null;
        return data.find((row) => row.symbol === current.symbol) ?? null;
      });
    } catch (err) {
      loadedRef.current = true;
      setLoaded(true);
      if (rowsRef.current.length > 0 || isTimeoutError(err)) {
        setLate(true);
      } else {
        setError(ar.recoLoadError);
      }
    } finally {
      window.clearTimeout(slowTimer.current);
      inflight.current = false;
      setLoading(false);
    }
  }, [mergeIncoming, sessionLive, closeLocked]);

  useEffect(() => {
    if (!isConnected) {
      setLoading(false);
      return;
    }
    void load();
    const onRefresh = () => {
      void load();
    };
    window.addEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    return () => {
      window.removeEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    };
  }, [isConnected, load]);

  useEffect(() => {
    if (!isConnected) return;
    const idle = !closeLocked && (scanMode === "live" || sessionLive) ? LIVE_POLL_MS : CLOSE_POLL_MS;
    let timer = 0;
    const arm = () => {
      timer = window.setTimeout(() => {
        void load();
        arm();
      }, sessionPollMs(idle));
    };
    arm();
    return () => window.clearTimeout(timer);
  }, [closeLocked, isConnected, load, scanMode, sessionLive]);

  useEffect(() => {
    let changed = false;
    if (closeLocked) return;
    for (const row of rows) {
      const key = row.symbol.toUpperCase();
      const last = liveLast.get(key);
      if (!sessionLive) {
        if (last != null && recommendationResolved(row, last)) {
          if (!completedRef.current.has(key)) {
            completedRef.current.add(key);
            changed = true;
          }
        }
        continue;
      }
      if (last != null && recommendationResolved(row, last)) {
        if (!completedRef.current.has(key)) {
          completedRef.current.add(key);
          changed = true;
        }
      }
    }
    if (changed) setResolvedTick((tick) => tick + 1);
  }, [closeLocked, rows, liveLast, sessionLive]);

  const priced = useMemo(() => {
    const next: MarketRecommendation[] = [];
    for (const row of rows) {
      const key = row.symbol.toUpperCase();
      if (!closeLocked && completedRef.current.has(key)) continue;
      const fields = canonicalCloseFields(quoteSession.quoteMap.get(key));
      const last = fields.price;
      const overlay = { ...row, last_price: last };
      if (!closeLocked) {
        const resolved = sessionLive
          ? overlay.last_price != null && recommendationResolved(overlay, overlay.last_price)
          : recommendationResolved(overlay, last ?? overlay.close_price);
        if (resolved) continue;
      }
      if (last != null) {
        next.push({
          ...overlay,
          close_price: last,
          last_price: last,
          change_percent: fields.changePct,
        });
        continue;
      }
      if (!sessionLive && !closeLocked && Number.isFinite(row.close_price) && row.close_price > 0) {
        next.push({ ...overlay, last_price: row.close_price });
        continue;
      }
      next.push({ ...overlay, close_price: Number.NaN, last_price: null, change_percent: null });
    }
    return next;
  }, [closeLocked, rows, quoteSession, resolvedTick, sessionLive]);

  useEffect(() => {
    if (!selected) return;
    const stillVisible = priced.some((row) => row.symbol === selected.symbol);
    if (!stillVisible) setSelected(null);
  }, [priced, selected]);

  const outflowRows = useMemo(() => {
    return priced.filter((row) => {
      if (!passesShariahFilter(row.symbol, shariahFilter)) return false;
      const quote = quoteSession.quoteMap.get(row.symbol.trim().toUpperCase()) ?? null;
      const fields = canonicalCloseFields(quote);
      const bridge = quoteMapBridge(quote, null);
      const fallback = bridge ? fallbackExitForQuote(bridge) : null;
      const net = row.net_flow;
      const heavyOut = net != null && net < 0 && Math.abs(net) >= 1_000_000;
      const weakMfi = row.mfi != null && row.mfi <= 35 && (fields.changePct ?? 0) < 0;
      const missingDepth = row.mfi == null && (row.net_flow == null || row.volume_ratio == null);
      return heavyOut || weakMfi || Boolean(fallback) || (missingDepth && (fields.changePct ?? 0) <= -2);
    });
  }, [priced, quoteSession, shariahFilter]);
  const entryRows = useMemo(() => {
    const blocked = new Set(outflowRows.map((row) => row.symbol.trim().toUpperCase()));
    return priced.filter((row) => {
      const key = row.symbol.trim().toUpperCase();
      if (blocked.has(key)) return false;
      const fields = canonicalCloseFields(quoteSession.quoteMap.get(key));
      const closedBook = !sessionLive && !closeLocked;
      if (fields.outOfBand) return false;
      if (fields.unsynced && !(closedBook && Number.isFinite(row.close_price) && row.close_price > 0)) return false;
      const close = fields.price ?? (closedBook && Number.isFinite(row.close_price) ? row.close_price : null);
      if (entryCloseConflict(row.entry_price, close, fields.changePct ?? row.change_percent)) return false;
      return true;
    });
  }, [closeLocked, outflowRows, priced, quoteSession, sessionLive]);
  const flowCandidates = useMemo<FlowCandidate[]>(
    () =>
      priced.map((row) => ({
        symbol: row.symbol,
        name: row.name,
        netFlow: row.net_flow ?? null,
        rvol: row.volume_ratio,
        capturedBuy: (row.net_flow ?? 0) >= 1_000_000,
        capturedSell: (row.net_flow ?? 0) <= -1_000_000,
      })),
    [priced],
  );
  const flowSplit = useFlowSplit(flowCandidates, true, shariahFilter);
  const accumulationKeys = useMemo(
    () => new Set(flowSplit.accumulation.map((row) => row.symbol)),
    [flowSplit.accumulation],
  );
  const visible = useMemo(() => {
    const filtered = (filter === "all" ? entryRows : entryRows.filter((row) => row.signal_kind === filter)).filter(
      (row) => passesShariahFilter(row.symbol, shariahFilter) && !accumulationKeys.has(row.symbol.trim().toUpperCase()),
    );
    const copy = [...filtered];
    copy.sort((left, right) => {
      const direction = sortDir === "asc" ? 1 : -1;
      if (sortKey === "symbol") {
        return left.symbol.localeCompare(right.symbol) * direction;
      }
      if (sortKey === "close") {
        return (left.close_price - right.close_price) * direction;
      }
      return (left.confidence_score - right.confidence_score) * direction;
    });
    return copy;
  }, [accumulationKeys, entryRows, filter, shariahFilter, sortDir, sortKey]);
  const ictHints = useMemo(() => {
    const hints = new Map<string, { unsynced?: boolean; vwap?: number | null }>();
    for (const row of visible) {
      const key = row.symbol.trim().toUpperCase();
      const fields = canonicalCloseFields(quoteSession.quoteMap.get(key));
      hints.set(key, { unsynced: fields.unsynced || fields.outOfBand, vwap: row.session_vwap ?? null });
    }
    return hints;
  }, [quoteSession, visible]);
  const ictTiming = useIctTiming(
    useMemo(() => visible.map((row) => row.symbol.trim().toUpperCase()), [visible]),
    true,
    ictHints,
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((current) => (current === "desc" ? "asc" : "desc"));
      return;
    }
    setSortKey(key);
    setSortDir(key === "symbol" ? "asc" : "desc");
  };

  const live = !closeLocked && (scanMode === "live" || sessionLive);
  const buttonName = live ? ar.recoButtonLive : ar.recoButtonEod;
  const title = closeLocked ? ar.recoTitleEod : buttonName;
  const hint = closeLocked ? ar.recoCloseLockedHint : cached && !live ? ar.recoCached : live ? ar.recoHintLive : ar.recoHintEod;
  const badge = closeLocked ? ar.recoCloseLocked : live ? ar.recoLive : sessionLabel || sessionPhaseLabel || ar.recoClosed;
  const emptyLabel = live ? ar.recoEmptyLive : ar.recoEmptyEod;
  const priceLabel = live ? ar.recoColPriceLive : ar.recoColCloseEod;
  const horizonLabel = live ? ar.recoHorizonLive : ar.recoHorizon;

  return (
    <section className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-zinc-800/80 bg-tape-panel/90 p-4 text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 flex flex-col items-center justify-center gap-4 border-b border-zinc-800 pb-4 text-center">
        <div>
          <h2 className={`flex items-center justify-center gap-2 text-xl font-bold ${live ? "text-sky-100" : "text-emerald-100"}`}>
            <span
              className={`inline-flex h-9 w-9 items-center justify-center rounded-xl ${
                live ? "bg-sky-500/20 text-sky-300" : "bg-emerald-100 text-emerald-800"
              }`}
            >
              {live ? <span aria-hidden="true">⚡</span> : <CloseRecommendationIcon className="h-5 w-5" />}
            </span>
            {title}
          </h2>
          <p className="mt-1 text-xs text-zinc-500">{hint}</p>
          <RecommendationWindowBar now={windowClock} />
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <span
            className={`rounded-xl border px-3 py-1 text-xs font-semibold ${
              live
                ? "border-sky-500/30 bg-sky-500/10 text-sky-200"
                : "border-emerald-500/20 bg-emerald-100 text-emerald-900"
            }`}
          >
            {badge}
          </span>
          <button
            type="button"
            onClick={() => {
              void load(true);
            }}
            disabled={loading || closeLocked}
            aria-busy={loading}
            aria-label={closeLocked ? ar.recoCloseLocked : buttonName}
            className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-lg transition disabled:opacity-50 ${
              live
                ? "bg-gradient-to-r from-sky-500 to-cyan-500 shadow-sky-900/30 hover:from-sky-400 hover:to-cyan-400"
                : "bg-gradient-to-r from-sky-600 to-teal-600 shadow-sky-900/20 hover:from-sky-500 hover:to-teal-500"
            }`}
          >
            {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : null}
            {loading ? ar.recoRefreshing : buttonName}
          </button>
        </div>
      </div>

      {closeLocked ? (
        <div dir="rtl" className="mb-4 min-w-0 max-w-full overflow-x-hidden rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-right">
          <p className="text-xs font-bold text-amber-100">{ar.recoCloseLocked}</p>
          <p className="mt-1 max-w-full break-words text-[11px] leading-5 text-amber-50/80">{ar.recoCloseHistorical}</p>
        </div>
      ) : null}

      {loaded ? (
        <div className="mb-4 flex flex-wrap justify-center gap-2">
          {(
            [
              ["all", ar.recoFilterAll],
              ["bounce", ar.recoFilterBounce],
              ["momentum", ar.recoFilterMomentum],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                filter === id
                  ? "border-sky-500/40 bg-sky-500/15 text-sky-300"
                  : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {late && visible.length > 0 ? (
        <p className="mb-3 text-center text-xs text-zinc-500">{ar.liveTicksUpdating}</p>
      ) : null}
      <QuoteSyncHint pending={visible.some((row) => canonicalCloseFields(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase())).unsynced)} />
      <div className="mb-4">
        <FlowSplitPanel
          reactive={flowSplit.reactive}
          accumulation={flowSplit.accumulation}
          outflow={flowSplit.outflow}
        />
      </div>
      {loading && !loaded && visible.length === 0 ? (
        <DataSkeleton kind="table" rows={5} />
      ) : error && visible.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : visible.length === 0 ? (
        <p className="py-8 text-center text-sm text-zinc-500">{emptyLabel}</p>
      ) : !live ? (
        <CloseBoards rows={visible} selected={selected?.symbol ?? null} onSelect={setSelected} timing={ictTiming} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-start">
            <thead>
              <tr className="border-b border-zinc-800 text-xs text-zinc-500">
                <SortHeader label={ar.recoColSymbol} active={sortKey === "symbol"} onClick={() => toggleSort("symbol")} />
                <th className="p-3 font-medium">{ar.tableColCompany}</th>
                <th className="p-3 font-medium">{ar.recoColSignal}</th>
                <SortHeader label={priceLabel} active={sortKey === "close"} onClick={() => toggleSort("close")} />
                <th className="p-3 font-medium">{ar.recoColEntry}</th>
                <th className="p-3 font-medium">{ar.targets}</th>
                <th className="p-3 font-medium">{ar.stopLoss}</th>
                <SortHeader
                  label={ar.recoColConfidence}
                  active={sortKey === "confidence"}
                  onClick={() => toggleSort("confidence")}
                />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-sm">
              {visible.map((row) => {
                const active = selected?.symbol === row.symbol;
                return (
                  <tr
                    key={row.symbol}
                    data-session-date={quoteLinkAttrs(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase()))["data-session-date"]}
                    data-sync-status={quoteLinkAttrs(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase()))["data-sync-status"]}
                    data-source-age={quoteLinkAttrs(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase()))["data-source-age"]}
                    className={`cursor-pointer transition-colors hover:bg-zinc-950/50 ${active ? "bg-sky-950/30" : ""}`}
                    tabIndex={0}
                    onClick={() => setSelected(row)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelected(row);
                      }
                    }}
                  >
                    <td className="p-3 font-mono text-sky-400" dir="ltr">
                      {row.symbol}
                    </td>
                    <td className="p-3 font-semibold text-zinc-100">
                      <span className="inline-flex flex-col items-start gap-1">
                        <CompanyName symbol={row.symbol} name={row.name} align="start" />
                        <FinancialGradeBadge symbol={row.symbol} />
                      </span>
                    </td>
                    <td className="p-3">
                      <PathBadge price={row.last_price ?? row.close_price} vwap={row.session_vwap} change={row.change_percent} />
                      <span
                        className={`rounded-xl border px-2 py-1 text-[11px] font-semibold ${
                          row.signal_kind === "bounce"
                            ? "border-amber-500/20 bg-amber-500/10 text-amber-300"
                            : "border-emerald-500/20 bg-emerald-500/10 text-emerald-300"
                        }`}
                      >
                        {row.signal_type}
                      </span>
                      {row.entry ? (
                        <span className="ms-2 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800">
                          {ar.recoEntryMet}
                        </span>
                      ) : null}
                      <IctTimingPill
                        result={ictTiming.get(row.symbol.trim().toUpperCase())}
                        blocker={
                          canonicalCloseFields(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase())).unsynced
                            ? "غير متزامن"
                            : null
                        }
                      />
                      <span className="ms-2 rounded-full border border-zinc-700 px-2 py-0.5 text-[10px] text-zinc-400">
                        {horizonLabel}
                      </span>
                    </td>
                    <td className="p-3 font-bold tabular-nums" dir="ltr" title={row.change_percent != null ? formatPercent(row.change_percent, 2) : undefined}>
                      {canonicalCloseFields(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase())).unsynced && (sessionLive || closeLocked || !Number.isFinite(row.close_price))
                        ? "-"
                        : formatPrice(sessionLive ? (row.last_price ?? null) : Number.isFinite(row.close_price) ? row.close_price : null)}
                      <UnsyncedPriceMark show={canonicalCloseFields(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase())).unsynced} />
                      <StaleSnapshotBadge symbol={row.symbol} />
                    </td>
                    <td
                      className="p-3 text-zinc-200 tabular-nums"
                      dir="ltr"
                      title={entryCloseConflict(row.entry_price, row.close_price, row.change_percent) ? "تعارض سعر الدخول مع الإغلاق النهائي" : undefined}
                      data-entry-conflict={entryCloseConflict(row.entry_price, row.close_price, row.change_percent) ? "1" : undefined}
                    >
                      {row.entry_price}
                    </td>
                    <td className="p-3 font-semibold num-up" dir="ltr">
                      <TargetLadder entry={row.entry_price} stop={row.stop_loss} />
                    </td>
                    <td className="p-3 font-semibold num-down" dir="ltr">
                      {row.stop_loss}
                    </td>
                    <td className="p-3 font-bold text-sky-300">{row.confidence}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {outflowRows.length > 0 ? (
        <div data-outflow-warn className="mt-5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-center">
          <p className="text-sm font-bold text-rose-100">خروج سيولة عالٍ — تحذير</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {outflowRows.map((row) => (
              <button
                key={row.symbol}
                type="button"
                onClick={() => setSelected(row)}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-rose-400/40 bg-zinc-950/50 px-3 text-xs font-semibold text-rose-50"
              >
                <span dir="ltr" className="font-mono tabular-nums">{row.symbol}</span>
                <span className="inline-flex items-center">
                  {shortCompanyName(row.name) || row.name}
                  <PureCrescent symbol={row.symbol} />
                </span>
                <span dir="ltr" className="font-mono tabular-nums">{Number.isFinite(row.close_price) ? formatPrice(row.close_price) : "—"}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {selected ? (
        <div className="mt-5 space-y-4 border-t border-zinc-800 pt-5">
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/50 p-4 text-xs text-zinc-400">
            <strong className="mb-1 block text-zinc-200">{ar.recoReason}</strong>
            {selected.reason}
          </div>
          <LiquidityRadarCard symbol={selected.symbol} symbolName={selected.name} shariahFilter={shariahFilter} />
        </div>
      ) : null}
    </section>
  );
}

function RecommendationWindowBar({ now }: { now: number }) {
  const window = recommendationWindow(new Date(now));
  const clock = formatRecommendationCountdown(window.remainingMs);
  const pill =
    window.countdownKind === "ends" ? `ينتهي ${clock}` : `التالي ${window.nextLabel} ${clock}`;
  return (
    <p dir="rtl" className="mt-2 flex max-w-full flex-nowrap items-center justify-center gap-2 overflow-hidden text-[11px] font-semibold text-zinc-300">
      <span className="whitespace-nowrap">{window.label}</span>
      <span className="rounded-full border border-zinc-700 bg-zinc-950/70 px-2 py-0.5 font-mono text-[11px] tabular-nums text-sky-100" dir="rtl">
        {pill}
      </span>
    </p>
  );
}

function TargetLadder({ entry, stop }: { entry: string; stop: string }) {
  const plan = graduatedTargets(entry, stop);
  if (!plan) return <span>—</span>;
  return (
    <span className="inline-flex flex-col gap-0.5 text-xs">
      <span className="whitespace-nowrap">
        <span className="font-normal text-zinc-500">{ar.target1}</span> {plan.t1.toFixed(2)}
      </span>
      <span className="whitespace-nowrap">
        <span className="font-normal text-zinc-500">{ar.target2}</span> {plan.t2.toFixed(2)}
      </span>
      <span className="whitespace-nowrap">
        <span className="font-normal text-zinc-500">{ar.target3}</span> {plan.t3.toFixed(2)}
      </span>
    </span>
  );
}

const CLOSE_CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[9px] leading-tight sm:text-[11px]";
const CLOSE_NUM = `${CLOSE_CELL} whitespace-nowrap font-mono tabular-nums`;

const CLOSE_COLUMNS: { id: CloseRecoSortColumn; label: string; width: string }[] = [
  { id: "name", label: ar.tableColCompany, width: "15%" },
  { id: "symbol", label: ar.recoColSymbol, width: "8%" },
  { id: "close", label: ar.recoColCloseEod, width: "13%" },
  { id: "entry", label: ar.recoColEntry, width: "12%" },
  { id: "target", label: ar.targets, width: "12%" },
  { id: "stop", label: ar.stopLoss, width: "12%" },
  { id: "confidence", label: ar.recoColConfidence, width: "10%" },
  { id: "note", label: "الإشارة", width: "18%" },
];

function CloseBoards({
  rows,
  selected,
  onSelect,
  timing,
}: {
  rows: MarketRecommendation[];
  selected: string | null;
  onSelect: (row: MarketRecommendation) => void;
  timing: Map<string, IctTimingResult>;
}) {
  const accumulation = rows.filter((row) => row.signal_type === "الأكثر تجميعاً" || row.signal_kind === "bounce");
  const liquidity = rows.filter((row) => !accumulation.includes(row));
  return (
    <div data-close-reco className="grid min-w-0 gap-5">
      {accumulation.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-3 py-3 text-center text-xs text-zinc-500">
          لا توجد أسماء في الأكثر تجميعاً لأن التدفق الخارج أو ضعف السيولة أخرج المرشحين من هذا الجانب.
        </p>
      ) : null}
      <style>{`
        [data-close-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-close-table] th, [data-close-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
        [data-close-table] th button { white-space: normal; }
      `}</style>
      <CloseBoard title="الأكثر تجميعاً" rows={accumulation} selected={selected} onSelect={onSelect} timing={timing} />
      <CloseBoard title="الأكثر سيولة عند الإغلاق" rows={liquidity} selected={selected} onSelect={onSelect} timing={timing} />
    </div>
  );
}

function CloseBoard({
  title,
  rows,
  selected,
  onSelect,
  timing,
}: {
  title: string;
  rows: MarketRecommendation[];
  selected: string | null;
  onSelect: (row: MarketRecommendation) => void;
  timing: Map<string, IctTimingResult>;
}) {
  const [sort, setSort] = useState<CloseRecoSort | null>(null);
  const ordered = useMemo(() => orderCloseRecoRows(rows, sort), [rows, sort]);
  return (
    <div className="min-w-0 max-w-full overflow-x-hidden text-center">
      <div className="mb-3 flex min-h-8 items-center justify-center gap-2">
        <h3 className="text-sm font-bold text-zinc-50">{title}</h3>
        <span className="rounded-full bg-zinc-950/70 px-2 py-0.5 font-mono text-xs tabular-nums text-zinc-300">{rows.length}</span>
      </div>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-3 py-8 text-center text-xs text-zinc-500">لا توجد أسماء في هذا الجانب</p>
      ) : (
        <table data-close-table className="w-full max-w-full table-fixed border-collapse text-center">
          <colgroup>
            {CLOSE_COLUMNS.map((column) => (
              <col key={column.id} style={{ width: column.width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {CLOSE_COLUMNS.map((column) => {
                const active = sort?.column === column.id ? sort.dir : null;
                return (
                  <th
                    key={column.id}
                    aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}
                    className="border border-zinc-600 px-0 py-1 align-middle"
                  >
                    <button
                      type="button"
                      onClick={() => setSort((current) => nextCloseRecoSort(current, column.id))}
                      className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[8px] font-bold leading-tight sm:text-[10px] ${
                        active ? "text-sky-200" : "text-zinc-300"
                      }`}
                    >
                      <span aria-hidden className="h-2 text-[8px] leading-none text-sky-300">
                        {active === "asc" ? "▲" : active === "desc" ? "▼" : ""}
                      </span>
                      <span>{column.label}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {ordered.map((row) => (
              <CloseRecoRow
                key={row.symbol}
                row={row}
                selected={selected === row.symbol}
                timing={timing.get(row.symbol.trim().toUpperCase())}
                onSelect={() => onSelect(row)}
              />
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function CloseRecoRow({
  row,
  selected,
  timing,
  onSelect,
}: {
  row: MarketRecommendation;
  selected: boolean;
  timing: IctTimingResult | undefined;
  onSelect: () => void;
}) {
  const name = shortCompanyName(row.name) || row.name;
  const change = row.change_percent != null && Number.isFinite(row.change_percent) ? row.change_percent : null;
  const conflict = entryCloseConflict(row.entry_price, row.close_price, row.change_percent);
  return (
    <tr
      data-close-row={row.symbol}
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      className={`cursor-pointer ${selected ? "bg-sky-950/40" : "bg-zinc-950/40"}`}
    >
      <td className={CLOSE_CELL}>
        <span title={row.name} className="block whitespace-normal break-words text-[9px] font-bold leading-tight text-zinc-50 sm:text-[11px]">
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
        </span>
        <FinancialGradeBadge symbol={row.symbol} />
      </td>
      <td className={CLOSE_NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={CLOSE_CELL} title={change != null ? formatPercent(change, 2) : undefined}>
        <span dir="ltr" className="whitespace-nowrap font-mono font-bold tabular-nums">
          {Number.isFinite(row.close_price) ? formatPrice(row.close_price) : "—"}
        </span>
        <StaleSnapshotBadge symbol={row.symbol} />
      </td>
      <td className={CLOSE_CELL}>
        <span
          data-entry-price
          data-entry-conflict={conflict ? "1" : undefined}
          title={conflict ? "تعارض سعر الدخول مع الإغلاق النهائي" : undefined}
          dir="ltr"
          className={`inline-block max-w-full whitespace-nowrap rounded border px-0.5 font-mono text-[8px] font-black tabular-nums leading-tight sm:text-[10px] ${conflict ? "border-amber-400/70 bg-amber-500/20 text-amber-100" : entryPriceClass}`}
        >
          {row.entry_price}
        </span>
      </td>
      <td className={`${CLOSE_NUM} num-up`} dir="ltr">
        {row.target_price}
      </td>
      <td className={`${CLOSE_NUM} num-down`} dir="ltr">
        {row.stop_loss}
      </td>
      <td className={CLOSE_NUM} dir="ltr">
        {row.confidence}
      </td>
      <td className={CLOSE_CELL}>
        <p title={row.reason} className="whitespace-normal break-words text-[8px] font-bold leading-tight text-zinc-100 sm:text-[10px]">
          {row.signal_type}
        </p>
        <PathBadge price={row.last_price ?? row.close_price} vwap={row.session_vwap} change={row.change_percent} />
        <IctTimingPill result={timing} />
      </td>
    </tr>
  );
}

function SortHeader({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <th className="p-3 font-medium">
      <button type="button" onClick={onClick} className={`hover:text-zinc-200 ${active ? "text-sky-400" : ""}`}>
        {label}
      </button>
    </th>
  );
}

export default RecommendationsCard;
