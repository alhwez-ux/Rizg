import { NextResponse } from "next/server";

import { API_BASE } from "@/lib/api";

export const dynamic = "force-dynamic";

type HistoryBar = { date: string; open: number; high: number; low: number; close: number; volume: number | null };

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseBars(raw: unknown): HistoryBar[] {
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
    bars.set(date, { date, open, high, low, close, volume: positive(row.volume) });
  }
  return [...bars.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export async function GET(_request: Request, context: { params: Promise<{ symbol: string }> }) {
  const { symbol: raw } = await context.params;
  const symbol = String(raw ?? "").trim().toUpperCase();
  if (!/^\d{4}$/.test(symbol) && symbol !== "TASI") {
    return NextResponse.json({ success: false, bars: [] }, { status: 400 });
  }
  try {
    const response = await fetch(`${API_BASE}/api/v1/tickchart/closes/${encodeURIComponent(symbol)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
    const payload = (await response.json().catch(() => null)) as { bars?: unknown } | null;
    const bars = response.ok ? parseBars(payload?.bars) : [];
    return NextResponse.json({
      success: bars.length > 0,
      symbol,
      interval: "1d",
      source: "tickerchart",
      count: bars.length,
      bars,
    });
  } catch {
    return NextResponse.json({ success: false, symbol, source: "tickerchart", count: 0, bars: [] }, { status: 502 });
  }
}
