import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type HistoryBar = { date: string; open: number; high: number; low: number; close: number; volume: number | null };

const CACHE_MS = 30 * 60_000;
const cache = new Map<string, { at: number; bars: HistoryBar[] }>();

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function riyadhDay(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
}

const INTERVALS: Record<string, { range: string; ttl: number }> = {
  "1d": { range: "1y", ttl: CACHE_MS },
  "15m": { range: "5d", ttl: 5 * 60_000 },
  "30m": { range: "1mo", ttl: 5 * 60_000 },
};

function riyadhStamp(unix: number): string {
  const riyadh = new Date(unix * 1000 + 3 * 3_600_000);
  return `${riyadh.toISOString().slice(0, 16)}+03:00`;
}

/** OHLC from Yahoo Finance `.SR`: daily as the TickChart-history fallback, 15m/30m for intraday presets. */
async function fetchYahooDaily(symbol: string, interval = "1d"): Promise<HistoryBar[]> {
  const spec = INTERVALS[interval] ?? INTERVALS["1d"];
  const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}.SR?interval=${interval}&range=${spec.range}`, {
    cache: "no-store",
    headers: { "User-Agent": "Mozilla/5.0 RizgRadar", Accept: "application/json" },
  });
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => null)) as {
    chart?: { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<Record<string, unknown[]>> } }> };
  } | null;
  const result = payload?.chart?.result?.[0];
  const stamps = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0] ?? {};
  const bars = new Map<string, HistoryBar>();
  for (let index = 0; index < stamps.length; index += 1) {
    const open = positive(quote.open?.[index]);
    const high = positive(quote.high?.[index]);
    const low = positive(quote.low?.[index]);
    const close = positive(quote.close?.[index]);
    if (open == null || high == null || low == null || close == null) continue;
    if (high < low || high < Math.max(open, close) || low > Math.min(open, close)) continue;
    const date = interval === "1d" ? riyadhDay(stamps[index]) : riyadhStamp(stamps[index]);
    bars.set(date, { date, open, high, low, close, volume: positive(quote.volume?.[index]) });
  }
  return [...bars.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export async function GET(request: Request, context: { params: Promise<{ symbol: string }> }) {
  const { symbol: raw } = await context.params;
  const symbol = String(raw ?? "").trim().toUpperCase();
  if (!/^\d{4}$/.test(symbol)) return NextResponse.json({ success: false, bars: [] }, { status: 400 });
  const asked = new URL(request.url).searchParams.get("interval") ?? "1d";
  const interval = asked in INTERVALS ? asked : "1d";
  const key = `${symbol}:${interval}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < INTERVALS[interval].ttl) {
    return NextResponse.json({ success: true, symbol, interval, source: "yahoo", count: hit.bars.length, bars: hit.bars });
  }
  try {
    const bars = await fetchYahooDaily(symbol, interval);
    if (bars.length) cache.set(key, { at: Date.now(), bars });
    return NextResponse.json({ success: bars.length > 0, symbol, interval, source: "yahoo", count: bars.length, bars });
  } catch {
    return NextResponse.json({ success: false, symbol, source: "yahoo", count: 0, bars: [] }, { status: 502 });
  }
}
