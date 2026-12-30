"use client";

import { useEffect, useMemo, useState } from "react";

import { fetchDailySeries, type DailySeries } from "@/lib/dailySeries";
import {
  dailyBarsToKell,
  KELL_MIN_BARS,
  kellSourceNote,
  readOliverKell,
  type KellReading,
} from "@/lib/oliverKell";

const MAX_SYMBOLS = 60;
const CONCURRENCY = 4;

export interface KellBook {
  readings: Map<string, KellReading>;
  insufficient: Map<string, string>;
  settled: boolean;
}

async function pool<T>(items: T[], worker: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const run = async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (item !== undefined) await worker(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, run));
}

function readingOf(series: DailySeries | undefined): KellReading | null {
  if (!series || !Array.isArray(series.bars) || series.bars.length < KELL_MIN_BARS) return null;
  try {
    return readOliverKell(dailyBarsToKell(series.bars), kellSourceNote(series.source));
  } catch {
    return null;
  }
}

/** Shared TickChart daily series, loaded only while the Kell mode is open. Yahoo live quotes stay off. */
export function useOliverKell(symbolsKey: string, enabled: boolean): KellBook {
  const symbols = useMemo(
    () => (symbolsKey ? symbolsKey.split(",").filter(Boolean).slice(0, MAX_SYMBOLS) : []),
    [symbolsKey],
  );
  const [series, setSeries] = useState<Map<string, DailySeries>>(new Map());
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (!enabled) {
      setSettled(false);
      return;
    }
    let alive = true;
    setSettled(symbols.length === 0);
    if (symbols.length === 0) {
      setSeries(new Map());
      return;
    }
    const load = async () => {
      const next = new Map<string, DailySeries>();
      await pool(symbols, async (symbol) => {
        try {
          const daily = await fetchDailySeries(symbol);
          next.set(symbol, daily && Array.isArray(daily.bars) ? daily : { bars: [], source: "none", lastDate: null });
        } catch {
          next.set(symbol, { bars: [], source: "none", lastDate: null });
        }
        if (alive) setSeries(new Map(next));
      });
      if (!alive) return;
      setSeries(next);
      setSettled(true);
    };
    void load();
    return () => {
      alive = false;
    };
  }, [enabled, symbols]);

  return useMemo(() => {
    const readings = new Map<string, KellReading>();
    const insufficient = new Map<string, string>();
    if (!enabled) return { readings, insufficient, settled: false };
    for (const symbol of symbols) {
      const daily = series.get(symbol);
      const reading = readingOf(daily);
      if (reading) readings.set(symbol, reading);
      else insufficient.set(symbol, `${daily?.bars.length ?? 0}/${KELL_MIN_BARS}`);
    }
    return { readings, insufficient, settled };
  }, [enabled, series, settled, symbols]);
}
