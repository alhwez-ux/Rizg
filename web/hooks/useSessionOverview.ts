"use client";

import { useEffect, useMemo, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useFlowSplit } from "@/hooks/useFlowSplit";
import { useIctTiming } from "@/hooks/useIctTiming";
import { usePullbackDip } from "@/hooks/usePullbackDip";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { useTasiIndex } from "@/hooks/useTasiIndex";
import { useTradeBurstRadar } from "@/hooks/useTradeBurstRadar";
import { apiFetch } from "@/lib/api";
import type { FlowCandidate } from "@/lib/flowSplit";
import { activeSessionDate, riyadhDateOf } from "@/lib/liquidityGuard";
import { loadVerifiedLiquidity, readLiquiditySnapshot } from "@/lib/marketLiquidity";
import { readStoredBook } from "@/lib/paperPortfolio";
import { applyPullbackLivePrice } from "@/lib/pullbackDip";
import { canonicalCloseFields, verifiedSessionDate, watchQuoteSymbols } from "@/lib/quoteSession";
import {
  collectAlertRows,
  collectReadyRows,
  collectWatchRows,
  overviewQuoteOf,
  recommendationOutflow,
  type OverviewQuote,
} from "@/lib/sessionOverview";
import { sessionPollMs } from "@/lib/sessionPoll";
import type { ShariahFilter } from "@/lib/shariah";
import { fetchTickChartStatus, type TickChartStatus } from "@/lib/tickchartStatus";
import {
  fetchMarketRecommendations,
  recommendationResolved,
  type MarketRecommendation,
} from "@/lib/recommendations";

function tapeBehind(status: TickChartStatus | null, sessionDate: string): boolean {
  if (!status) return false;
  const historyDay = status.history_day && /^\d{4}-\d{2}-\d{2}$/.test(status.history_day) ? status.history_day : null;
  const syncDay = riyadhDateOf(status.last_sync_at);
  if (status.quote_mode === "last_close" && sessionDate >= activeSessionDate()) return true;
  if (historyDay && historyDay < sessionDate) return true;
  if (syncDay && syncDay < sessionDate) return true;
  return false;
}

