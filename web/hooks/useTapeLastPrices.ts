"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { apiFetch } from "@/lib/api";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { liveFeedClientSnapshot, subscribeLiveFeedClient } from "@/hooks/useLiveFeedQuotes";
import { useYahooQuoteSync } from "@/hooks/useYahooQuoteSync";
import { sessionPollMs } from "@/lib/sessionPoll";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";
import { isPostCloseSession } from "@/lib/tasiClock";
import { buildQuoteSession, canonicalCloseFields, rememberExternalQuote, subscribeYahooQuotes, watchQuoteSymbols } from "@/lib/quoteSession";

const radarPrices = new Map<string, number>();
const tapeChanges = new Map<string, number>();
const radarListeners = new Set<() => void>();

export function publishRadarShownPrice(symbol: string, price: number | null | undefined) {
  const key = symbol.trim().toUpperCase();
  if (!key || price == null || !Number.isFinite(price) || price <= 0) return;
  if (radarPrices.get(key) === price) return;
  radarPrices.set(key, price);
  rememberExternalQuote(key, price, "radar");
  radarListeners.forEach((listener) => listener());
}

export function radarShownPrice(symbol: string): number | undefined {
  return radarPrices.get(symbol.trim().toUpperCase());
}

export function tapeShownChange(symbol: string): number | undefined {
  const ticker = symbol.trim().toUpperCase();
  const fields = canonicalCloseFields(buildQuoteSession(liveFeedClientSnapshot()).quoteMap.get(ticker));
  if (fields.changePct != null && Number.isFinite(fields.changePct)) return fields.changePct;
  if (isPostCloseSession()) return undefined;
  return tapeChanges.get(ticker);
}

export function clearRadarShownPrice(symbol: string) {
  const key = symbol.trim().toUpperCase();
  if (!radarPrices.delete(key)) return;
  radarListeners.forEach((listener) => listener());
}

function pricesFromSession(wanted: Set<string>): Map<string, number> {
  const session = buildQuoteSession(liveFeedClientSnapshot());
  const next = new Map<string, number>();
  for (const symbol of wanted) {
    const price = canonicalCloseFields(session.quoteMap.get(symbol)).price;
    if (price != null && price > 0) next.set(symbol, price);
  }
  return next;
}

export function useTapeLastPrices(symbols: string[]): Map<string, number> {
  const wantedKey = useMemo(
    () =>
      [
        ...new Set(
          symbols
            .map((symbol) => symbol.trim().toUpperCase())
            .filter(Boolean)
            .sort(),
        ),
      ].join(","),
    [symbols],
  );
  const wanted = useMemo(
    () => new Set(wantedKey ? wantedKey.split(",") : []),
    [wantedKey],
  );
  const [tape, setTape] = useState<Map<string, number>>(new Map());
  const [tick, setTick] = useState(0);
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;
  const { isConnected } = useConnectionGuard();
  useYahooQuoteSync();

  useEffect(() => subscribeLiveFeedClient(() => setTick((value) => value + 1)), []);
  useEffect(() => subscribeYahooQuotes(() => setTick((value) => value + 1)), []);
  useEffect(() => {
    if (wantedKey) watchQuoteSymbols(wantedKey.split(","));
  }, [wantedKey]);

  useEffect(() => {
    if (!isConnected || wanted.size === 0) return;
    let stopped = false;
    const load = async () => {
      const session = buildQuoteSession(liveFeedClientSnapshot());
      const missing = [...wantedRef.current].filter((symbol) => !session.quoteMap.get(symbol)?.price);
      if (missing.length === 0) return;
      try {
        const response = await apiFetch("/api/v1/tickchart/tape", { timeoutMs: 20_000 });
        const payload = (await response.json().catch(() => null)) as { data?: unknown } | null;
        if (!response.ok || !payload || !Array.isArray(payload.data) || stopped) return;
        const batch = new Map<string, number>();
        for (const item of payload.data) {
          if (!item || typeof item !== "object") continue;
          const row = item as { symbol?: unknown; last_price?: unknown; price?: unknown; price_change_pct?: unknown };
          const symbol = String(row.symbol || "").trim().toUpperCase();
          const price = Number(row.last_price ?? row.price);
          if (!wantedRef.current.has(symbol) || !Number.isFinite(price) || price <= 0) continue;
          if (session.quoteMap.get(symbol)?.source === "live") continue;
          batch.set(symbol, price);
          rememberExternalQuote(symbol, price, "tape");
          const change = Number(row.price_change_pct);
          if (Number.isFinite(change)) tapeChanges.set(symbol, change);
        }
        if (batch.size === 0) return;
        setTape((prev) => {
          const next = new Map(prev);
          for (const [symbol, price] of batch) next.set(symbol, price);
          return next;
        });
      } catch {
        // The next tape poll retries. Canonical last-valid quotes stay on screen.
      }
    };
    void load();
    let timer = 0;
    const arm = () => {
      timer = window.setTimeout(() => {
        void load();
        arm();
      }, sessionPollMs(20_000));
    };
    arm();
    const onRefresh = () => {
      void load();
    };
    window.addEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      window.removeEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    };
  }, [isConnected, wanted]);

  useEffect(() => {
    const listener = () => setTick((value) => value + 1);
    radarListeners.add(listener);
    return () => {
      radarListeners.delete(listener);
    };
  }, []);

  return useMemo(() => {
    const next = pricesFromSession(wanted);
    const closed = isPostCloseSession();
    for (const symbol of wanted) {
      if (next.has(symbol)) continue;
      if (closed) continue;
      const tapePrice = tape.get(symbol);
      if (tapePrice != null) {
        next.set(symbol, tapePrice);
        continue;
      }
      const radar = radarPrices.get(symbol);
      if (radar != null) next.set(symbol, radar);
    }
    return next;
  }, [tape, tick, wanted]);
}
