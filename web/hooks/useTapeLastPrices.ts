"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { apiFetch } from "@/lib/api";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { sessionPollMs } from "@/lib/sessionPoll";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";

const radarPrices = new Map<string, number>();
const tapeChanges = new Map<string, number>();
const radarListeners = new Set<() => void>();

export function publishRadarShownPrice(symbol: string, price: number | null | undefined) {
  const key = symbol.trim().toUpperCase();
  if (!key || price == null || !Number.isFinite(price) || price <= 0) return;
  if (radarPrices.get(key) === price) return;
  radarPrices.set(key, price);
  radarListeners.forEach((listener) => listener());
}

export function radarShownPrice(symbol: string): number | undefined {
  return radarPrices.get(symbol.trim().toUpperCase());
}

export function tapeShownChange(symbol: string): number | undefined {
  return tapeChanges.get(symbol.trim().toUpperCase());
}

export function clearRadarShownPrice(symbol: string) {
  const key = symbol.trim().toUpperCase();
  if (!radarPrices.delete(key)) return;
  radarListeners.forEach((listener) => listener());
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
  const [live, setLive] = useState<Map<string, number>>(new Map());
  const [radarTick, setRadarTick] = useState(0);
  const wantedRef = useRef(wanted);
  wantedRef.current = wanted;
  const { isConnected } = useConnectionGuard();

  useEffect(() => {
    if (!isConnected || wanted.size === 0) return;
    let stopped = false;
    const load = async () => {
      try {
        const bridge = await fetch("/api/live-feed", { cache: "no-store", credentials: "include" });
        const liveFeed = bridge.ok ? ((await bridge.json().catch(() => null)) as { live?: boolean; stocks?: unknown } | null) : null;
        if (liveFeed?.live && Array.isArray(liveFeed.stocks) && !stopped) {
          const batch = new Map<string, number>();
          for (const item of liveFeed.stocks) {
            if (!item || typeof item !== "object") continue;
            const row = item as { symbol?: unknown; price?: unknown; changePct?: unknown };
            const symbol = String(row.symbol || "").trim().toUpperCase();
            const price = Number(row.price);
            if (!wantedRef.current.has(symbol) || !Number.isFinite(price) || price <= 0) continue;
            batch.set(symbol, price);
            const change = Number(row.changePct);
            if (Number.isFinite(change)) tapeChanges.set(symbol, change);
          }
          if (batch.size > 0) {
            setLive((prev) => {
              const next = new Map(prev);
              for (const [symbol, price] of batch) {
                if (!radarPrices.has(symbol)) next.set(symbol, price);
              }
              return next;
            });
            return;
          }
        }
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
          batch.set(symbol, price);
          const change = Number(row.price_change_pct);
          if (Number.isFinite(change)) tapeChanges.set(symbol, change);
        }
        if (batch.size === 0) return;
        setLive((prev) => {
          const next = new Map(prev);
          for (const [symbol, price] of batch) {
            if (!radarPrices.has(symbol)) next.set(symbol, price);
          }
          return next;
        });
      } catch {
        // The next tape poll retries. Radar cards publish the same shown price while open.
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
    const listener = () => setRadarTick((value) => value + 1);
    radarListeners.add(listener);
    return () => {
      radarListeners.delete(listener);
    };
  }, []);

  return useMemo(() => {
    const next = new Map(live);
    for (const symbol of wanted) {
      const radar = radarPrices.get(symbol);
      if (radar != null) next.set(symbol, radar);
    }
    return next;
  }, [live, radarTick, wanted]);
}
