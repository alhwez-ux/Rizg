import type { OhlcBar } from "@/lib/dailySeries";
import { moneyRound } from "@/lib/tradeTargets";

export const KELL_LABEL = "Oliver Kell";
export const KELL_BASE = "Base 'n Break";
export const KELL_WEDGE = "Wedge Pop";
export const KELL_CROSSBACK = "EMA Crossback";
export const KELL_EXTENDED = "Extension / Overextended";
export const KELL_INSUFFICIENT = "بيانات غير كافية";

export const KELL_EMA_FAST = 10;
export const KELL_EMA_SLOW = 20;
export const KELL_MIN_BARS = 30;
export const KELL_RVOL = 1.2;
export const KELL_VOLUME_LOOKBACK = 20;
export const KELL_VOLUME_MIN = 8;
export const KELL_BASE_BARS = 10;
export const KELL_WEDGE_BARS = 12;
export const KELL_ATR = 14;
export const KELL_EXT_EMA10 = 0.05;
export const KELL_EXT_EMA20 = 0.08;
export const KELL_EXT_ATR = 2.2;
export const KELL_RISK_LOW = 0.01;
export const KELL_RISK_HIGH = 0.02;

export type KellAlignment = "bull" | "bear" | "mixed";
export type KellFilter = "all" | "aligned" | "base" | "wedge" | "crossback" | "extended";

export interface KellBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface KellReading {
  close: number;
  ema10: number;
  ema20: number;
  alignment: KellAlignment;
  rvol: number | null;
  atr: number | null;
  baseBreak: boolean;
  wedgePop: boolean;
  crossback: boolean;
  overextended: boolean;
  entry: number;
  stop: number;
  volumeOk: boolean;
  sourceNote: string;
}

export interface KellRiskSize {
  riskPct: number;
  riskCash: number;
  perShare: number;
  shares: number;
  position: number;
}

export function kellAlignmentLabel(alignment: KellAlignment): string {
  if (alignment === "bull") return "توافق صاعد";
  if (alignment === "bear") return "توافق هابط";
  return "غير متوافق";
}

export function dailyBarsToKell(bars: OhlcBar[]): KellBar[] {
  return bars.map((bar) => ({
    date: bar.date,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
  }));
}

