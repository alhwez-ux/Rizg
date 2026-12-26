import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

type HistoryBar = { date: string; open: number; high: number; low: number; close: number; volume: number | null };

const CACHE_MS = 30 * 60_000;
let cache: { at: number; bars: HistoryBar[] } | null = null;

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function riyadhDay(unix: number): string {
  return new Date(unix * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
}

/** Daily TASI candles from Yahoo `^TASI.SR` for the 60–90 session channel. */
async function fetchTasiDaily(): Promise<HistoryBar[]> {
  const response = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/%5ETASI.SR?interval=1d&range=6mo", {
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
    bars.set(riyadhDay(stamps[index]), {
      date: riyadhDay(stamps[index]),
      open,
      high,
      low,
      close,
      volume: positive(quote.volume?.[index]),
    });
  }
  return [...bars.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export async function GET() {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) {
    return NextResponse.json({ success: true, source: "yahoo", count: cache.bars.length, bars: cache.bars });
  }
  try {
    const bars = await fetchTasiDaily();
    if (bars.length) cache = { at: now, bars };
    return NextResponse.json({ success: bars.length > 0, source: "yahoo", count: bars.length, bars });
  } catch {
    return NextResponse.json({ success: false, source: "yahoo", count: 0, bars: [] }, { status: 502 });
  }
}
