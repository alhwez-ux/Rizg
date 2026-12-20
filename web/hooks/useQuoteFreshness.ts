"use client";

import { useEffect, useState } from "react";

import { useTasiIndex } from "@/hooks/useTasiIndex";
import { fetchTickChartStatus } from "@/lib/tickchartStatus";
import { isTasiTradingHours, stocksPayloadFresh, tasiAlertsAllowed, type TasiQuoteKind } from "@/lib/tasiQuoteSource";

export function useQuoteFreshness() {
  const index = useTasiIndex();
  const [stocksFresh, setStocksFresh] = useState(false);
  const [stocksStamp, setStocksStamp] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const status = await fetchTickChartStatus();
      const bridge = await fetch("/api/live-feed", { cache: "no-store", credentials: "include" }).catch(() => null);
      const liveFeed = bridge?.ok ? ((await bridge.json().catch(() => null)) as { live?: boolean; receivedAt?: string; stocks?: unknown[] } | null) : null;
      if (!alive) return;
      if (liveFeed?.live && Array.isArray(liveFeed.stocks) && liveFeed.stocks.length > 0) {
        setStocksStamp(liveFeed.receivedAt ?? null);
        setStocksFresh(true);
        return;
      }
      setStocksStamp(status?.last_sync_at ?? null);
      setStocksFresh(stocksPayloadFresh(status));
    };
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 4_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const trading = isTasiTradingHours();
  const tasiLive = tasiAlertsAllowed(index.source);
  const quotesStale = trading && (!tasiLive || !stocksFresh);
  return {
    ...index,
    stocksFresh,
    stocksStamp,
    tasiLive,
    quotesStale,
    alertsAllowed: tasiLive,
    provisional: trading && !stocksFresh,
    source: index.source as TasiQuoteKind,
  };
}
