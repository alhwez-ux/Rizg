"use client";

import { useEffect, useState } from "react";

import { useTasiIndex } from "@/hooks/useTasiIndex";
import { fetchTickChartStatus } from "@/lib/tickchartStatus";
import { liveFeedCoverageIncomplete, liveFeedExpectedCount, tickerchartAlertsAllowed, type LiveFeedFidelity } from "@/lib/alertGate";
import { isTasiTradingHours, stocksPayloadFresh, tasiAlertsAllowed, type TasiQuoteKind } from "@/lib/tasiQuoteSource";

export function useQuoteFreshness() {
  const index = useTasiIndex();
  const [stocksFresh, setStocksFresh] = useState(false);
  const [stocksStamp, setStocksStamp] = useState<string | null>(null);
  const [fidelity, setFidelity] = useState<LiveFeedFidelity>("watch");
  const [coverageIncomplete, setCoverageIncomplete] = useState(false);
  const [coverageCount, setCoverageCount] = useState<number | null>(null);
  const [expectedCount, setExpectedCount] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const status = await fetchTickChartStatus();
      const bridge = await fetch("/api/live-feed", { cache: "no-store", credentials: "include" }).catch(() => null);
      const liveFeed = bridge?.ok
        ? ((await bridge.json().catch(() => null)) as {
            live?: boolean;
            receivedAt?: string;
            stocks?: unknown[];
            stockCount?: number;
            expectedCount?: number | null;
            fidelity?: LiveFeedFidelity;
            incomplete?: boolean;
            tasi?: { advances?: number | null; declines?: number | null; unchanged?: number | null };
          } | null)
        : null;
      if (!alive) return;
      if (liveFeed?.live && Array.isArray(liveFeed.stocks) && liveFeed.stocks.length > 0) {
        const count = typeof liveFeed.stockCount === "number" ? liveFeed.stockCount : liveFeed.stocks.length;
        const expected = liveFeedExpectedCount({
          expectedCount: liveFeed.expectedCount,
          advances: liveFeed.tasi?.advances,
          declines: liveFeed.tasi?.declines,
          unchanged: liveFeed.tasi?.unchanged,
        });
        setStocksStamp(liveFeed.receivedAt ?? null);
        setStocksFresh(true);
        setFidelity(liveFeed.fidelity === "trades" || liveFeed.fidelity === "depth" ? liveFeed.fidelity : "watch");
        setCoverageCount(count);
        setExpectedCount(expected);
        setCoverageIncomplete(liveFeed.incomplete === true || liveFeedCoverageIncomplete(count, expected));
        return;
      }
      setStocksStamp(status?.last_sync_at ?? null);
      setStocksFresh(stocksPayloadFresh(status));
      setFidelity("watch");
      setCoverageIncomplete(false);
      setCoverageCount(null);
      setExpectedCount(null);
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
  const tickerchartLive = tickerchartAlertsAllowed({ feed: index.feed, receivedAt: index.receivedAt });
  const quotesStale = trading && (!tasiLive || !stocksFresh);
  return {
    ...index,
    stocksFresh,
    stocksStamp,
    tasiLive,
    quotesStale,
    alertsAllowed: tickerchartLive,
    provisional: trading && !stocksFresh,
    source: index.source as TasiQuoteKind,
    fidelity,
    coverageIncomplete,
    coverageCount,
    expectedCount,
  };
}
