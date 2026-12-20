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
      if (!alive) return;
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
