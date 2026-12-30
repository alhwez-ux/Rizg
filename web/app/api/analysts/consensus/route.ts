import { NextRequest, NextResponse } from "next/server";

import { apiFetch } from "@/lib/api";
import { ANALYST_BOOK, buildAnalystConsensus, buildRollingConsensus, riyadhToday } from "@/lib/analystBook";
import { isDebtInstrument, isProhibitedStock } from "@/lib/shariah";
import { readLiveFeed } from "@/lib/liveFeedStore";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const pureOnly = request.nextUrl.searchParams.get("pure_only") === "true";
  const windowRaw = Number(request.nextUrl.searchParams.get("window_days") || "");
  const windowDays = Number.isFinite(windowRaw) && windowRaw >= 1 && windowRaw <= 30 ? windowRaw : 0;
  const today = riyadhToday();
  const symbols = ANALYST_BOOK.filter((item) => {
    if (isProhibitedStock(item.symbol) || isDebtInstrument(item.symbol)) return false;
    return item.valid_until >= today;
  }).map((item) => item.symbol);
  const lastPrices = await sessionReferencePrices(symbols);
  if (windowDays) {
    return NextResponse.json(buildRollingConsensus(pureOnly, today, lastPrices, windowDays));
  }
  return NextResponse.json(buildAnalystConsensus(pureOnly, today, lastPrices));
}

async function readTapePrices(path: string): Promise<Record<string, number>> {
  const response = await apiFetch(path, { timeoutMs: 45_000 });
  if (!response.ok) return {};
  const payload = (await response.json().catch(() => null)) as { data?: unknown } | null;
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const prices: Record<string, number> = {};
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const symbol = String(item.symbol || "").trim().toUpperCase();
    if (!/^\d{4}$/.test(symbol) || prices[symbol] != null) continue;
    const price = Number(item.last_price ?? item.price);
    if (Number.isFinite(price) && price > 0) prices[symbol] = price;
  }
  return prices;
}

/** Tape print first. A later book must not replace a price already taken. */
async function sessionReferencePrices(symbols: string[]): Promise<Record<string, number>> {
  const wanted = [...new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter((symbol) => /^\d{4}$/.test(symbol)))];
  const prices: Record<string, number> = {};
  const live = await readLiveFeed();
  for (const row of live?.stocks ?? []) {
    const symbol = String(row.symbol ?? "").trim().toUpperCase();
    if (/^\d{4}$/.test(symbol) && row.price > 0) prices[symbol] = row.price;
  }
  if (wanted.every((symbol) => prices[symbol] != null)) return prices;
  for (const path of ["/api/v1/tickchart/tape", "/api/v1/tickchart/market"]) {
    let book: Record<string, number> = {};
    try {
      book = await readTapePrices(path);
    } catch {
      book = {};
    }
    for (const symbol of wanted) {
      if (prices[symbol] == null && book[symbol] != null) prices[symbol] = book[symbol];
    }
    if (wanted.every((symbol) => prices[symbol] != null)) return prices;
  }
  return prices;
}
