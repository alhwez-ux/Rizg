import { LIVE_FEED_UI_MAX_AGE_MS, liveFeedAgeMs, type LiveFeedSnapshot, type LiveStockQuote } from "@/lib/liveFeed";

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
  const age = liveFeedAgeMs(payload.receivedAt, now);
  return age == null || age <= LIVE_FEED_UI_MAX_AGE_MS;
}

/** Keep the last live flag across one failed poll while the print is still inside the UI window. */
export function liveFeedClientHold(snapshot: { live?: boolean; receivedAt?: string | null } | null | undefined, now = new Date()): boolean {
  if (!snapshot?.live || !snapshot.receivedAt) return false;
  const age = liveFeedAgeMs(snapshot.receivedAt, now);
  return age != null && age <= LIVE_FEED_UI_MAX_AGE_MS;
}

function finiteOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Normalize bridge rows so a 4-digit symbol and a positive last trade always resolve. */
export function normalizeLiveStocks(raw: unknown): LiveStockQuote[] {
  if (!Array.isArray(raw)) return [];
  const rows: LiveStockQuote[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const symbol = String(row.symbol ?? row.ticker ?? "").trim().toUpperCase();
    const price = finiteOrNull(row.price ?? row.last ?? row.last_price);
    if (!/^\d{4}$/.test(symbol) || price == null || !(price > 0) || seen.has(symbol)) continue;
    seen.add(symbol);
    rows.push({
      symbol,
      name: row.name == null || row.name === "" ? null : String(row.name),
      price,
      change: finiteOrNull(row.change ?? row.price_change),
      changePct: finiteOrNull(row.changePct ?? row.change_pct ?? row.price_change_pct),
      volume: finiteOrNull(row.volume),
      turnover: finiteOrNull(row.turnover ?? row.value ?? row.value_traded),
      trades: finiteOrNull(row.trades ?? row.contracts),
      open: finiteOrNull(row.open ?? row.open_price),
      high: finiteOrNull(row.high ?? row.high_price ?? row.session_high),
      low: finiteOrNull(row.low ?? row.low_price ?? row.session_low),
      asOf: typeof row.asOf === "string" ? row.asOf : typeof row.quoted_at === "string" ? row.quoted_at : null,
      sessionDate: typeof row.sessionDate === "string" ? row.sessionDate : typeof row.session_date === "string" ? row.session_date : null,
    });
  }
  return rows;
}

function stockSessionDate(row: LiveStockQuote): string {
  const stamped = String(row.sessionDate ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(stamped) ? stamped : "";
}

function stockTime(row: LiveStockQuote): number {
  const at = Date.parse(String(row.asOf ?? ""));
  return Number.isFinite(at) ? at : 0;
}

/** Per-ticker monotonic merge: an older sessionDate/asOf never replaces a newer print. */
export function mergeLiveStocks(previous: LiveStockQuote[] | null | undefined, incoming: LiveStockQuote[] | null | undefined): LiveStockQuote[] {
  const map = new Map<string, LiveStockQuote>();
  for (const row of previous ?? []) {
    const symbol = String(row.symbol ?? "").trim().toUpperCase();
    if (/^\d{4}$/.test(symbol) && row.price > 0) map.set(symbol, { ...row, symbol });
  }
  for (const row of incoming ?? []) {
    const symbol = String(row.symbol ?? "").trim().toUpperCase();
    if (!/^\d{4}$/.test(symbol) || !(row.price > 0)) continue;
    const prior = map.get(symbol);
    if (!prior) {
      map.set(symbol, { ...row, symbol });
      continue;
    }
    const priorDay = stockSessionDate(prior);
    const nextDay = stockSessionDate(row);
    if (priorDay && nextDay && nextDay < priorDay) continue;
    if (priorDay && nextDay && nextDay === priorDay && stockTime(row) > 0 && stockTime(prior) > 0 && stockTime(row) < stockTime(prior)) continue;
    map.set(symbol, { ...row, symbol });
  }
  const incomingDays = (incoming ?? [])
    .map((row) => stockSessionDate(row))
    .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))
    .sort();
  const latest = incomingDays[incomingDays.length - 1] ?? "";
  return [...map.values()].filter((row) => {
    const day = stockSessionDate(row);
    return !latest || !day || day >= latest;
  });
}

export function liveStockQuote(stocks: LiveStockQuote[] | null | undefined, symbol: string): LiveStockQuote | null {
  const ticker = symbol.trim().toUpperCase();
  if (!ticker || !stocks?.length) return null;
  return stocks.find((row) => String(row.symbol ?? "").trim().toUpperCase() === ticker) ?? null;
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
