"use client";

import { useEffect, useMemo, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { watchQuoteSymbols } from "@/lib/quoteSession";
import { sessionPollMs } from "@/lib/sessionPoll";
import type { ShariahFilter } from "@/lib/shariah";
import {
  buildTradeBurstRows,
  fetchTapeEnrichment,
  loadVolumeAverages,
  preliminaryBurstSymbols,
  scanIsLive,
  type TapeEnrichment,
  type TradeBurstRow,
} from "@/lib/tradeBurstRadar";

const POLL_MS = 12_000;

export function useTradeBurstRadar(enabled: boolean, shariahFilter: ShariahFilter) {
  const session = useQuoteSession();
  const feed = useLiveFeedQuotes();
  const { isConnected } = useConnectionGuard();
  const [enrich, setEnrich] = useState<Map<string, TapeEnrichment>>(new Map());
  const [averages, setAverages] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !isConnected) {
      setLoading(false);
      return;
    }
    let alive = true;
    const pull = async () => {
      try {
        const tape = await fetchTapeEnrichment();
        if (!alive) return;
        setEnrich(tape);
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "تعذر جلب شريط الصفقات");
      } finally {
        if (alive) setLoading(false);
      }
    };
    void pull();
    let timer = 0;
    const arm = () => {
      timer = window.setTimeout(() => {
        void pull();
        arm();
      }, sessionPollMs(POLL_MS));
    };
    arm();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled, isConnected]);

  const symbols = useMemo(
    () => preliminaryBurstSymbols(session, feed.stocks, enrich, shariahFilter),
    [enrich, feed.stocks, session, shariahFilter],
  );
  const symbolsKey = symbols.join(",");

  useEffect(() => {
    if (!enabled || !symbolsKey) return;
    const wanted = symbolsKey.split(",");
    watchQuoteSymbols(wanted);
    let alive = true;
    void loadVolumeAverages(wanted, session.sessionDate).then((next) => {
      if (alive) setAverages(next);
    });
    return () => {
      alive = false;
    };
  }, [enabled, session.sessionDate, symbolsKey]);

  const rows: TradeBurstRow[] = useMemo(() => {
    if (!enabled) return [];
    return buildTradeBurstRows(session, feed.stocks, enrich, averages, shariahFilter);
  }, [averages, enabled, enrich, feed.stocks, session, shariahFilter]);

  return {
    rows,
    loading: enabled && loading && rows.length === 0,
    error,
    live: feed.live && scanIsLive(),
    asOf: session.asOf,
  };
}
