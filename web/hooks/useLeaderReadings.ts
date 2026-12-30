"use client";

import { useEffect, useState } from "react";

import { fetchIntradayBars, type IntradayBar, type LeaderInterval } from "@/lib/leaderPreset";

const CONCURRENCY = 4;
const REFRESH_MS = 5 * 60_000;

/** Intraday bars for the scalp radar's names; loaded only while the leader preset is on. */
export function useLeaderBars(symbolsKey: string, interval: LeaderInterval, enabled: boolean): ReadonlyMap<string, IntradayBar[]> {
  const [bars, setBars] = useState<ReadonlyMap<string, IntradayBar[]>>(() => new Map());

  useEffect(() => {
    if (!enabled || !symbolsKey) return;
    let alive = true;
    let timer = 0;
    const symbols = symbolsKey.split(",");
    const pull = async () => {
      const next = new Map<string, IntradayBar[]>();
      const queue = [...symbols];
      const worker = async () => {
        while (alive && queue.length) {
          const symbol = queue.shift();
          if (!symbol) continue;
          try {
            const bars = await fetchIntradayBars(symbol, interval);
            next.set(symbol, Array.isArray(bars) ? bars : []);
          } catch {
            next.set(symbol, []);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
      if (!alive) return;
      setBars(next);
      timer = window.setTimeout(() => void pull(), REFRESH_MS);
    };
    void pull();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled, interval, symbolsKey]);

  return bars;
}
