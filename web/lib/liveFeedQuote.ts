import type { LiveFeedSnapshot, LiveStockQuote } from "@/lib/liveFeed";

export type FeedSourceState = "live" | "cached_closed" | "awaiting_first_ingest";

export const CACHED_CLOSED_LABEL = "آخر قراءة محفوظة · المصدر مغلق";

export type LiveFeedClientSnapshot = {
  live: boolean;
  receivedAt: string | null;
  tasi: LiveFeedSnapshot["tasi"];
  stocks: LiveStockQuote[];
  sourceState?: FeedSourceState;
};

/** A snapshot is live only when the bridge says so; any stored print otherwise is cached_closed. */
export function feedSourceState(
  live: boolean,
  snapshot: { tasi?: unknown; stocks?: unknown[] | null } | null | undefined,
): FeedSourceState {
  if (live) return "live";
  return snapshot && (snapshot.tasi || snapshot.stocks?.length) ? "cached_closed" : "awaiting_first_ingest";
}

export function liveFeedClientFresh(payload: { live?: boolean; receivedAt?: string | null } | null | undefined, now = new Date()): boolean {
  if (!payload?.live) return false;
  void now;
  return true;
}

export function liveStockQuote(stocks: LiveStockQuote[] | null | undefined, symbol: string): LiveStockQuote | null {
  const ticker = symbol.trim().toUpperCase();
  if (!ticker || !stocks?.length) return null;
  return stocks.find((row) => row.symbol === ticker) ?? null;
}

export function newerLiveFeed<T extends { receivedAt?: string | null }>(left: T | null, right: T | null): T | null {
  if (!left) return right;
  if (!right) return left;
  const leftAt = Date.parse(String(left.receivedAt ?? ""));
  const rightAt = Date.parse(String(right.receivedAt ?? ""));
  if (!Number.isFinite(leftAt)) return right;
  if (!Number.isFinite(rightAt)) return left;
  return leftAt >= rightAt ? left : right;
}
