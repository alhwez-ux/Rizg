import { nowRiyadh } from "@/lib/tasiClock";

export type LeaderInterval = "15m" | "30m";

export type IntradayWindow = "closed" | "preopen" | "opening" | "active";

export const INTRADAY_WINDOW_LABEL: Record<IntradayWindow, string> = {
  closed: "خارج جلسة التداول",
  preopen: "مزاد الافتتاح · لا إشارات دخول",
  opening: "تذبذب افتتاح / ترقب",
  active: "إشارات الدخول مفعّلة",
};

/** Riyadh session windows: 09:30–10:00 opening auction, 10:00–10:15 volatile first bar, 10:15–15:00 active entries. */
export function intradayWindow(now: Date = new Date()): IntradayWindow {
  const riyadh = nowRiyadh(now);
  const weekday = riyadh.getUTCDay();
  if (weekday === 5 || weekday === 6) return "closed";
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  if (minutes >= 9 * 60 + 30 && minutes < 10 * 60) return "preopen";
  if (minutes >= 10 * 60 && minutes < 10 * 60 + 15) return "opening";
  if (minutes >= 10 * 60 + 15 && minutes <= 15 * 60) return "active";
  return "closed";
}

export interface IntradayBar {
  at: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export const EMA_FAST = 9;
export const EMA_SLOW = 20;
export const RSI_PERIOD = 14;
export const RSI_LOW = 40;
export const RSI_HIGH = 65;
export const RSI_EXIT = 70;
export const RVOL_MIN = 1.2;
export const VOLUME_SMA = 20;
/** Bar value (volume × close) a leader needs; thinner names are ranked down, not dropped. */
export const MIN_BAR_VALUE_SAR = 2_000_000;
export const SWING_LOW_BARS = 3;

export interface LeaderReading {
  emaFast: number;
  emaSlow: number;
  momentumUp: boolean;
  crossedUp: boolean;
  rsi: number | null;
  rvol: number | null;
  barValue: number;
  liquid: boolean;
  /** EMA 9/20 cross up + RSI 40–65 + RVOL > 1.2 + bar value above the floor, inside the 10:15–15:00 window. */
  entry: boolean;
  /** Setup is met but the clock is in the auction or the 10:00–10:15 opening bar. */
  waiting: boolean;
  score: number;
  exitReasons: string[];
}

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function parseIntradayBars(raw: unknown): IntradayBar[] {
  if (!Array.isArray(raw)) return [];
  const bars: IntradayBar[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const open = positive(row.open);
    const high = positive(row.high);
    const low = positive(row.low);
    const close = positive(row.close);
    const at = String(row.at ?? row.date ?? "");
    if (at.length < 16 || open == null || high == null || low == null || close == null) continue;
    bars.push({ at, open, high, low, close, volume: positive(row.volume) ?? 0 });
  }
  return bars.sort((a, b) => a.at.localeCompare(b.at));
}

export function ema(values: number[], period: number): number[] {
  const out: number[] = [];
  const k = 2 / (period + 1);
  values.forEach((value, index) => {
    out.push(index === 0 ? value : value * k + out[index - 1] * (1 - k));
  });
  return out;
}

export function wilderRsi(closes: number[], period = RSI_PERIOD): number | null {
  if (closes.length <= period) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gain += delta;
    else loss -= delta;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < closes.length; i += 1) {
    const delta = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(delta, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-delta, 0)) / period;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

/** Leader / safe-liquidity reading on the last intraday bar; `entryLow` is the scalp stop when known. */
export function leaderReading(bars: IntradayBar[] | null | undefined, entryLow: number | null = null, now: Date = new Date()): LeaderReading | null {
  if (!Array.isArray(bars) || bars.length < EMA_SLOW + 2) return null;
  const closes = bars.map((bar) => bar.close);
  const fast = ema(closes, EMA_FAST);
  const slow = ema(closes, EMA_SLOW);
  const last = bars.length - 1;
  const bar = bars[last];
  const momentumUp = fast[last] > slow[last];
  const crossedUp = momentumUp && fast[last - 1] <= slow[last - 1];
  const crossedDown = !momentumUp && fast[last - 1] >= slow[last - 1];
  const rsi = wilderRsi(closes);
  const prior = bars.slice(Math.max(0, last - VOLUME_SMA), last).map((item) => item.volume).filter((v) => v > 0);
  const average = prior.length >= VOLUME_SMA / 2 ? prior.reduce((sum, v) => sum + v, 0) / prior.length : null;
  const rvol = average && average > 0 ? bar.volume / average : null;
  const barValue = bar.volume * bar.close;
  const liquid = barValue > MIN_BAR_VALUE_SAR;
  const rsiZone = rsi != null && rsi > RSI_LOW && rsi < RSI_HIGH;
  const volumeOk = rvol != null && rvol > RVOL_MIN;
  const setup = crossedUp && rsiZone && volumeOk && liquid;
  const phase = intradayWindow(now);
  const entry = setup && phase === "active";
  const waiting = setup && (phase === "preopen" || phase === "opening");

  const swingLow = Math.min(...bars.slice(Math.max(0, last - SWING_LOW_BARS), last).map((item) => item.low));
  const exitReasons: string[] = [];
  if (!momentumUp) exitReasons.push(crossedDown ? "تقاطع EMA 9 تحت EMA 20" : "EMA 9 < EMA 20");
  if (rsi != null && rsi > RSI_EXIT) exitReasons.push("RSI > 70");
  if (Number.isFinite(swingLow) && bar.close < swingLow) exitReasons.push("كسر قاع آخر 3 شموع");
  else if (entryLow != null && bar.close < entryLow) exitReasons.push("كسر قاع الدخول");

  const score = Math.round(
    (momentumUp ? 30 : 0) +
      (crossedUp ? 10 : 0) +
      (rsiZone ? 20 : 0) +
      (rvol == null ? 0 : Math.min(20, (rvol / RVOL_MIN) * 16)) +
      (liquid ? 20 : Math.min(15, (barValue / MIN_BAR_VALUE_SAR) * 15)) -
      exitReasons.length * 15,
  );

  return {
    emaFast: fast[last],
    emaSlow: slow[last],
    momentumUp,
    crossedUp,
    rsi,
    rvol,
    barValue,
    liquid,
    entry,
    waiting,
    score: Math.max(0, Math.min(100, score)),
    exitReasons,
  };
}

const TTL_MS = 5 * 60_000;
const cache = new Map<string, { at: number; bars: IntradayBar[] }>();
const inflight = new Map<string, Promise<IntradayBar[]>>();

export function fetchIntradayBars(symbol: string, interval: LeaderInterval): Promise<IntradayBar[]> {
  const key = `${symbol}:${interval}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.bars);
  const pending = inflight.get(key);
  if (pending) return pending;
  const task = fetch(`/api/market/history/${encodeURIComponent(symbol)}?interval=${interval}`, { cache: "no-store", credentials: "include" })
    .then(async (response) => {
      const payload = (await response.json().catch(() => null)) as {
        bars?: unknown;
        interval?: unknown;
        shortSeries?: unknown;
      } | null;
      const echoed = String(payload?.interval ?? interval).trim().toLowerCase();
      const bars =
        response.ok && echoed === interval && payload?.shortSeries !== true ? parseIntradayBars(payload?.bars) : [];
      cache.set(key, { at: Date.now(), bars });
      return bars;
    })
    .catch(() => cache.get(key)?.bars ?? [])
    .finally(() => inflight.delete(key));
  inflight.set(key, task);
  return task;
}
