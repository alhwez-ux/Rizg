"use client";

import { useEffect, useMemo, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import {
  buildCandleRadarRows,
  candleRadarCandidates,
  DEFAULT_CANDLE_LOOKBACK,
  loadCandleSeries,
  type CandleLookbackId,
  type CandleRadarRow,
} from "@/lib/candleRadar";
import type { OhlcBar } from "@/lib/dailySeries";
import { watchQuoteSymbols } from "@/lib/quoteSession";
import type { ShariahFilter } from "@/lib/shariah";

/** Daily candle scan from TickChart history + canonical quoteMap. Runs only while the tab is open. */
export function useCandleRadar(
  enabled: boolean,
  shariahFilter: ShariahFilter,
  lookback: CandleLookbackId = DEFAULT_CANDLE_LOOKBACK,
) {
  const session = useQuoteSession();
  const feed = useLiveFeedQuotes();
  const { isConnected } = useConnectionGuard();
  const [series, setSeries] = useState<Map<string, OhlcBar[]>>(new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const candidates = useMemo(
    () => (enabled ? candleRadarCandidates(session, shariahFilter) : []),
    [enabled, session, shariahFilter],
  );
  const symbolsKey = candidates.map((quote) => quote.symbol).join(",");

  useEffect(() => {
    if (!enabled || !isConnected) {
      setLoading(false);
      return;
    }
    if (!symbolsKey) {
      setSeries(new Map());
      setLoading(false);
      return;
    }
    const wanted = symbolsKey.split(",");
    watchQuoteSymbols(wanted);
    let alive = true;
    setLoading(true);
    void loadCandleSeries(wanted)
      .then((next) => {
        if (!alive) return;
        setSeries(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "تعذر جلب شموع تكرتشارت");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [enabled, isConnected, symbolsKey]);

  const rows = useMemo<CandleRadarRow[]>(() => {
    if (!enabled || series.size === 0) return [];
    return buildCandleRadarRows(session, feed.stocks, series, shariahFilter, lookback);
  }, [enabled, feed.stocks, lookback, series, session, shariahFilter]);

  return { rows, loading, error, session };
}
