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

async function readYahooChart(url: string): Promise<Array<{ date: string; open: number; high: number; low: number; close: number; volume: number | null }>> {
  const response = await fetch(url, {
    cache: "no-store",
    headers: YAHOO_HEADERS,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => null)) as {
    chart?: { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<Record<string, unknown[]>> } }> };
  } | null;
  const result = payload?.chart?.result?.[0];
  const stamps = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0] ?? {};
  const rows: Array<{ date: string; open: number; high: number; low: number; close: number; volume: number | null }> = [];
  for (let index = 0; index < stamps.length; index += 1) {
    const open = positive(quote.open?.[index]);
    const high = positive(quote.high?.[index]);
    const low = positive(quote.low?.[index]);
    const close = positive(quote.close?.[index]);
    if (open == null || high == null || low == null || close == null) continue;
    if (high < low || high < Math.max(open, close) || low > Math.min(open, close)) continue;
    rows.push({
      date: riyadhDay(stamps[index]),
      open,
      high,
      low,
      close,
      volume: positive(quote.volume?.[index]),
    });
  }
  return rows;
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
  if (localOnlyMode()) return [];
  try {
    const daily = foldDaily(await readYahooChart(YAHOO_DAILY));
    if (daily.length >= 60 && !seriesStale(daily)) return daily;
    const hourly = foldDaily(await readYahooChart(YAHOO_HOURLY));
    return hourly.length > daily.length ? hourly : daily;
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
  const needYahoo = tick.length < 60 || seriesStale(tick);
  const yahoo = needYahoo ? await readYahooTasi() : [];
  let bars = tick.length && yahoo.length ? mergeSeries(tick, yahoo) : tick.length ? tick : yahoo;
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
