import { NextResponse } from "next/server";

import { liveFeedAgeMs, liveFeedCoverage, liveFeedIsFresh, parseLiveFeedBody, bridgeTokenMatches, LIVE_FEED_SOURCE, type LiveFeedSnapshot, type LiveStockQuote } from "@/lib/liveFeed";
import { readLiveFeed, writeLiveFeed } from "@/lib/liveFeedStore";

export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Rizg-Bridge-Token",
  "Cache-Control": "private, no-store",
};

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: CORS });
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function GET(request: Request) {
  const snapshot = await readLiveFeed();
  const now = new Date();
  const live = liveFeedIsFresh(snapshot, now);
  const coverage = liveFeedCoverage(snapshot);
  return json({
    live,
    fallback: !live,
    source: live ? LIVE_FEED_SOURCE : null,
    ageMs: liveFeedAgeMs(snapshot?.receivedAt, now),
    receivedAt: snapshot?.receivedAt ?? null,
    tasi: snapshot?.tasi ?? null,
    stocks: snapshot?.stocks ?? [],
    stockCount: coverage.stockCount,
    expectedCount: coverage.expectedCount,
    incomplete: live ? coverage.incomplete : false,
    fidelity: snapshot?.fidelity ?? "watch",
    authorized: bridgeTokenMatches(request),
  });
}

export async function POST(request: Request) {
  const payload = await request.json().catch(() => null);
  const parsed = parseLiveFeedBody(payload);
  if (!bridgeTokenMatches(request, parsed.token)) {
    return json({ message: "unauthorized" }, 401);
  }
  if (!parsed.tasi && parsed.stocks.length === 0) {
    return json({ message: "empty_feed" }, 422);
  }
  const previous = await readLiveFeed();
  const snapshot: LiveFeedSnapshot = {
    source: LIVE_FEED_SOURCE,
    receivedAt: new Date().toISOString(),
    tasi: parsed.tasi ?? previous?.tasi ?? null,
    stocks: parsed.stocks.length ? mergeStocks(previous?.stocks ?? [], parsed.stocks) : previous?.stocks ?? [],
    fidelity: parsed.fidelity,
    expectedCount: parsed.expectedCount ?? previous?.expectedCount ?? null,
  };
  await writeLiveFeed(snapshot);
  const coverage = liveFeedCoverage(snapshot);
  return json({
    ok: true,
    live: true,
    source: LIVE_FEED_SOURCE,
    receivedAt: snapshot.receivedAt,
    stockCount: coverage.stockCount,
    expectedCount: coverage.expectedCount,
    incomplete: coverage.incomplete,
    fidelity: snapshot.fidelity,
    tasi: snapshot.tasi,
  });
}

function mergeStocks(previous: LiveStockQuote[], next: LiveStockQuote[]) {
  const map = new Map(previous.map((row) => [row.symbol, row]));
  for (const row of next) map.set(row.symbol, row);
  return [...map.values()];
}
