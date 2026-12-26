"use client";

import { useEffect, useMemo, useState } from "react";

import { fetchDailySeries, type DailySeries } from "@/lib/dailySeries";
import { fetchIntradayBars, type IntradayBar, type LeaderInterval } from "@/lib/leaderPreset";
import {
  dailyBarsToValley,
  diagnoseRisingValleys,
  inTasiCashSession,
  intradayBarsToValley,
  RV3_MIN_DAILY,
  RV3_MIN_INTRADAY,
  type RisingValleyDiagnosis,
  type RisingValleySetup,
  type RisingValleyTimeframe,
} from "@/lib/risingValleys";

const MAX_SYMBOLS = 60;
const CONCURRENCY = 4;

export interface RisingValleyBook {
  setups: Map<string, RisingValleySetup>;
  diagnoses: Map<string, RisingValleyDiagnosis>;
  insufficient: boolean;
  settled: boolean;
  sourceNote: string;
}

function fallbackSource(source: DailySeries["source"] | undefined): boolean {
  return source === "yahoo" || source === "merged";
}

function diagnoseDaily(series: DailySeries | undefined, allowConfirm: boolean): RisingValleyDiagnosis {
  if (!series) {
    return { setup: null, miss: "insufficient", reason: "بيانات غير كافية (0/28)", bars: 0, swings: 0 };
  }
  return diagnoseRisingValleys(dailyBarsToValley(series.bars), {
    minBars: RV3_MIN_DAILY,
    allowConfirm,
    fallback: fallbackSource(series.source),
  });
}

function diagnoseIntraday(bars: IntradayBar[] | undefined, allowConfirm: boolean): RisingValleyDiagnosis {
  const session = (bars ?? []).filter((bar) => inTasiCashSession(bar.at));
  return diagnoseRisingValleys(intradayBarsToValley(session), {
    minBars: RV3_MIN_INTRADAY,
    allowConfirm,
    fallback: true,
  });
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
    const diagnoses = new Map<string, RisingValleyDiagnosis>();
    let short = 0;
    let yahoo = 0;
    for (const symbol of symbols) {
      const diagnosis =
        timeframe === "daily" ? diagnoseDaily(daily.get(symbol), allowConfirm) : diagnoseIntraday(intraday.get(symbol), allowConfirm);
      diagnoses.set(symbol, diagnosis);
      if (diagnosis.miss === "insufficient") short += 1;
      if (timeframe === "daily" && fallbackSource(daily.get(symbol)?.source)) yahoo += 1;
      if (diagnosis.setup) setups.set(symbol, diagnosis.setup);
    }
    const insufficient = settled && symbols.length > 0 && short === symbols.length;
    const sourceNote =
      timeframe === "daily"
        ? yahoo > 0
          ? "المصدر: تيكرتشارت مع احتياطي ياهو .SR"
          : "المصدر: تيكرتشارت"
        : `المصدر: شموع ${interval}`;
    return { setups, diagnoses, insufficient, settled, sourceNote };
  }, [symbols, timeframe, interval, daily, intraday, settled, allowConfirm]);
}

/** One searched ticker, including names outside the radar scan universe. */
export function useRisingValleyProbe(
  symbol: string,
  timeframe: RisingValleyTimeframe,
  interval: LeaderInterval,
  allowConfirm: boolean,
  enabled: boolean,
): { diagnosis: RisingValleyDiagnosis | null; source: string; settled: boolean } {
  const ticker = symbol.trim().toUpperCase();
  const [diagnosis, setDiagnosis] = useState<RisingValleyDiagnosis | null>(null);
  const [source, setSource] = useState("");
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (!enabled || !/^\d{4}$/.test(ticker)) {
      setDiagnosis(null);
      setSource("");
      setSettled(false);
      return;
    }
    let alive = true;
    setSettled(false);
    const load = async () => {
      if (timeframe === "daily") {
        const series = await fetchDailySeries(ticker);
        if (!alive) return;
        setDiagnosis(diagnoseDaily(series, allowConfirm));
        setSource(series.source === "yahoo" || series.source === "merged" ? "ياهو .SR / مدمج" : series.source === "tickerchart" ? "تيكرتشارت" : "لا مصدر");
      } else {
        const bars = await fetchIntradayBars(ticker, interval);
        if (!alive) return;
        setDiagnosis(diagnoseIntraday(bars, allowConfirm));
        setSource(`شموع ${interval}`);
      }
      if (alive) setSettled(true);
    };
    void load();
    return () => {
      alive = false;
    };
  }, [ticker, timeframe, interval, allowConfirm, enabled]);

  return { diagnosis, source, settled };
}
