"use client";

import { useEffect, useState } from "react";

import { fetchDailyBars, type DailyTurnoverBar } from "@/lib/entryReadyGate";

const TTL_MS = 15 * 60_000;
const MAX_SYMBOLS = 60;
const CONCURRENCY = 4;

const cache = new Map<string, { at: number; bars: DailyTurnoverBar[] }>();
const inflight = new Map<string, Promise<void>>();

function fresh(symbol: string, now: number): boolean {
  const hit = cache.get(symbol);
  return hit != null && now - hit.at < TTL_MS;
}

function snapshot(symbols: string[]): Map<string, DailyTurnoverBar[]> {
  const out = new Map<string, DailyTurnoverBar[]>();
  for (const symbol of symbols) {
    const hit = cache.get(symbol);
    if (hit) out.set(symbol, hit.bars);
  }
  return out;
}

function load(symbol: string): Promise<void> {
  const running = inflight.get(symbol);
  if (running) return running;
  const task = fetchDailyBars(symbol)
    .then((bars) => {
      cache.set(symbol, { at: Date.now(), bars });
    })
    .catch(() => {
      cache.set(symbol, { at: Date.now(), bars: cache.get(symbol)?.bars ?? [] });
    })
    .finally(() => {
      inflight.delete(symbol);
    });
  inflight.set(symbol, task);
  return task;
}

/** Daily bars for the radar's candidate symbols; cached across tab switches so remounts do not refetch. */
export function useVolumeRetestBars(symbolsKey: string): { bars: Map<string, DailyTurnoverBar[]>; settled: boolean } {
  const [bars, setBars] = useState<Map<string, DailyTurnoverBar[]>>(() => snapshot(symbolsKey ? symbolsKey.split(",") : []));

  useEffect(() => {
    const symbols = symbolsKey ? symbolsKey.split(",").slice(0, MAX_SYMBOLS) : [];
    let alive = true;
    setBars(snapshot(symbols));
    const now = Date.now();
    const queue = symbols.filter((symbol) => !fresh(symbol, now));
    if (queue.length === 0) return;
    const worker = async () => {
      while (alive && queue.length > 0) {
        const symbol = queue.shift();
        if (symbol) await load(symbol);
      }
    };
    void Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker)).then(() => {
      if (alive) setBars(snapshot(symbols));
    });
    return () => {
      alive = false;
    };
  }, [symbolsKey]);

  const wanted = symbolsKey ? symbolsKey.split(",").slice(0, MAX_SYMBOLS) : [];
  return { bars, settled: wanted.every((symbol) => bars.has(symbol)) };
}
