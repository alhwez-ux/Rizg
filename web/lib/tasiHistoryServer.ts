import { parseOhlcBars, seriesStale, type OhlcBar, type SeriesSource } from "@/lib/dailySeries";
import { liveFeedIsFresh } from "@/lib/liveFeed";
import { readLiveFeed } from "@/lib/liveFeedStore";
import type { TasiHistory } from "@/lib/tasiHistory";

const CACHE_MS = 30 * 60_000;

let cache: { at: number; history: TasiHistory } | null = null;

function backendBase(): string {
  return (
    process.env.API_PROXY_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    (process.env.VERCEL ? "https://rizg-backend.onrender.com" : "http://127.0.0.1:8000")
  ).replace(/\/$/, "");
}

async function readTickChartTasi(): Promise<OhlcBar[]> {
  try {
    const response = await fetch(`${backendBase()}/api/v1/tickchart/closes/TASI`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const payload = (await response.json().catch(() => null)) as { bars?: unknown } | null;
    return response.ok ? parseOhlcBars(payload?.bars) : [];
  } catch {
    return [];
  }
}

async function liveTasiBar(): Promise<OhlcBar | null> {
  const live = await readLiveFeed();
  const price = live?.tasi?.price;
  if (!liveFeedIsFresh(live) || price == null || !(price > 0) || !live?.receivedAt) return null;
  const date = new Date(live.receivedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
  return { date, open: price, high: price, low: price, close: price, volume: live.tasi?.volume ?? null };
}

function sourceOf(tick: OhlcBar[]): SeriesSource {
  return tick.length ? "tickerchart" : "none";
}

/** TickChart TASI closes first; a live feed bar can complete the current session. */
export async function loadTasiHistoryServer(): Promise<TasiHistory> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS && cache.history.bars.length && !seriesStale(cache.history.bars)) {
    return cache.history;
  }
  const tick = await readTickChartTasi();
  let bars = tick;
  const live = await liveTasiBar();
  if (live && (!bars.length || bars[bars.length - 1].date < live.date)) bars = [...bars, live];
  else if (live && bars.length && bars[bars.length - 1].date === live.date) {
    const last = bars[bars.length - 1];
    bars = [...bars.slice(0, -1), { ...last, close: live.close, high: Math.max(last.high, live.close), low: Math.min(last.low, live.close) }];
  }
  const history: TasiHistory = {
    bars,
    source: sourceOf(tick),
    lastDate: bars.at(-1)?.date ?? null,
  };
  if (history.bars.length) cache = { at: now, history };
  return history.bars.length ? history : cache?.history ?? history;
}

export async function liveTasiValue(): Promise<number | null> {
  const live = await readLiveFeed();
  const price = live?.tasi?.price;
  return price != null && price > 0 ? price : null;
}
