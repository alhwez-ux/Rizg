import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart/%5ETASI.SR?interval=1m&range=1d";

type TasiQuote = {
  index: "TASI";
  value: number | null;
  change: number | null;
  changePercent: number | null;
  marketTime: string | null;
};

let cached: { at: number; quote: TasiQuote } | null = null;
const CACHE_MS = 8_000;

function toFinite(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET() {
  if (cached && Date.now() - cached.at < CACHE_MS) {
    return NextResponse.json(cached.quote);
  }

  try {
    const response = await fetch(YAHOO_CHART, {
      cache: "no-store",
      headers: {
        "User-Agent": "Mozilla/5.0 RizgRadar",
        Accept: "application/json",
      },
    });
    if (!response.ok) {
      throw new Error(`yahoo_${response.status}`);
    }
    const payload = (await response.json()) as {
      chart?: {
        result?: Array<{
          meta?: Record<string, unknown>;
          timestamp?: number[];
          indicators?: { quote?: Array<{ close?: Array<number | null> }> };
        }>;
      };
    };
    const chart = payload.chart?.result?.[0] ?? {};
    const meta = chart.meta ?? {};
    const previous = toFinite(meta.chartPreviousClose ?? meta.previousClose);
    let moment = toFinite(meta.regularMarketTime);
    let value = toFinite(meta.regularMarketPrice);
    const stamps = Array.isArray(chart.timestamp) ? chart.timestamp : [];
    const closes = chart.indicators?.quote?.[0]?.close ?? [];
    stamps.forEach((stamp, index) => {
      const close = toFinite(closes[index]);
      const time = toFinite(stamp);
      if (close == null || close <= 0 || time == null) return;
      if (moment == null || time > moment) {
        moment = time;
        value = close;
      }
    });
    const quotedChange = moment == null || moment === toFinite(meta.regularMarketTime) ? toFinite(meta.regularMarketChange) : null;
    const change =
      quotedChange ??
      (value != null && previous != null ? value - previous : null);
    const quotedPercent = quotedChange != null ? toFinite(meta.regularMarketChangePercent) : null;
    const changePercent =
      quotedPercent ??
      (change != null && previous != null && previous !== 0 ? (change / previous) * 100 : null);
    const marketTime = moment != null && moment > 0 ? new Date(moment * 1000).toISOString() : null;

    const quote: TasiQuote = { index: "TASI", value, change, changePercent, marketTime };
    cached = { at: Date.now(), quote };
    return NextResponse.json(quote, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    if (cached) return NextResponse.json(cached.quote, { headers: { "Cache-Control": "private, no-store" } });
    return NextResponse.json(
      { index: "TASI", value: null, change: null, changePercent: null, marketTime: null },
      { status: 502, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
