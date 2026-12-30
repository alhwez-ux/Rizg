import { NextResponse } from "next/server";

import { liveFeedAgeMs, liveFeedCoverage, liveFeedIsFresh, parseLiveFeedBody, bridgeTokenMatches, LIVE_FEED_SOURCE, type LiveFeedSnapshot, type LiveStockQuote } from "@/lib/liveFeed";
import { feedSourceState } from "@/lib/liveFeedQuote";
import { activeSessionDate, riyadhDateOf } from "@/lib/liquidityGuard";
import { newerLiveFeed } from "@/lib/liveFeedQuote";
import { readLiveFeed, readLocalBridgeFeed, readRemoteLiveFeed, writeLiveFeed } from "@/lib/liveFeedStore";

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
  const local = await readLocalBridgeFeed();
  const remote = await readRemoteLiveFeed();
  const snapshot = newerLiveFeed(local, remote) ?? (await readLiveFeed());
  void new URL(request.url).searchParams.get("force");
  const now = new Date();
  const localWon = Boolean(local && snapshot && local.receivedAt === snapshot.receivedAt);
  const live = (localWon && local?.live === true) || liveFeedIsFresh(snapshot, now);
  const coverage = liveFeedCoverage(snapshot);
  const sourceState = feedSourceState(live, snapshot);
  return json({
    live,
    fallback: !live,
    source: live ? LIVE_FEED_SOURCE : null,
    sourceState,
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
  const receivedAt = new Date().toISOString();
  const snapshot: LiveFeedSnapshot = {
    source: LIVE_FEED_SOURCE,
    receivedAt,
    tasi: parsed.tasi ?? previous?.tasi ?? null,
    stocks: parsed.stocks.length ? mergeStocks(previous?.stocks ?? [], parsed.stocks, receivedAt) : previous?.stocks ?? [],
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

function stampStock(row: LiveStockQuote, receivedAt: string): LiveStockQuote {
  const asOf = row.asOf ?? receivedAt;
  return {
    ...row,
    asOf,
    sessionDate: row.sessionDate ?? riyadhDateOf(asOf),
  };
}

function stockSessionDate(row: LiveStockQuote): string {
  const stamped = String(row.sessionDate ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(stamped)) return stamped;
  return riyadhDateOf(row.asOf) ?? "";
}

function stockTime(row: LiveStockQuote): number {
  const at = Date.parse(String(row.asOf ?? ""));
  return Number.isFinite(at) ? at : 0;
}

/** Keep the newer per-ticker print. An older snapshot must not overwrite a verified session row. */
function newerStock(previous: LiveStockQuote | undefined, incoming: LiveStockQuote): LiveStockQuote {
  if (!previous) return incoming;
  const previousDay = stockSessionDate(previous);
  const incomingDay = stockSessionDate(incoming);
  if (previousDay && incomingDay && incomingDay < previousDay) return previous;
  if (
    previousDay &&
    incomingDay &&
    incomingDay === previousDay &&
    stockTime(incoming) > 0 &&
    stockTime(previous) > 0 &&
    stockTime(incoming) < stockTime(previous) &&
    previous.price > 0
  ) {
    return previous;
  }
  return incoming;
}

function mergeStocks(previous: LiveStockQuote[], next: LiveStockQuote[], receivedAt: string) {
  const active = activeSessionDate(new Date(receivedAt));
  const map = new Map(previous.map((row) => [row.symbol, row]));
  for (const row of next) {
    const stamped = stampStock(row, receivedAt);
    map.set(stamped.symbol, newerStock(map.get(stamped.symbol), stamped));
  }
  return [...map.values()].filter((row) => {
    const day = stockSessionDate(row);
    return !day || day >= active;
  });
}
