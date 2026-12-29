import { activeSessionDate } from "@/lib/liquidityGuard";

export const ICT_TIMING_OK = "موافق للتوقيت";
export const ICT_TIMING_WAIT = "انتظار إعادة اختبار";
export const ICT_TIMING_CHASE = "مطاردة متأخرة";
export const ICT_TIMING_SYNC = "بانتظار مزامنة الفريم";

export type IctTimingStatus =
  | typeof ICT_TIMING_OK
  | typeof ICT_TIMING_WAIT
  | typeof ICT_TIMING_CHASE
  | typeof ICT_TIMING_SYNC;

export type IctCue = "sweep_reclaim" | "fvg_retest";

export interface IctCandle {
  at: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number | null;
}

export interface IctQuoteInput {
  price: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  sessionDate: string | null;
  lag?: boolean;
  unsynced?: boolean;
  vwap?: number | null;
}

export interface IctTimingResult {
  status: IctTimingStatus;
  cue: IctCue | null;
  sweepReclaim: boolean;
  fvgRetest: boolean;
  detail: string;
}

const MIN_SESSION_BARS = 6;
const SWEEP_BARS = 3;
const CHASE_PCT = 1.2;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function positive(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

export function candleSessionDate(bar: Pick<IctCandle, "at">): string | null {
  const day = String(bar.at ?? "").slice(0, 10);
  return DAY.test(day) ? day : null;
}

/** Keep only candles whose stamp belongs to the named Asia/Riyadh session. */
export function sessionCandles(bars: readonly IctCandle[], sessionDate: string): IctCandle[] {
  if (!DAY.test(sessionDate)) return [];
  return bars.filter((bar) => candleSessionDate(bar) === sessionDate && bar.high >= bar.low && bar.close > 0);
}

export function sessionVwap(bars: readonly IctCandle[], fallback: number | null): number | null {
  let weighted = 0;
  let volume = 0;
  for (const bar of bars) {
    const vol = bar.volume != null && bar.volume > 0 ? bar.volume : 0;
    if (!(vol > 0)) continue;
    weighted += ((bar.high + bar.low + bar.close) / 3) * vol;
    volume += vol;
  }
  if (volume > 0) return weighted / volume;
  const last = bars.at(-1);
  if (last) return (last.high + last.low + last.close) / 3;
  return fallback;
}

function pending(detail: string): IctTimingResult {
  return {
    status: ICT_TIMING_SYNC,
    cue: null,
    sweepReclaim: false,
    fvgRetest: false,
    detail,
  };
}

function priorSwingLow(bars: readonly IctCandle[]): number | null {
  const prior = bars.slice(0, Math.max(0, bars.length - SWEEP_BARS));
  if (prior.length < 3) return null;
  let low = Number.POSITIVE_INFINITY;
  for (const bar of prior) {
    if (bar.low < low) low = bar.low;
  }
  return Number.isFinite(low) ? low : null;
}

function detectSweepReclaim(
  bars: readonly IctCandle[],
  price: number,
  open: number | null,
  vwap: number | null,
): { swept: boolean; reclaimed: boolean } {
  const swing = priorSwingLow(bars);
  if (swing == null) return { swept: false, reclaimed: false };
  const recent = bars.slice(-SWEEP_BARS);
  const swept = recent.some((bar) => bar.low < swing);
  const aboveAnchor = (vwap == null || price >= vwap) && (open == null || price >= open);
  return { swept, reclaimed: swept && price > swing && aboveAnchor };
}

function findUnmitigatedBullFvg(bars: readonly IctCandle[]): { low: number; high: number } | null {
  for (let i = bars.length - 1; i >= 2; i -= 1) {
    const gapLow = bars[i - 2].high;
    const gapHigh = bars[i].low;
    if (!(gapHigh > gapLow)) continue;
    let filled = false;
    for (let j = i + 1; j < bars.length; j += 1) {
      if (bars[j].low <= gapLow) {
        filled = true;
        break;
      }
    }
    if (!filled) return { low: gapLow, high: gapHigh };
  }
  return null;
}

function inZone(price: number, zone: { low: number; high: number }): boolean {
  return price >= zone.low && price <= zone.high;
}

function chaseAway(price: number, anchor: number | null): boolean {
  if (anchor == null || !(anchor > 0)) return false;
  return ((price - anchor) / anchor) * 100 >= CHASE_PCT;
}

/**
 * Optional ICT timing read. Uses verified session candles and the canonical quote
 * only when `sessionDate` matches the active Asia/Riyadh session. Never rewrites prices.
 */
export function evaluateIctTiming(
  quote: IctQuoteInput,
  candles: readonly IctCandle[],
  now: Date = new Date(),
): IctTimingResult {
  const active = activeSessionDate(now);
  const sessionDate = quote.sessionDate && DAY.test(quote.sessionDate) ? quote.sessionDate : null;
  const price = positive(quote.price);
  if (!sessionDate || sessionDate !== active || quote.lag) {
    return pending("جلسة السعر لا تطابق جلسة الرياض النشطة");
  }
  if (price == null) return pending("لا يوجد سعر معتمد لهذه الجلسة");
  if (quote.unsynced) return pending("السعر غير متزامن مع الشريط المعتمد");
  const bars = sessionCandles(candles, sessionDate);
  if (bars.length < MIN_SESSION_BARS) return pending("شموع الفريم غير مكتملة أو من جلسة أخرى");

  const open = positive(quote.open) ?? bars[0]?.open ?? null;
  const vwap = positive(quote.vwap) ?? sessionVwap(bars, open);
  const lastClose = bars.at(-1)?.close ?? price;
  const sweep = detectSweepReclaim(bars, price, open, vwap);
  const gap = findUnmitigatedBullFvg(bars);
  const buyersHold =
    lastClose >= (gap?.low ?? 0) && ((open != null && price >= open) || (vwap != null && price >= vwap) || (open == null && vwap == null));
  const fvgRetest = gap != null && inZone(price, gap) && buyersHold;
  const sweepReclaim = sweep.reclaimed;

  if (sweepReclaim || fvgRetest) {
    const stretched = fvgRetest ? false : chaseAway(price, vwap ?? open);
    if (stretched) {
      return {
        status: ICT_TIMING_CHASE,
        cue: sweepReclaim ? "sweep_reclaim" : "fvg_retest",
        sweepReclaim,
        fvgRetest,
        detail: "السعر ابتعد عن منطقة التوقيت بعد التأكيد",
      };
    }
    return {
      status: ICT_TIMING_OK,
      cue: sweepReclaim ? "sweep_reclaim" : "fvg_retest",
      sweepReclaim,
      fvgRetest,
      detail: sweepReclaim ? "سحب سيولة قصير ثم استعادة فوق VWAP/الافتتاح" : "إعادة اختبار فجوة غير ممتلئة مع ثبات المشترين",
    };
  }

  if (sweep.swept && !sweep.reclaimed) {
    return {
      status: ICT_TIMING_WAIT,
      cue: "sweep_reclaim",
      sweepReclaim: false,
      fvgRetest: false,
      detail: "تم السحب وبانتظار الاستعادة فوق VWAP/الافتتاح",
    };
  }

  if (gap && price > gap.high) {
    const late = chaseAway(price, gap.high);
    return {
      status: late ? ICT_TIMING_CHASE : ICT_TIMING_WAIT,
      cue: "fvg_retest",
      sweepReclaim: false,
      fvgRetest: false,
      detail: late ? "الفجوة تُركت والسعر في مطاردة متأخرة" : "فجوة غير ممتلئة بانتظار إعادة الاختبار",
    };
  }

  if (chaseAway(price, vwap ?? open) && (open == null || price >= open)) {
    return {
      status: ICT_TIMING_CHASE,
      cue: null,
      sweepReclaim: false,
      fvgRetest: false,
      detail: "السعر ممتد فوق المرساة بلا إعادة اختبار",
    };
  }

  return {
    status: ICT_TIMING_WAIT,
    cue: gap ? "fvg_retest" : sweep.swept ? "sweep_reclaim" : null,
    sweepReclaim: false,
    fvgRetest: false,
    detail: "بانتظار إعادة اختبار التوقيت على الفريم الحالي",
  };
}

export function ictCueLabel(cue: IctCue | null): string {
  if (cue === "sweep_reclaim") return "سحب واستعادة";
  if (cue === "fvg_retest") return "إعادة اختبار الفجوة";
  return "بدون إشارة توقيت";
}