export function useSessionOverview(enabled: boolean, shariahFilter: ShariahFilter, trackedSymbols: readonly string[]) {
  const session = useQuoteSession();
  const tasi = useTasiIndex();
  const { isConnected } = useConnectionGuard();
  const bursts = useTradeBurstRadar(enabled, shariahFilter);
  const pullbacks = usePullbackDip(enabled);
  const [recommendations, setRecommendations] = useState<MarketRecommendation[]>([]);
  const [recoLoading, setRecoLoading] = useState(false);
  const [status, setStatus] = useState<TickChartStatus | null>(null);
  const [liquidity, setLiquidity] = useState<number | null>(() => readLiquiditySnapshot());

  useEffect(() => {
    if (!enabled || !isConnected) return;
    let alive = true;
    const pull = async () => {
      try {
        const result = await fetchMarketRecommendations();
        if (!alive) return;
        setRecommendations(result.data.filter((row) => !recommendationResolved(row)));
      } catch {
        if (!alive) return;
      } finally {
        if (alive) setRecoLoading(false);
      }
    };
    setRecoLoading(true);
    void pull();
    let timer = 0;
    const arm = () => {
      timer = window.setTimeout(() => {
        void pull();
        arm();
      }, sessionPollMs(12_000));
    };
    arm();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled, isConnected]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const pull = async () => {
      const next = await fetchTickChartStatus();
      if (alive && next) setStatus(next);
      try {
        const response = await apiFetch("/api/v1/tickchart/market", { timeoutMs: 20_000 });
        const payload = response.ok ? await response.json().catch(() => null) : null;
        const guard = await loadVerifiedLiquidity(payload);
        if (alive && guard.verified) setLiquidity(guard.verified.value);
        else if (alive) setLiquidity(readLiquiditySnapshot());
      } catch {
        if (alive) setLiquidity(readLiquiditySnapshot());
      }
    };
    void pull();
    let timer = 0;
    const arm = () => {
      timer = window.setTimeout(() => {
        void pull();
        arm();
      }, sessionPollMs(15_000));
    };
    arm();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled]);

  const quotes = useMemo(() => {
    const map = new Map<string, OverviewQuote>();
    for (const [symbol, quote] of session.quoteMap) {
      map.set(symbol, overviewQuoteOf(quote, canonicalCloseFields(quote)));
    }
    return map;
  }, [session.quoteMap]);

  const pricedPullbacks = useMemo(
    () =>
      pullbacks.rows.map((row) => {
        const quote = quotes.get(row.symbol);
        return applyPullbackLivePrice(row, quote?.price);
      }),
    [pullbacks.rows, quotes],
  );

  const outflowReco = useMemo(() => {
    const blocked = new Set<string>();
    for (const row of recommendations) {
      const symbol = row.symbol.trim().toUpperCase();
      const quote = quotes.get(symbol);
      if (recommendationOutflow(row, quote?.changePct ?? row.change_percent ?? null)) blocked.add(symbol);
    }
    return blocked;
  }, [quotes, recommendations]);

  const flowCandidates = useMemo<FlowCandidate[]>(
    () =>
      recommendations.map((row) => ({
        symbol: row.symbol,
        name: row.name,
        netFlow: row.net_flow ?? null,
        rvol: row.volume_ratio,
        capturedBuy: (row.net_flow ?? 0) >= 1_000_000,
        capturedSell: (row.net_flow ?? 0) <= -1_000_000,
      })),
    [recommendations],
  );
  const flow = useFlowSplit(flowCandidates, enabled, shariahFilter);

  const distributive = useMemo(() => {
    const set = new Set<string>();
    for (const row of bursts.rows) {
      if (row.klass === "distributive") set.add(row.symbol);
    }
    return set;
  }, [bursts.rows]);

  const accumulationKeys = useMemo(() => new Set(flow.accumulation.map((row) => row.symbol)), [flow.accumulation]);

  const ready = useMemo(
    () =>
      collectReadyRows({
        bursts: bursts.rows,
        pullbacks: pricedPullbacks,
        recommendations,
        quotes,
        accumulation: accumulationKeys,
        outflow: outflowReco,
        distributive,
        filter: shariahFilter,
      }),
    [accumulationKeys, bursts.rows, distributive, outflowReco, pricedPullbacks, quotes, recommendations, shariahFilter],
  );

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of bursts.rows) map.set(row.symbol, row.name);
    for (const row of pricedPullbacks) map.set(row.symbol, row.name);
    for (const row of recommendations) map.set(row.symbol.trim().toUpperCase(), row.name);
    for (const row of flow.rows) map.set(row.symbol, row.name);
    return map;
  }, [bursts.rows, flow.rows, pricedPullbacks, recommendations]);

  const ictSymbols = useMemo(() => {
    const set = new Set<string>();
    for (const row of ready) set.add(row.symbol);
    for (const row of flow.accumulation) set.add(row.symbol);
    for (const row of pricedPullbacks) set.add(row.symbol);
    return [...set];
  }, [flow.accumulation, pricedPullbacks, ready]);

  const ictHints = useMemo(() => {
    const hints = new Map<string, { unsynced?: boolean; vwap?: number | null }>();
    for (const row of bursts.rows) hints.set(row.symbol, { unsynced: row.unsynced, vwap: row.vwapProxy });
    for (const symbol of ictSymbols) {
      const quote = quotes.get(symbol);
      const prior = hints.get(symbol);
      hints.set(symbol, { unsynced: prior?.unsynced || quote?.unsynced, vwap: prior?.vwap ?? null });
    }
    return hints;
  }, [bursts.rows, ictSymbols, quotes]);

  const ict = useIctTiming(ictSymbols, enabled, ictHints);

  useEffect(() => {
    if (!enabled) return;
    const symbols = new Set(ictSymbols);
    for (const row of bursts.rows) symbols.add(row.symbol);
    for (const row of pricedPullbacks) symbols.add(row.symbol);
    for (const row of recommendations) symbols.add(row.symbol.trim().toUpperCase());
    if (symbols.size === 0) return;
    watchQuoteSymbols([...symbols]);
  }, [bursts.rows, enabled, ictSymbols, pricedPullbacks, recommendations]);

  const readyKeys = useMemo(() => new Set(ready.map((row) => row.symbol)), [ready]);
  const watch = useMemo(
    () =>
      collectWatchRows({
        accumulation: flow.accumulation,
        pullbacks: pricedPullbacks,
        ict,
        quotes,
        ready: readyKeys,
        names,
        filter: shariahFilter,
      }),
    [flow.accumulation, ict, names, pricedPullbacks, quotes, readyKeys, shariahFilter],
  );

  const tracked = useMemo(() => {
    const set = new Set(trackedSymbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean));
    if (typeof window !== "undefined") {
      for (const position of readStoredBook().positions) set.add(position.symbol.trim().toUpperCase());
    }
    return set;
  }, [trackedSymbols]);

  const alerts = useMemo(
    () =>
      collectAlertRows({
        bursts: bursts.rows,
        outflow: flow.outflow,
        quotes,
        tracked,
        filter: shariahFilter,
      }),
    [bursts.rows, flow.outflow, quotes, shariahFilter, tracked],
  );

  const sessionDate = verifiedSessionDate(session);
  return {
    tasi: tasi.quote,
    liquidity,
    sessionDate,
    tapeLate: tapeBehind(status, sessionDate),
    ready,
    watch,
    alerts,
    ict,
    loading: enabled && (bursts.loading || pullbacks.loading || recoLoading) && ready.length === 0 && watch.length === 0,
    error: bursts.error || pullbacks.error,
  };
}
