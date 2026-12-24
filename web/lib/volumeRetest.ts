import type { DailyTurnoverBar } from "@/lib/entryReadyGate";
import { moneyRound } from "@/lib/tradeTargets";

export const RVOL_SPIKE = 2;
export const VOLUME_LOOKBACK = 20;
export const VOLUME_LOOKBACK_MIN = 10;
export const STRONG_CLOSE_LOCATION = 0.7;
export const PIVOT_SCAN_BARS = 30;
/** A session low within this share above the pivot counts as a retest. */
export const RETEST_BAND = 0.01;
/** A close this far under the pivot breaks it. */
export const BREAK_TOLERANCE = 0.005;
export const MAX_RETESTS = 2;
/** Above this run over the pivot the retest entry is chased. */
export const PIVOT_CHASE = 0.04;
export const STOP_BUFFER = 0.005;
export const SWING_SPAN = 2;
export const CHANNEL_BARS = 20;
export const LEVEL_GAP = 0.005;

export const PIVOT_READY_LABEL = "جاهز / ارتكاز مؤكد";

export type PivotStatus = "awaiting" | "confirmed" | "chased" | "worn" | "broken";

export interface BreakoutPivot {
  index: number;
  pivot: number;
  rvol: number;
}

export interface VolumeRetest {
  pivot: number;
  rvol: number;
  retests: number;
  status: PivotStatus;
  stop: number;
  /** Nearest resistance above the price; a daily close over it confirms the next leg. */
  breakoutLevel: number | null;
  target: number | null;
  channelUpper: number | null;
}

function closeLocation(bar: DailyTurnoverBar): number | null {
  if (bar.high == null || bar.low == null || !(bar.high > bar.low)) return null;
  return (bar.close - bar.low) / (bar.high - bar.low);
}

/** Most recent strong-close candle on an RVOL spike; its high becomes the support pivot. */
export function findBreakoutPivot(bars: DailyTurnoverBar[]): BreakoutPivot | null {
  const floor = Math.max(1, bars.length - PIVOT_SCAN_BARS);
  for (let i = bars.length - 1; i >= floor; i -= 1) {
    const bar = bars[i];
    if (bar.volume == null || !(bar.volume > 0) || bar.high == null) continue;
    const prior = bars
      .slice(Math.max(0, i - VOLUME_LOOKBACK), i)
      .map((item) => item.volume)
      .filter((value): value is number => value != null && value > 0);
    if (prior.length < VOLUME_LOOKBACK_MIN) continue;
    const average = prior.reduce((sum, value) => sum + value, 0) / prior.length;
    const rvol = average > 0 ? bar.volume / average : 0;
    const location = closeLocation(bar);
    if (rvol < RVOL_SPIKE || location == null || location < STRONG_CLOSE_LOCATION) continue;
    if (!(bar.close > bars[i - 1].close)) continue;
    return { index: i, pivot: bar.high, rvol };
  }
  return null;
}

export function swingHighs(bars: DailyTurnoverBar[], span = SWING_SPAN): number[] {
  const levels: number[] = [];
  for (let i = span; i < bars.length - span; i += 1) {
    const high = bars[i].high;
    if (high == null) continue;
    let peak = true;
    for (let k = 1; k <= span && peak; k += 1) {
      const left = bars[i - k].high;
      const right = bars[i + k].high;
      if ((left != null && left >= high) || (right != null && right > high)) peak = false;
    }
    if (peak) levels.push(high);
  }
  return levels;
}

/** Upper rail of a least-squares channel on the highs, projected to the latest session. */
export function upperChannel(bars: DailyTurnoverBar[], length = CHANNEL_BARS): number | null {
  const points = bars
    .slice(-length)
    .map((bar, x) => ({ x, y: bar.high }))
    .filter((point): point is { x: number; y: number } => point.y != null && point.y > 0);
  if (points.length < Math.min(length, VOLUME_LOOKBACK_MIN)) return null;
  const n = points.length;
  const meanX = points.reduce((sum, p) => sum + p.x, 0) / n;
  const meanY = points.reduce((sum, p) => sum + p.y, 0) / n;
  const denom = points.reduce((sum, p) => sum + (p.x - meanX) ** 2, 0);
  const slope = denom > 0 ? points.reduce((sum, p) => sum + (p.x - meanX) * (p.y - meanY), 0) / denom : 0;
  const intercept = meanY - slope * meanX;
  const offset = Math.max(0, ...points.map((p) => p.y - (intercept + slope * p.x)));
  const last = Math.min(length, bars.length) - 1;
  const value = intercept + slope * last + offset;
  return Number.isFinite(value) && value > 0 ? value : null;
}

function resistancesAbove(levels: number[], reference: number): number[] {
  const sorted = levels.filter((level) => level > reference * (1 + LEVEL_GAP)).sort((a, b) => a - b);
  const unique: number[] = [];
  for (const level of sorted) {
    const last = unique[unique.length - 1];
    if (last == null || level > last * (1 + LEVEL_GAP)) unique.push(level);
  }
  return unique;
}

export function evaluateVolumeRetest(bars: DailyTurnoverBar[], livePrice: number | null): VolumeRetest | null {
  const found = findBreakoutPivot(bars);
  if (!found) return null;
  const { pivot } = found;
  const breakLine = pivot * (1 - BREAK_TOLERANCE);
  let retests = 0;
  let broken = false;
  for (const bar of bars.slice(found.index + 1)) {
    if (bar.close < breakLine) {
      broken = true;
      break;
    }
    if (bar.low != null && bar.low <= pivot * (1 + RETEST_BAND)) retests += 1;
  }
  const price = livePrice != null && livePrice > 0 ? livePrice : bars[bars.length - 1]?.close ?? 0;
  if (price < breakLine) broken = true;

  let status: PivotStatus;
  if (broken) status = "broken";
  else if (retests === 0) status = "awaiting";
  else if (retests > MAX_RETESTS) status = "worn";
  else if (price > pivot * (1 + PIVOT_CHASE)) status = "chased";
  else status = "confirmed";

  const reference = Math.max(price, pivot);
  const channelUpper = upperChannel(bars);
  const levels = resistancesAbove([...swingHighs(bars), ...(channelUpper != null ? [channelUpper] : [])], reference);
  const breakoutLevel = levels[0] ?? null;
  const measured = breakoutLevel != null ? breakoutLevel + (breakoutLevel - pivot) : null;
  const target = levels[1] ?? (measured != null && measured > (breakoutLevel ?? 0) ? measured : null);

  return {
    pivot: moneyRound(pivot, "near"),
    rvol: Math.round(found.rvol * 10) / 10,
    retests,
    status,
    stop: moneyRound(pivot * (1 - STOP_BUFFER), "down"),
    breakoutLevel: breakoutLevel != null ? moneyRound(breakoutLevel, "up") : null,
    target: target != null ? moneyRound(target, "near") : null,
    channelUpper: channelUpper != null ? moneyRound(channelUpper, "near") : null,
  };
}

export function pivotStatusLabel(status: PivotStatus): string {
  if (status === "confirmed") return "ارتكاز مؤكد";
  if (status === "awaiting") return "بانتظار إعادة اختبار الارتكاز";
  if (status === "chased") return "ابتعد عن الارتكاز";
  if (status === "worn") return "ارتكاز مُستهلك (>2 اختبار)";
  return "كُسر الارتكاز";
}
