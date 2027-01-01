import { readFile } from "node:fs/promises";
import path from "node:path";

import { NextResponse } from "next/server";

import { API_BASE } from "@/lib/api";
import { completeDailyBars, readYahooDailyBars } from "@/lib/candleHistory";

export const dynamic = "force-dynamic";

type HistoryBar = {
  date: string;
  at?: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};

const DAILY = new Set(["", "1d", "1day", "d", "daily"]);
const INTRADAY_MIN_BARS = 22;

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseDailyBars(raw: unknown): HistoryBar[] {
  if (!Array.isArray(raw)) return [];
  const bars = new Map<string, HistoryBar>();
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

function parseIntradayBars(raw: unknown): HistoryBar[] {
  if (!Array.isArray(raw)) return [];
  const bars: HistoryBar[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const stamp = String(row.at ?? row.date ?? "");
    if (stamp.length < 16) continue;
    const open = positive(row.open);
    const high = positive(row.high);
    const low = positive(row.low);
    const close = positive(row.close);
    if (open == null || high == null || low == null || close == null) continue;
    if (high < low || high < Math.max(open, close) || low > Math.min(open, close)) continue;
    bars.push({
      date: stamp.slice(0, 10),
      at: stamp,
      open,
      high,
      low,
      close,
      volume: positive(row.volume),
    });
  }
  return bars.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

function mergeDaily(primary: HistoryBar[], fallback: HistoryBar[]): HistoryBar[] {
  const bars = new Map<string, HistoryBar>();
  for (const bar of fallback) bars.set(bar.date, bar);
  for (const bar of primary) bars.set(bar.date, bar);
  return [...bars.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown;
  } catch {
    return null;
  }
}

async function bundledDailyBars(symbol: string): Promise<HistoryBar[]> {
  const roots = [path.join(process.cwd(), "data"), path.join(process.cwd(), "..", "data")];
  let cache: HistoryBar[] = [];
  let daily: HistoryBar[] = [];
  for (const root of roots) {
    if (!cache.length) {
      const payload = await readJson(path.join(root, "ohlc_cache", `${symbol}.json`));
      const rows = payload && typeof payload === "object" ? (payload as { bars?: unknown }).bars : null;
      cache = parseDailyBars(rows);
    }
    if (!daily.length) {
      const payload = await readJson(path.join(root, "tickchart_daily.json"));
      const book = payload && typeof payload === "object" ? (payload as { bars?: unknown }).bars : null;
      const rows = book && typeof book === "object" ? (book as Record<string, unknown>)[symbol] : null;
      daily = parseDailyBars(rows);
    }
    if (cache.length || daily.length) break;
  }
  return mergeDaily(daily, cache).slice(-90);
}

function requestedInterval(request: Request): string {
  const raw = new URL(request.url).searchParams.get("interval");
  return String(raw ?? "1d").trim().toLowerCase() || "1d";
}

function wantsCompleteCandles(request: Request): boolean {
  const raw = new URL(request.url).searchParams.get("complete");
  return raw === "1" || raw === "true";
}

async function completedDailyBars(symbol: string, bars: HistoryBar[]): Promise<HistoryBar[]> {
  const gaps = await readYahooDailyBars(symbol);
  if (!gaps.length) return bars;
  return completeDailyBars(bars, gaps).slice(-90);
}

export async function GET(request: Request, context: { params: Promise<{ symbol: string }> }) {
  const { symbol: raw } = await context.params;
  const symbol = String(raw ?? "").trim().toUpperCase();
  const interval = requestedInterval(request);
  if (!/^\d{4}$/.test(symbol) && symbol !== "TASI") {
    return NextResponse.json({ success: false, bars: [], interval, shortSeries: true }, { status: 400 });
  }
  const daily = DAILY.has(interval);
  try {
    const query = daily ? "" : `?interval=${encodeURIComponent(interval)}`;
    const response = await fetch(`${API_BASE}/api/v1/tickchart/closes/${encodeURIComponent(symbol)}${query}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    const payload = (await response.json().catch(() => null)) as {
      bars?: unknown;
      interval?: unknown;
      shortSeries?: unknown;
    } | null;
    if (!daily) {
      const echoed = String(payload?.interval ?? interval).trim().toLowerCase();
      const bars = response.ok && echoed === interval ? parseIntradayBars(payload?.bars) : [];
      const shortSeries = bars.length < INTRADAY_MIN_BARS;
      return NextResponse.json({
        success: !shortSeries,
        symbol,
        interval,
        source: "tickerchart",
        shortSeries,
        count: bars.length,
        bars: shortSeries ? [] : bars,
        reason: shortSeries ? "intraday_unavailable" : null,
      });
    }
    const remote = response.ok ? parseDailyBars(payload?.bars) : [];
    const stored = remote.length >= 78 ? remote : mergeDaily(remote, await bundledDailyBars(symbol));
    const bars = wantsCompleteCandles(request) ? await completedDailyBars(symbol, stored) : stored;
    return NextResponse.json({
      success: bars.length > 0,
      symbol,
      interval: "1d",
      source: "tickerchart",
      shortSeries: bars.length < 78,
      count: bars.length,
      bars,
    });
  } catch {
    if (daily) {
      const stored = await bundledDailyBars(symbol);
      const bars = wantsCompleteCandles(request) ? await completedDailyBars(symbol, stored) : stored;
      if (bars.length) {
        return NextResponse.json({
          success: true,
          symbol,
          interval: "1d",
          source: "tickerchart",
          shortSeries: bars.length < 78,
          count: bars.length,
          bars,
        });
      }
    }
    return NextResponse.json(
      {
        success: false,
        symbol,
        interval: daily ? "1d" : interval,
        source: "tickerchart",
        shortSeries: true,
        count: 0,
        bars: [],
        reason: daily ? "history_unavailable" : "intraday_unavailable",
      },
      { status: 502 },
    );
  }
}
