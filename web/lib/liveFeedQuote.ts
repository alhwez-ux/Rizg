import { liveFeedIsFresh, type LiveFeedSnapshot, type LiveStockQuote } from "@/lib/liveFeed";

export type LiveFeedClientSnapshot = {
  live: boolean;
  receivedAt: string | null;
  tasi: LiveFeedSnapshot["tasi"];
  stocks: LiveStockQuote[];
};

export function liveFeedClientFresh(payload: { live?: boolean; receivedAt?: string | null } | null | undefined, now = new Date()): boolean {
  if (!payload?.live) return false;
  if (!payload.receivedAt) return true;
  return liveFeedIsFresh(
    {
      source: "tickerchart-web",
      receivedAt: payload.receivedAt,
      tasi: null,
      stocks: [],
      fidelity: "watch",
      expectedCount: null,
    },
    now,
  );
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