export function emaSeries(closes: number[], period: number): Array<number | null> {
  const out: Array<number | null> = Array.from({ length: closes.length }, () => null);
  if (closes.length < period || period < 1) return out;
  let sum = 0;
  for (let i = 0; i < period; i += 1) sum += closes[i];
  let prev = sum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < closes.length; i += 1) {
    prev = closes[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function trueRange(bar: KellBar, prevClose: number): number {
  return Math.max(bar.high - bar.low, Math.abs(bar.high - prevClose), Math.abs(bar.low - prevClose));
}

export function wilderAtr(bars: KellBar[], period = KELL_ATR): number | null {
  if (bars.length < period + 1) return null;
  const ranges: number[] = [];
  for (let i = 1; i < bars.length; i += 1) ranges.push(trueRange(bars[i], bars[i - 1].close));
  if (ranges.length < period) return null;
  let value = ranges.slice(0, period).reduce((sum, item) => sum + item, 0) / period;
  for (let i = period; i < ranges.length; i += 1) value = (value * (period - 1) + ranges[i]) / period;
  return value > 0 ? value : null;
}

export function relativeVolume(bars: KellBar[], index: number): number | null {
  const volume = bars[index]?.volume;
  if (volume == null || !(volume > 0)) return null;
  const prior = bars
    .slice(Math.max(0, index - KELL_VOLUME_LOOKBACK), index)
    .map((bar) => bar.volume)
    .filter((value): value is number => value != null && value > 0);
  if (prior.length < KELL_VOLUME_MIN) return null;
  const average = prior.reduce((sum, value) => sum + value, 0) / prior.length;
  return average > 0 ? volume / average : null;
}

function rangeOf(bars: KellBar[]): { high: number; low: number } {
  let high = -Infinity;
  let low = Infinity;
  for (const bar of bars) {
    high = Math.max(high, bar.high);
    low = Math.min(low, bar.low);
  }
  return { high, low };
}

function baseBreak(
  bars: KellBar[],
  last: number,
  ema20: number,
  atr: number | null,
): { hit: boolean; high: number; low: number } | null {
  if (last < KELL_BASE_BARS) return null;
  const base = bars.slice(last - KELL_BASE_BARS, last);
  const span = rangeOf(base);
  if (!(span.high > span.low) || !(span.high > 0)) return null;
  const width = span.high - span.low;
  const tight = width / span.high <= 0.08 || (atr != null && width <= atr * 2.4);
  const held = base.filter((bar) => bar.close >= ema20 * 0.995).length >= Math.ceil(base.length * 0.7);
  const broke = bars[last].close > span.high && bars[last].close >= bars[last].open;
  return { hit: Boolean(tight && held && broke), high: span.high, low: span.low };
}

function wedgePop(bars: KellBar[], last: number): { hit: boolean; high: number; low: number } | null {
  if (last < KELL_WEDGE_BARS) return null;
  const prior = bars.slice(last - KELL_WEDGE_BARS, last);
  const half = Math.floor(prior.length / 2);
  const first = rangeOf(prior.slice(0, half));
  const second = rangeOf(prior.slice(half));
  const firstWidth = first.high - first.low;
  const secondWidth = second.high - second.low;
  if (!(firstWidth > 0) || !(secondWidth > 0)) return null;
  const contracted = secondWidth < firstWidth * 0.8;
  const lowerHigh = second.high < first.high;
  const higherLow = second.low > first.low;
  const span = rangeOf(prior);
  const broke = bars[last].close > span.high;
  return { hit: Boolean(contracted && lowerHigh && higherLow && broke), high: span.high, low: span.low };
}

function crossedBack(closes: number[], ema10: Array<number | null>, ema20: Array<number | null>, last: number): boolean {
  const fast = ema10[last];
  const slow = ema20[last];
  if (fast == null || slow == null) return false;
  if (!(closes[last] < fast)) return false;
  for (let i = Math.max(KELL_EMA_SLOW, last - 5); i < last; i += 1) {
    const priorFast = ema10[i];
    const priorSlow = ema20[i];
    if (priorFast == null || priorSlow == null) continue;
    if (closes[i] > priorFast && closes[i] > priorSlow && priorFast > priorSlow) return true;
  }
  return false;
}

function extended(close: number, ema10: number, ema20: number, atr: number | null): boolean {
  if (!(close > ema10) || !(ema10 > 0) || !(ema20 > 0)) return false;
  if ((close - ema10) / ema10 >= KELL_EXT_EMA10) return true;
  if ((close - ema20) / ema20 >= KELL_EXT_EMA20) return true;
  return atr != null && close >= ema10 + atr * KELL_EXT_ATR;
}

/** Daily EMA(10/20) trend, Base 'n Break / Wedge Pop, Crossback exit, and extension caution. */
export function readOliverKell(bars: KellBar[], sourceNote = ""): KellReading | null {
  if (bars.length < KELL_MIN_BARS) return null;
  const closes = bars.map((bar) => bar.close);
  const ema10 = emaSeries(closes, KELL_EMA_FAST);
  const ema20 = emaSeries(closes, KELL_EMA_SLOW);
  const last = bars.length - 1;
  const fast = ema10[last];
  const slow = ema20[last];
  if (fast == null || slow == null || !(fast > 0) || !(slow > 0)) return null;
  const close = bars[last].close;
  const alignment: KellAlignment =
    close > fast && close > slow && fast > slow ? "bull" : close < fast && close < slow && fast < slow ? "bear" : "mixed";
  const atr = wilderAtr(bars);
  const rvol = relativeVolume(bars, last);
  const volumeOk = rvol != null && rvol >= KELL_RVOL;
  const base = baseBreak(bars, last, slow, atr);
  const wedge = wedgePop(bars, last);
  const bullBreak = alignment === "bull" && volumeOk;
  const baseHit = Boolean(bullBreak && base?.hit);
  const wedgeHit = Boolean(bullBreak && wedge?.hit);
  const overextended = alignment === "bull" && extended(close, fast, slow, atr);
  const crossback = crossedBack(closes, ema10, ema20, last);
  const swingLow = Math.min(...bars.slice(Math.max(0, last - 5), last + 1).map((bar) => bar.low));
  const patternLow = baseHit && base ? base.low : wedgeHit && wedge ? wedge.low : Math.min(slow, swingLow);
  const entry = moneyRound(close, "near");
  const stop = moneyRound(Math.min(patternLow, entry - moneyRound(entry, "near") * 0.002), "down");
  return {
    close,
    ema10: moneyRound(fast, "near"),
    ema20: moneyRound(slow, "near"),
    alignment,
    rvol: rvol != null ? Math.round(rvol * 10) / 10 : null,
    atr: atr != null ? Math.round(atr * 100) / 100 : null,
    baseBreak: baseHit && !overextended,
    wedgePop: wedgeHit && !overextended,
    crossback,
    overextended,
    entry,
    stop: stop > 0 && stop < entry ? stop : moneyRound(entry * 0.97, "down"),
    volumeOk,
    sourceNote,
  };
}

export function kellRiskSize(capital: number, riskPct: number, entry: number, stop: number): KellRiskSize | null {
  if (!(capital > 0) || !(riskPct > 0) || !(entry > stop) || !(stop > 0)) return null;
  const riskCash = capital * riskPct;
  const perShare = entry - stop;
  const shares = Math.min(Math.floor(riskCash / perShare), Math.floor(capital / entry));
  if (!(shares > 0)) return null;
  return {
    riskPct,
    riskCash: Math.round(riskCash * 100) / 100,
    perShare: Math.round(perShare * 100) / 100,
    shares,
    position: Math.round(shares * entry * 100) / 100,
  };
}

export function kellBadges(reading: KellReading): string[] {
  const badges: string[] = [];
  if (reading.baseBreak) badges.push(KELL_BASE);
  if (reading.wedgePop) badges.push(KELL_WEDGE);
  if (reading.crossback) badges.push(KELL_CROSSBACK);
  if (reading.overextended) badges.push(KELL_EXTENDED);
  return badges;
}

export function matchesKellFilter(reading: KellReading, filter: KellFilter): boolean {
  if (filter === "aligned") return reading.alignment === "bull";
  if (filter === "base") return reading.baseBreak;
  if (filter === "wedge") return reading.wedgePop;
  if (filter === "crossback") return reading.crossback;
  if (filter === "extended") return reading.overextended;
  return true;
}

export function kellTooltip(reading: KellReading): string {
  const rvol = reading.rvol != null ? `RVOL ${reading.rvol.toFixed(1)}×` : "RVOL —";
  const badges = kellBadges(reading);
  return [
    kellAlignmentLabel(reading.alignment),
    `EMA10 ${reading.ema10.toFixed(2)}`,
    `EMA20 ${reading.ema20.toFixed(2)}`,
    rvol,
    `دخول ${reading.entry.toFixed(2)}`,
    `وقف ${reading.stop.toFixed(2)}`,
    badges.join(" · "),
    reading.sourceNote,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function kellSourceNote(source: "tickerchart" | "yahoo" | "merged" | "none"): string {
  if (source === "yahoo") return "المصدر: ياهو .SR";
  if (source === "merged") return "المصدر: تيكرتشارت مع احتياطي ياهو .SR";
  if (source === "tickerchart") return "المصدر: تيكرتشارت";
  return "المصدر: غير متاح";
}
