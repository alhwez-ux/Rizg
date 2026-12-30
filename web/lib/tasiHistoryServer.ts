import { mergeSeries, parseOhlcBars, seriesStale, type OhlcBar, type SeriesSource } from "@/lib/dailySeries";
import { liveFeedIsFresh } from "@/lib/liveFeed";
import { readLiveFeed } from "@/lib/liveFeedStore";
import type { TasiHistory } from "@/lib/tasiHistory";

function localOnlyMode(): boolean {
  if (process.env.VERCEL) return false;
  return !/^(1|true|yes|on)$/i.test((process.env.RIZG_ALLOW_EXTERNAL ?? "").trim());
}

const CACHE_MS = 30 * 60_000;
const YAHOO_DAILY = "https://query1.finance.yahoo.com/v8/finance/chart/%5ETASI.SR?interval=1d&range=10y";
const YAHOO_HOURLY = "https://query1.finance.yahoo.com/v8/finance/chart/%5ETASI.SR?interval=1h&range=2y";
const YAHOO_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
  Accept: "application/json",
};

let cache: { at: number; history: TasiHistory } | null = null;

function backendBase(): string {
  return (
    process.env.API_PROXY_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    (process.env.VERCEL ? "https://rizg-backend.onrender.com" : "http://127.0.0.1:8000")
  ).replace(/\/$/, "");
}

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function riyadhDay(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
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

async function readYahooChart(_url: string): Promise<Array<{ date: string; open: number; high: number; low: number; close: number; volume: number | null }>> {
  return [];
}

function foldDaily(rows: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number | null }>): OhlcBar[] {
  const bars = new Map<string, OhlcBar>();
  for (const row of rows) {
    const prior = bars.get(row.date);
    if (!prior) {
      bars.set(row.date, { ...row });
      continue;
    }
    bars.set(row.date, {
      date: row.date,
      open: prior.open,
      high: Math.max(prior.high, row.high),
      low: Math.min(prior.low, row.low),
      close: row.close,
      volume: prior.volume != null || row.volume != null ? (prior.volume ?? 0) + (row.volume ?? 0) : null,
    });
  }
  return [...bars.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function readYahooTasi(): Promise<OhlcBar[]> {
  return [];
}

async function liveTasiBar(): Promise<OhlcBar | null> {
  const live = await readLiveFeed();
  const price = live?.tasi?.price;
  if (!liveFeedIsFresh(live) || price == null || !(price > 0) || !live?.receivedAt) return null;
  const date = new Date(live.receivedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
  return { date, open: price, high: price, low: price, close: price, volume: live.tasi?.volume ?? null };
}

function sourceOf(tick: OhlcBar[], yahoo: OhlcBar[]): SeriesSource {
  if (tick.length && yahoo.length) return "merged";
  if (tick.length) return "tickerchart";
  if (yahoo.length) return "yahoo";
  return "none";
}

/** TickChart TASI closes first; Yahoo fills a missing or stale index history. */
export async function loadTasiHistoryServer(): Promise<TasiHistory> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS && cache.history.bars.length && !seriesStale(cache.history.bars)) {
    return cache.history;
  }
  const tick = await readTickChartTasi();
  const yahoo: OhlcBar[] = [];
  let bars = tick;
  const live = await liveTasiBar();
  if (live && (!bars.length || bars[bars.length - 1].date < live.date)) bars = [...bars, live];
  else if (live && bars.length && bars[bars.length - 1].date === live.date) {
    const last = bars[bars.length - 1];
    bars = [...bars.slice(0, -1), { ...last, close: live.close, high: Math.max(last.high, live.close), low: Math.min(last.low, live.close) }];
  }
  const history: TasiHistory = {
    bars,
    source: sourceOf(tick, yahoo),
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
