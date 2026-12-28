"use client";

import { useEffect } from "react";

import { liveFeedClientSnapshot } from "@/hooks/useLiveFeedQuotes";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";
import { isPostCloseSession, isTasiLiveSession } from "@/lib/tasiClock";
import {
  applyYahooSessionQuotes,
  buildQuoteSession,
  clearQuoteOverrides,
  clearStaleQuoteOverrides,
  subscribeWatchedQuotes,
  watchedQuoteSymbols,
  watchQuoteSymbols,
} from "@/lib/quoteSession";

const YAHOO_TIMEOUT_MS = 8_000;
const YAHOO_POLL_MS = 20_000;
const YAHOO_BATCH = 40;

function staleSymbols(): string[] {
  const feed = liveFeedClientSnapshot();
  const session = buildQuoteSession(feed);
  const watched = watchedQuoteSymbols();
  const wanted = watched.length ? watched : [...session.quoteMap.keys()];
  const stale: string[] = [];
  const closed = isPostCloseSession() || !isTasiLiveSession();
  for (const symbol of wanted) {
    const quote = session.quoteMap.get(symbol);
    if (closed || !feed.live || !quote || quote.lag || quote.feed !== "TC") stale.push(symbol);
  }
  return stale;
}

function chunkSymbols(symbols: string[]): string[][] {
  const unique = [...new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter((symbol) => /^\d{4}$/.test(symbol)))];
  const batches: string[][] = [];
  for (let index = 0; index < unique.length; index += YAHOO_BATCH) batches.push(unique.slice(index, index + YAHOO_BATCH));
  return batches;
}

async function fetchYahooBatch(symbols: string[]): Promise<void> {
  if (symbols.length === 0) return;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), YAHOO_TIMEOUT_MS);
  try {
    const response = await fetch(`/api/market/yahoo-session?symbols=${encodeURIComponent(symbols.join(","))}`, {
      cache: "no-store",
      credentials: "include",
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => null)) as { data?: unknown } | null;
    if (!response.ok || !payload || !Array.isArray(payload.data)) return;
    applyYahooSessionQuotes(
      payload.data.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const row = item as Record<string, unknown>;
        const symbol = String(row.symbol ?? "").trim().toUpperCase();
        const price = Number(row.price);
        if (!/^\d{4}$/.test(symbol) || !Number.isFinite(price) || price <= 0) return [];
        return [
          {
            symbol,
            price,
            changePct: row.changePct == null ? null : Number(row.changePct),
            prevClose: row.prevClose == null ? null : Number(row.prevClose),
            open: row.open == null ? null : Number(row.open),
            high: row.high == null ? null : Number(row.high),
            low: row.low == null ? null : Number(row.low),
            asOf: typeof row.asOf === "string" ? row.asOf : null,
            sessionDate: typeof row.sessionDate === "string" ? row.sessionDate : null,
          },
        ];
      }),
    );
  } catch {
    /* the next poll retries Yahoo without pinning a frozen TickerChart row */
  } finally {
    window.clearTimeout(timer);
  }
}

async function hydrateYahooQuotes(force = false): Promise<void> {
  if (force) clearQuoteOverrides();
  else clearStaleQuoteOverrides();
  const symbols = force ? [...new Set([...watchedQuoteSymbols(), ...staleSymbols()])] : staleSymbols();
  for (const batch of chunkSymbols(symbols)) {
    await fetchYahooBatch(batch);
  }
}

export function useYahooQuoteSync(symbols: string[] = []): void {
  const key = symbols
    .map((symbol) => symbol.trim().toUpperCase())
    .filter(Boolean)
    .sort()
    .join(",");

  useEffect(() => {
    if (key) watchQuoteSymbols(key.split(","));
    void hydrateYahooQuotes();
    const timer = window.setInterval(() => {
      void hydrateYahooQuotes();
    }, YAHOO_POLL_MS);
    const onRefresh = () => {
      void hydrateYahooQuotes(true);
    };
    const stopWatch = subscribeWatchedQuotes(() => {
      void hydrateYahooQuotes();
    });
    window.addEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    return () => {
      window.clearInterval(timer);
      stopWatch();
      window.removeEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    };
  }, [key]);
}
