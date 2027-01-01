import { activeSessionDate } from "@/lib/liquidityGuard";

export interface OhlcBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export type SeriesSource = "tickerchart" | "yahoo" | "merged" | "none";

export interface DailySeries {
  bars: OhlcBar[];
  source: SeriesSource;
  lastDate: string | null;
}

/** Bars a full displaced Ichimoku cloud needs (52 + 26). */
export const FULL_SERIES_BARS = 78;
/** TickChart history older than this many calendar days behind the active session is stale. */
const STALE_DAYS = 5;
const TTL_MS = 30 * 60_000;
const CONCURRENCY = 4;

const cache = new Map<string, { at: number; series: DailySeries }>();
const inflight = new Map<string, Promise<DailySeries>>();
const completeCache = new Map<string, { at: number; series: DailySeries }>();
const completeInflight = new Map<string, Promise<DailySeries>>();
const queue: Array<() => void> = [];
let running = 0;

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function parseOhlcBars(raw: unknown): OhlcBar[] {
  if (!Array.isArray(raw)) return [];
  const bars = new Map<string, OhlcBar>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const date = String(row.date ?? row.session_date ?? "").slice(0, 10);
    const open = positive(row.open);
    const high = positive(row.high);
    const low = positive(row.low);
    const close = positive(row.close);
    if (date.length < 10 || open == null || high == null || low == null || close == null) continue;
    if (high < low || high < Math.max(open, close) || low > Math.min(open, close)) continue;
    bars.set(date, { date, open, high, low, close, volume: positive(row.volume) });
  }
  return [...bars.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export function seriesStale(bars: OhlcBar[], now: Date = new Date()): boolean {
  const last = bars.at(-1)?.date;
  if (!last) return true;
  return daysBetween(last, activeSessionDate(now)) > STALE_DAYS;
}

/** TickChart bars win on the same day; Yahoo fills missing days. */
export function mergeSeries(primary: OhlcBar[], fallback: OhlcBar[]): OhlcBar[] {
  const merged = new Map<string, OhlcBar>();
  for (const bar of fallback) merged.set(bar.date, bar);
  for (const bar of primary) merged.set(bar.date, bar);
  return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function readTickChart(symbol: string, complete = false): Promise<OhlcBar[]> {
  try {
    const query = complete ? "interval=1d&complete=1" : "interval=1d";
    const response = await fetch(`/api/market/history/${encodeURIComponent(symbol)}?${query}`, {
      cache: "no-store",
      credentials: "include",
      signal: AbortSignal.timeout(complete ? 18_000 : 12_000),
    });
    const payload = (await response.json().catch(() => null)) as { bars?: unknown } | null;
    return response.ok ? parseOhlcBars(payload?.bars) : [];
  } catch {
    return [];
  }
}

/** Yahoo is not a live quote or index source. Historical Yahoo fetch stays off. */
async function readYahoo(_symbol: string): Promise<OhlcBar[]> {
  return [];
}

async function load(symbol: string, complete = false): Promise<DailySeries> {
  const tick = await readTickChart(symbol, complete);
  if (tick.length) {
    return { bars: tick, source: "tickerchart", lastDate: tick.at(-1)?.date ?? null };
  }
  const yahoo = await readYahoo(symbol);
  return { bars: yahoo, source: yahoo.length ? "yahoo" : "none", lastDate: yahoo.at(-1)?.date ?? null };
}

function schedule<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      running += 1;
      task()
        .then(resolve, reject)
        .finally(() => {
          running -= 1;
          queue.shift()?.();
        });
    };
    if (running < CONCURRENCY) run();
    else queue.push(run);
  });
}

/** Daily OHLC for one symbol from the TickChart historical series. Yahoo live quotes stay off. Cached and deduped. */
export function fetchDailySeries(symbol: string): Promise<DailySeries> {
  const ticker = symbol.trim().toUpperCase();
  const hit = cache.get(ticker);
  if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.series);
  const pending = inflight.get(ticker);
  if (pending) return pending;
  const task = schedule(() => load(ticker))
    .then((series) => {
      cache.set(ticker, { at: Date.now(), series });
      return series;
    })
    .finally(() => inflight.delete(ticker));
  inflight.set(ticker, task);
  return task;
}

export function cachedDailySeries(symbol: string): DailySeries | null {
  return cache.get(symbol.trim().toUpperCase())?.series ?? null;
}

/** Candle radar series: TickChart sessions completed through the latest daily bars. */
export function fetchCompletedDailySeries(symbol: string): Promise<DailySeries> {
  const ticker = symbol.trim().toUpperCase();
  const hit = completeCache.get(ticker);
  if (hit && Date.now() - hit.at < TTL_MS) return Promise.resolve(hit.series);
  const pending = completeInflight.get(ticker);
  if (pending) return pending;
  const task = schedule(() => load(ticker, true))
    .then((series) => {
      completeCache.set(ticker, { at: Date.now(), series });
      return series;
    })
    .finally(() => completeInflight.delete(ticker));
  completeInflight.set(ticker, task);
  return task;
}
