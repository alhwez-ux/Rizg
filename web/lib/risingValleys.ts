import { moneyRound } from "@/lib/tradeTargets";

export const RV3_LABEL = "القيعان الصاعدة الثلاث";
export const RV3_SHORT = "3RV";
export const RV3_SETUP = "تهيؤ";
export const RV3_CONFIRMED = "اختراق مؤكد";
export const RV3_LOOKUP_COMPLETE = "مكتمل";
export const RV3_LOOKUP_SETUP = "تهيؤ";
export const RV3_LOOKUP_INCOMPLETE = "غير مكتمل";
export const RV3_INSUFFICIENT = "بيانات غير كافية";
export const RV3_LOOKUP_LABEL = "فحص سهم";

export const RV3_SWING_SPAN = 2;
/** Yahoo/merged daily lows can print equal or a tick apart; keep L1 < L2 < L3 strict. */
export const RV3_FALLBACK_LOW_SLACK = 0.0015;
export const RV3_MIN_DAILY = 28;
export const RV3_MIN_INTRADAY = 24;
export const RV3_RVOL = 1.2;
export const RV3_VOLUME_LOOKBACK = 20;
export const RV3_VOLUME_MIN = 8;
export const RV3_STOP_BUFFER = 0.005;
export const RV3_LINE_TOLERANCE = 0.012;
export const RV3_L3_LOOKBACK = 22;
export const RV3_NECK_CUSHION = 0.0015;

export type RisingValleyState = "setup" | "confirmed";
export type RisingValleyTimeframe = "daily" | "intraday";

