"use client";

import { useEffect, useState } from "react";

import { cachedDailySeries, fetchDailySeries, FULL_SERIES_BARS, type DailySeries } from "@/lib/dailySeries";
import { ichimokuReading, type IchimokuTrend } from "@/lib/ichimoku";

const SOURCE_LABEL: Record<DailySeries["source"], string> = {
  tickerchart: "TickChart",
  yahoo: "Yahoo .SR",
  merged: "TickChart + Yahoo .SR",
  none: "لا يوجد مصدر",
};

export interface IchimokuFallback {
  trend: IchimokuTrend | null;
  /** Why the cloud is blank, or where the computed reading came from. */
  note: string;
}

function readSeries(series: DailySeries | null): IchimokuFallback {
  if (!series) return { trend: null, note: "جارٍ جلب الشموع اليومية للأشيميكو" };
  const reading = ichimokuReading(series.bars);
  const source = SOURCE_LABEL[series.source];
  if (!reading) {
    return {
      trend: null,
      note: `شموع غير كافية للأشيميكو (${series.bars.length}/${FULL_SERIES_BARS}) · ${source}${series.lastDate ? ` · آخر شمعة ${series.lastDate}` : ""}`,
    };
  }
  if (!reading.trend) {
    return { trend: null, note: `${reading.position === "above" ? "فوق" : "تحت"} السحابة بلا تأكيد من السحابة القادمة · ${source}` };
  }
  return { trend: reading.trend, note: `الأشيميكو محسوب من ${source} · آخر شمعة ${series.lastDate ?? "—"}` };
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
