import { NextResponse } from "next/server";

import { liveFeedIsFresh } from "@/lib/liveFeed";
import { readLiveFeed } from "@/lib/liveFeedStore";
import { TASI_QUOTE_FRESH_MS, isTasiTradingHours, tasiQuoteAgeMs } from "@/lib/tasiQuoteSource";

export const dynamic = "force-dynamic";

const YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart/%5ETASI.SR?interval=1m&range=1d";

type TasiQuote = {
  index: "TASI";
  value: number | null;
  change: number | null;
  changePercent: number | null;
  marketTime: string | null;
};

type TasiQuotePayload = TasiQuote & {
  cached: boolean;
  fetchedAt: string;
  feed?: "tickerchart-web" | "yahoo";
  liquidity?: number | null;
  turnover?: number | null;
  volume?: number | null;
  trades?: number | null;
  advances?: number | null;
  declines?: number | null;
  unchanged?: number | null;
  marketFlowPct?: number | null;
};

let cached: { at: number; quote: TasiQuote } | null = null;
const CACHE_MS = 8_000;

function toFinite(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function payload(quote: TasiQuote, fromCache: boolean): TasiQuotePayload {
  return { ...quote, cached: fromCache, fetchedAt: new Date().toISOString() };
}

function cacheStillUsable(now: Date): boolean {
  if (!cached || now.getTime() - cached.at >= CACHE_MS) return false;
  if (!isTasiTradingHours(now)) return true;
  const age = tasiQuoteAgeMs(cached.quote.marketTime, now);
  return age != null && age <= TASI_QUOTE_FRESH_MS;
}

export async function GET(request: Request) {
  const live = await readLiveFeed();
  if (liveFeedIsFresh(live) && live?.tasi?.price) {
    return NextResponse.json(
      {
        index: "TASI",
        value: live.tasi.price,
        change: live.tasi.change,
        changePercent: live.tasi.changePct,
        marketTime: live.tasi.timestamp || live.receivedAt,
        cached: false,
        fetchedAt: live.receivedAt,
        feed: "tickerchart-web",
        liquidity: live.tasi.turnover ?? live.tasi.liquidity,
        turnover: live.tasi.turnover ?? live.tasi.liquidity,
        volume: live.tasi.volume,
        trades: live.tasi.trades,
        advances: live.tasi.advances,
        declines: live.tasi.declines,
        unchanged: live.tasi.unchanged,
        marketFlowPct: live.tasi.marketFlowPct,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const bust = new URL(request.url).searchParams.get("bust");
  const now = new Date();
  if (!bust && cacheStillUsable(now) && cached) {
    return NextResponse.json({ ...payload(cached.quote, true), feed: "yahoo" }, { headers: { "Cache-Control": "private, no-store" } });
  }

  try {
    const yahooUrl = bust ? `${YAHOO_CHART}&_=${encodeURIComponent(bust)}` : YAHOO_CHART;
    const response = await fetch(yahooUrl, {
      cache: "no-store",
      headers: {
        "User-Agent": "Mozilla/5.0 RizgRadar",
        Accept: "application/json",
      },
    });
    if (!response.ok) {
      throw new Error(`yahoo_${response.status}`);
    }
    const body = (await response.json()) as {
      chart?: {
        result?: Array<{
          meta?: Record<string, unknown>;
          timestamp?: number[];
          indicators?: { quote?: Array<{ close?: Array<number | null> }> };
        }>;
      };
    };
    const chart = body.chart?.result?.[0] ?? {};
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
    return NextResponse.json({ ...payload(quote, false), feed: "yahoo" }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    if (cached) return NextResponse.json({ ...payload(cached.quote, true), feed: "yahoo" }, { headers: { "Cache-Control": "private, no-store" } });
    return NextResponse.json(
      { index: "TASI", value: null, change: null, changePercent: null, marketTime: null, cached: false, fetchedAt: new Date().toISOString() },
      { status: 502, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