export interface ValleyBar {
  at: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface RisingValleySetup {
  l1: number;
  l2: number;
  l3: number;
  neckline: number;
  support: number;
  stop: number;
  t1: number;
  t2: number;
  rvol: number | null;
  close: number;
  state: RisingValleyState;
}

export type RisingValleyMiss =
  | "insufficient"
  | "swings"
  | "structure"
  | "slope"
  | "stale"
  | "broken"
  | "neck";

export interface RisingValleyDiagnosis {
  setup: RisingValleySetup | null;
  miss: RisingValleyMiss | null;
  reason: string;
  bars: number;
  swings: number;
}

export const RV3_MISS_LABEL: Record<RisingValleyMiss, string> = {
  insufficient: "بيانات غير كافية",
  swings: "عتبة قيعان التأرجح غير مكتملة",
  structure: "لا يتحقق L1 < L2 < L3",
  slope: "ميل الدعم غير صاعد",
  stale: "القاع الثالث خارج نافذة الحداثة",
  broken: "الإغلاق تحت وقف L3",
  neck: "خط العنق غير مكتمل",
};

export function risingValleyStateLabel(state: RisingValleyState): string {
  return state === "confirmed" ? RV3_CONFIRMED : RV3_SETUP;
}

export function risingValleyLookupStatus(setup: RisingValleySetup | null, blocked: boolean): "مكتمل" | "تهيؤ" | "غير مكتمل" {
  if (blocked || !setup) return RV3_LOOKUP_INCOMPLETE;
  return setup.state === "confirmed" ? RV3_LOOKUP_COMPLETE : RV3_LOOKUP_SETUP;
}

export function risingValleyTooltip(setup: RisingValleySetup, extra?: string): string {
  const rvol = setup.rvol != null ? ` · RVOL ${setup.rvol.toFixed(1)}×` : "";
  const tail = extra ? ` · ${extra}` : "";
  return `${RV3_LABEL} · ${risingValleyStateLabel(setup.state)} · عنق ${fmt(setup.neckline)} · دعم ${fmt(setup.support)} · وقف L3 ${fmt(setup.stop)} · T1 ${fmt(setup.t1)} · T2 ${fmt(setup.t2)}${rvol}${tail}`;
}

function fmt(value: number): string {
  return value.toFixed(2);
}

function swingLowIndexes(bars: ValleyBar[], span = RV3_SWING_SPAN, slack = 0): number[] {
  const indexes: number[] = [];
  for (let i = span; i < bars.length - span; i += 1) {
    const low = bars[i].low;
    const floor = low * (1 - slack);
    let valley = true;
    for (let k = 1; k <= span && valley; k += 1) {
      const left = bars[i - k].low;
      const right = bars[i + k].low;
      if (slack > 0) {
        if (left < floor || right < floor) valley = false;
      } else if (left <= low || right < low) {
        valley = false;
      }
    }
    if (valley) indexes.push(i);
  }
  return indexes;
}

function lineAt(i1: number, y1: number, i3: number, y3: number, x: number): number {
  if (i3 === i1) return y1;
  return y1 + ((y3 - y1) / (i3 - i1)) * (x - i1);
}

function rvolAt(bars: ValleyBar[], index: number): number | null {
  const volume = bars[index]?.volume;
  if (volume == null || !(volume > 0)) return null;
  const prior = bars
    .slice(Math.max(0, index - RV3_VOLUME_LOOKBACK), index)
    .map((bar) => bar.volume)
    .filter((value): value is number => value != null && value > 0);
  if (prior.length < RV3_VOLUME_MIN) return null;
  const average = prior.reduce((sum, value) => sum + value, 0) / prior.length;
  return average > 0 ? volume / average : null;
}

function necklineOf(bars: ValleyBar[], from: number, to: number): number | null {
  let high = -Infinity;
  for (let i = from; i <= to; i += 1) high = Math.max(high, bars[i].high);
  return Number.isFinite(high) && high > 0 ? high : null;
}

/**
 * Three ascending swing lows with a rising support line and a neckline.
 * `تهيؤ` holds until a close through the neckline is confirmed by RVOL.
 * `allowConfirm` stays false outside the active TASI window for intraday bars.
 */
export function detectRisingValleys(
  bars: ValleyBar[],
  options?: { minBars?: number; allowConfirm?: boolean; fallback?: boolean },
): RisingValleySetup | null {
  return diagnoseRisingValleys(bars, options).setup;
}

/** Same detector, with a miss reason when the rising-valley structure is absent. */
export function diagnoseRisingValleys(
  bars: ValleyBar[],
  options?: { minBars?: number; allowConfirm?: boolean; fallback?: boolean },
): RisingValleyDiagnosis {
  const minBars = options?.minBars ?? RV3_MIN_DAILY;
  const slack = options?.fallback ? RV3_FALLBACK_LOW_SLACK : 0;
  if (bars.length < minBars) {
    return { setup: null, miss: "insufficient", reason: `${RV3_MISS_LABEL.insufficient} (${bars.length}/${minBars})`, bars: bars.length, swings: 0 };
  }
  const lows = swingLowIndexes(bars, RV3_SWING_SPAN, slack);
  if (lows.length < 3) {
    return { setup: null, miss: "swings", reason: `${RV3_MISS_LABEL.swings} (${lows.length}/3)`, bars: bars.length, swings: lows.length };
  }

  const last = bars.length - 1;
  const close = bars[last].close;
  let found: RisingValleySetup | null = null;
  let sawStructure = false;
  let sawSlope = false;
  let sawFresh = false;
  let sawHold = false;
  let sawNeck = false;

  for (let a = 0; a < lows.length - 2; a += 1) {
    for (let b = a + 1; b < lows.length - 1; b += 1) {
      for (let c = b + 1; c < lows.length; c += 1) {
        const i1 = lows[a];
        const i2 = lows[b];
        const i3 = lows[c];
        const l1 = bars[i1].low;
        const l2 = bars[i2].low;
        const l3 = bars[i3].low;
        if (!(l1 < l2 && l2 < l3)) continue;
        sawStructure = true;
        if (last - i3 > RV3_L3_LOOKBACK) continue;
        sawFresh = true;
        const supportNow = lineAt(i1, l1, i3, l3, last);
        const supportAtL2 = lineAt(i1, l1, i3, l3, i2);
        if (!(supportNow > l1)) continue;
        if (l2 < supportAtL2 * (1 - RV3_LINE_TOLERANCE)) continue;
        sawSlope = true;
        if (close < l3 * (1 - RV3_STOP_BUFFER)) continue;
        sawHold = true;
        const neck = necklineOf(bars, i1, i3);
        if (neck == null || !(neck > l3)) continue;
        sawNeck = true;
        const rvol = rvolAt(bars, last);
        const broke = close > neck * (1 + RV3_NECK_CUSHION);
        const confirmed = Boolean(options?.allowConfirm !== false && broke && rvol != null && rvol >= RV3_RVOL);
        const height = neck - l3;
        found = {
          l1: moneyRound(l1, "near"),
          l2: moneyRound(l2, "near"),
          l3: moneyRound(l3, "near"),
          neckline: moneyRound(neck, "up"),
          support: moneyRound(supportNow, "near"),
          stop: moneyRound(l3 * (1 - RV3_STOP_BUFFER), "down"),
          t1: moneyRound(neck + height, "near"),
          t2: moneyRound(neck + height * 2, "near"),
          rvol: rvol != null ? Math.round(rvol * 10) / 10 : null,
          close,
          state: confirmed ? "confirmed" : "setup",
        };
      }
    }
  }
  if (found) return { setup: found, miss: null, reason: risingValleyStateLabel(found.state), bars: bars.length, swings: lows.length };
  const miss: RisingValleyMiss = !sawStructure ? "structure" : !sawFresh ? "stale" : !sawSlope ? "slope" : !sawHold ? "broken" : "neck";
  return { setup: null, miss, reason: RV3_MISS_LABEL[miss], bars: bars.length, swings: lows.length };
}

export function dailyBarsToValley(bars: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number | null }>): ValleyBar[] {
  return bars.map((bar) => ({
    at: bar.date,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  }));
}

export function intradayBarsToValley(bars: Array<{ at: string; open: number; high: number; low: number; close: number; volume: number }>): ValleyBar[] {
  return bars.map((bar) => ({
    at: bar.at,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume > 0 ? bar.volume : null,
  }));
}

/** Keep 15m/30m candles inside the TASI cash session; pre-open prints stay out of the swing scan. */
export function inTasiCashSession(stamp: string): boolean {
  const match = stamp.match(/T(\d{2}):(\d{2})/);
  if (!match) return true;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 10 * 60 && minutes <= 15 * 60;
}
