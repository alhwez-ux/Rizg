"use client";

import { useEffect, useMemo, useState } from "react";

import { fetchDailySeries, type DailySeries } from "@/lib/dailySeries";
import { fetchIntradayBars, type IntradayBar, type LeaderInterval } from "@/lib/leaderPreset";
import {
  dailyBarsToValley,
  detectRisingValleys,
  inTasiCashSession,
  intradayBarsToValley,
  RV3_MIN_DAILY,
  RV3_MIN_INTRADAY,
  type RisingValleySetup,
  type RisingValleyTimeframe,
} from "@/lib/risingValleys";

const MAX_SYMBOLS = 60;
const CONCURRENCY = 4;

export interface RisingValleyBook {
  setups: Map<string, RisingValleySetup>;
  insufficient: boolean;
  settled: boolean;
  sourceNote: string;
}

function snapshotDaily(symbol: string, series: DailySeries | undefined, allowConfirm: boolean): RisingValleySetup | null {
  if (!series || series.bars.length < RV3_MIN_DAILY) return null;
  return detectRisingValleys(dailyBarsToValley(series.bars), { minBars: RV3_MIN_DAILY, allowConfirm });
}

function snapshotIntraday(bars: IntradayBar[] | undefined, allowConfirm: boolean): RisingValleySetup | null {
  if (!bars) return null;
  const session = bars.filter((bar) => inTasiCashSession(bar.at));
  if (session.length < RV3_MIN_INTRADAY) return null;
  return detectRisingValleys(intradayBarsToValley(session), { minBars: RV3_MIN_INTRADAY, allowConfirm });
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

/** Daily TickChart/Yahoo series by default; 15m/30m Yahoo candles when the لحظي toggle is on. */
export function useRisingValleys(
  symbolsKey: string,
  timeframe: RisingValleyTimeframe,
  interval: LeaderInterval,
  allowConfirm: boolean,
): RisingValleyBook {
  const symbols = useMemo(
    () => (symbolsKey ? symbolsKey.split(",").filter(Boolean).slice(0, MAX_SYMBOLS) : []),
    [symbolsKey],
  );
  const [daily, setDaily] = useState<Map<string, DailySeries>>(new Map());
  const [intraday, setIntraday] = useState<Map<string, IntradayBar[]>>(new Map());
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    let alive = true;
    setSettled(symbols.length === 0);
    if (symbols.length === 0) {
      setDaily(new Map());
      setIntraday(new Map());
      return;
    }
    const load = async () => {
      if (timeframe === "daily") {
        const next = new Map<string, DailySeries>();
        await pool(symbols, async (symbol) => {
          next.set(symbol, await fetchDailySeries(symbol));
        });
        if (!alive) return;
        setDaily(next);
      } else {
        const next = new Map<string, IntradayBar[]>();
        await pool(symbols, async (symbol) => {
          next.set(symbol, await fetchIntradayBars(symbol, interval));
        });
        if (!alive) return;
        setIntraday(next);
      }
      if (alive) setSettled(true);
    };
    void load();
    return () => {
      alive = false;
    };
  }, [symbols, timeframe, interval]);

  return useMemo(() => {
    const setups = new Map<string, RisingValleySetup>();
    let short = 0;
    let yahoo = 0;
    for (const symbol of symbols) {
      if (timeframe === "daily") {
        const series = daily.get(symbol);
        if (!series || series.bars.length < RV3_MIN_DAILY) {
          short += 1;
          continue;
        }
        if (series.source === "yahoo" || series.source === "merged") yahoo += 1;
        const setup = snapshotDaily(symbol, series, allowConfirm);
        if (setup) setups.set(symbol, setup);
      } else {
        const bars = (intraday.get(symbol) ?? []).filter((bar) => inTasiCashSession(bar.at));
        if (bars.length < RV3_MIN_INTRADAY) {
          short += 1;
          continue;
        }
        const setup = snapshotIntraday(intraday.get(symbol), allowConfirm);
        if (setup) setups.set(symbol, setup);
      }
    }
    const insufficient = settled && symbols.length > 0 && short === symbols.length;
    const sourceNote =
      timeframe === "daily"
        ? yahoo > 0
          ? "المصدر: تيكرتشارت مع احتياطي ياهو .SR"
          : "المصدر: تيكرتشارت"
        : `المصدر: شموع ${interval}`;
    return { setups, insufficient, settled, sourceNote };
  }, [symbols, timeframe, interval, daily, intraday, settled, allowConfirm]);
}
