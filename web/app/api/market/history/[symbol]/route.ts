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

/** Daily OHLC from Yahoo Finance `.SR`; the fallback when TickChart history is missing or behind. */
async function fetchYahooDaily(symbol: string): Promise<HistoryBar[]> {
  const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}.SR?interval=1d&range=1y`, {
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
    const date = riyadhDay(stamps[index]);
    bars.set(date, { date, open, high, low, close, volume: positive(quote.volume?.[index]) });
  }
  return [...bars.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export async function GET(_request: Request, context: { params: Promise<{ symbol: string }> }) {
  const { symbol: raw } = await context.params;
  const symbol = String(raw ?? "").trim().toUpperCase();
  if (!/^\d{4}$/.test(symbol)) return NextResponse.json({ success: false, bars: [] }, { status: 400 });
  const hit = cache.get(symbol);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    return NextResponse.json({ success: true, symbol, source: "yahoo", count: hit.bars.length, bars: hit.bars });
  }
  try {
    const bars = await fetchYahooDaily(symbol);
    if (bars.length) cache.set(symbol, { at: Date.now(), bars });
    return NextResponse.json({ success: bars.length > 0, symbol, source: "yahoo", count: bars.length, bars });
  } catch {
    return NextResponse.json({ success: false, symbol, source: "yahoo", count: 0, bars: [] }, { status: 502 });
  }
}
