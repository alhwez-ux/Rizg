"use client";

import { useEffect, useState } from "react";

import { cachedDailySeries, fetchDailySeries, FULL_SERIES_BARS, type DailySeries } from "@/lib/dailySeries";
import { ichimokuReading, type IchimokuTrend } from "@/lib/ichimoku";

export const ICHIMOKU_SOURCE_TICKCHART = "المصدر: تكرتشارت";
export const ICHIMOKU_SOURCE_YAHOO = "المصدر: ياهو الاحتياطي";
export const ICHIMOKU_INSUFFICIENT = "بيانات غير كافية";

export type IchimokuDashGap = "pending" | "insufficient" | "mixed";

export interface IchimokuFallback {
  trend: IchimokuTrend | null;
  /** Source line, or `بيانات غير كافية`, plus the candle detail. */
  note: string;
  /** True when Yahoo `.SR` candles fed the reading. */
  fallback: boolean;
  /** Complete daily bars currently available; `null` while the series is still loading. */
  bars: number | null;
  seriesPending: boolean;
  gap: IchimokuDashGap | null;
}

export interface IchimokuDashInput {
  armed: boolean;
  startDelay: number;
  radarPending: boolean;
  serverTrend: string | null | undefined;
  fallback: IchimokuFallback | null;
}

/** Arabic tooltip for a catalogue `—` in الأشيميكو. Does not change the cloud reading. */
export function ichimokuDashTitle(input: IchimokuDashInput): string {
  if (!input.armed) {
    return input.startDelay > 0
      ? "الأشيميكو: بانتظار التحميل المتدرج للصف (startDelay)"
      : "الأشيميكو: الصف قيد التحميل";
  }
  if (input.radarPending) {
    return "الأشيميكو: قراءة الرادار قيد التحميل";
  }
  if (input.fallback?.seriesPending || input.fallback?.gap === "pending" || input.fallback == null) {
    return "الأشيميكو: سلسلة الشموع اليومية الاحتياطية قيد الجلب";
  }
  if (input.fallback.gap === "insufficient" || (input.fallback.bars != null && input.fallback.bars < FULL_SERIES_BARS)) {
    const count = input.fallback.bars ?? 0;
    return `الأشيميكو: أقل من 78 شمعة يومية مكتملة (${count}/78) أو OHLC ناقص`;
  }
  if (input.fallback.gap === "mixed") {
    return "الأشيميكو: سحابة مختلطة / اتجاه غير مؤكد (mixed)";
  }
  const serverOutside =
    input.serverTrend != null && input.serverTrend !== "up" && input.serverTrend !== "range" && input.serverTrend !== "down";
  if (input.serverTrend == null || serverOutside) {
    return "الأشيميكو: اتجاه الخادم فارغ أو خارج صاعد/تذبذب/هابط، والسحابة بلا اتجاه مؤكد";
  }
  return input.fallback.note || "الأشيميكو: لا توجد قراءة سحابة مؤكدة";
}

function readSeries(series: DailySeries | null): IchimokuFallback {
  if (!series) {
    return { trend: null, note: "جارٍ جلب الشموع اليومية", fallback: false, bars: null, seriesPending: true, gap: "pending" };
  }
  const bars = Array.isArray(series.bars) ? series.bars : [];
  let reading: ReturnType<typeof ichimokuReading> = null;
  try {
    reading = ichimokuReading(bars);
  } catch {
    reading = null;
  }
  const fallback = series.source === "yahoo" || series.source === "merged";
  const source = fallback ? ICHIMOKU_SOURCE_YAHOO : ICHIMOKU_SOURCE_TICKCHART;
  if (!reading) {
    return {
      trend: null,
      note: `${ICHIMOKU_INSUFFICIENT} (${bars.length}/${FULL_SERIES_BARS})`,
      fallback: false,
      bars: bars.length,
      seriesPending: false,
      gap: "insufficient",
    };
  }
  const last = series.lastDate ? ` · آخر شمعة ${series.lastDate}` : "";
  if (!reading.trend) {
    return {
      trend: null,
      note: `${source}${last} · ${reading.position === "above" ? "فوق" : "تحت"} السحابة بلا تأكيد`,
      fallback,
      bars: bars.length,
      seriesPending: false,
      gap: "mixed",
    };
  }
  return {
    trend: reading.trend,
    note: `${source}${last}`,
    fallback,
    bars: bars.length,
    seriesPending: false,
    gap: null,
  };
}

/** Client Ichimoku from the shared daily series; runs only when the server report has no cloud. */
export function useIchimokuFallback(symbol: string, enabled: boolean): IchimokuFallback | null {
  const [series, setSeries] = useState<DailySeries | null>(() => (enabled ? cachedDailySeries(symbol) : null));
  useEffect(() => {
    if (!enabled || !symbol) return;
    let alive = true;
    const hit = cachedDailySeries(symbol);
    if (hit) setSeries(hit);
    void fetchDailySeries(symbol)
      .then((next) => {
        if (alive) setSeries(next);
      })
      .catch(() => {
        if (alive) setSeries({ bars: [], source: "none", lastDate: null });
      });
    return () => {
      alive = false;
    };
  }, [enabled, symbol]);
  return enabled ? readSeries(series) : null;
}
