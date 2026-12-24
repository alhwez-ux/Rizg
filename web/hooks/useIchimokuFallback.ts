"use client";

import { useEffect, useState } from "react";

import { cachedDailySeries, fetchDailySeries, FULL_SERIES_BARS, type DailySeries } from "@/lib/dailySeries";
import { ichimokuReading, type IchimokuTrend } from "@/lib/ichimoku";

export const ICHIMOKU_SOURCE_TICKCHART = "المصدر: تكرتشارت";
export const ICHIMOKU_SOURCE_YAHOO = "المصدر: ياهو الاحتياطي";
export const ICHIMOKU_INSUFFICIENT = "بيانات غير كافية";

export interface IchimokuFallback {
  trend: IchimokuTrend | null;
  /** Source line, or `بيانات غير كافية`, plus the candle detail. */
  note: string;
  /** True when Yahoo `.SR` candles fed the reading. */
  fallback: boolean;
}

function readSeries(series: DailySeries | null): IchimokuFallback {
  if (!series) return { trend: null, note: "جارٍ جلب الشموع اليومية", fallback: false };
  const reading = ichimokuReading(series.bars);
  const fallback = series.source === "yahoo" || series.source === "merged";
  const source = fallback ? ICHIMOKU_SOURCE_YAHOO : ICHIMOKU_SOURCE_TICKCHART;
  if (!reading) {
    return { trend: null, note: `${ICHIMOKU_INSUFFICIENT} (${series.bars.length}/${FULL_SERIES_BARS})`, fallback: false };
  }
  const last = series.lastDate ? ` · آخر شمعة ${series.lastDate}` : "";
  if (!reading.trend) {
    return { trend: null, note: `${source}${last} · ${reading.position === "above" ? "فوق" : "تحت"} السحابة بلا تأكيد`, fallback };
  }
  return { trend: reading.trend, note: `${source}${last}`, fallback };
}

/** Client Ichimoku from the shared daily series; runs only when the server report has no cloud. */
export function useIchimokuFallback(symbol: string, enabled: boolean): IchimokuFallback | null {
  const [series, setSeries] = useState<DailySeries | null>(() => (enabled ? cachedDailySeries(symbol) : null));
  useEffect(() => {
    if (!enabled || !symbol) return;
    let alive = true;
    const hit = cachedDailySeries(symbol);
    if (hit) setSeries(hit);
    void fetchDailySeries(symbol).then((next) => {
      if (alive) setSeries(next);
    });
    return () => {
      alive = false;
    };
  }, [enabled, symbol]);
  return enabled ? readSeries(series) : null;
}
