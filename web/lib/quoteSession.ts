import { liveFeedAgeMs } from "@/lib/liveFeed";
import type { LiveStockQuote } from "@/lib/liveFeed";
import { activeSessionDate, riyadhDateOf } from "@/lib/liquidityGuard";
import { quoteLagsSession, quoteSessionDate } from "@/lib/canonicalScreenQuote";
import {
  CACHED_CLOSED_LABEL,
  feedSourceState,
  liveStockQuote,
  type FeedSourceState,
  type LiveFeedClientSnapshot,
} from "@/lib/liveFeedQuote";

export type QuoteSessionSource = "live" | "cached_closed" | "tape" | "radar" | "snapshot" | "awaiting_first_ingest";

export interface CanonicalQuote {
  symbol: string;
  price: number;
  changePct: number | null;
  asOf: string | null;
  source: QuoteSessionSource;
  sessionDate: string;
  fallback: boolean;
  ageMs: number | null;
  tag: string | null;
  lag: boolean;
}

export interface QuoteSessionStore {
  quoteMap: Map<string, CanonicalQuote>;
  asOf: string | null;
  source: QuoteSessionSource;
  sessionDate: string;
  live: boolean;
  sourceState: FeedSourceState;
  tasiPrice: number | null;
  fallbackTag: string | null;
}

export const QUOTE_SOURCE_LABEL: Record<QuoteSessionSource, string> = {
  live: "تكرتشارت مباشر",
  cached_closed: CACHED_CLOSED_LABEL,
  tape: "شريط تكرتشارت",
  radar: "قراءة الرادار",
  snapshot: "لقطة محفوظة",
  awaiting_first_ingest: "بانتظار أول قراءة",
};

const lastValid = new Map<string, CanonicalQuote>();

function positivePrice(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

function sessionDateOf(asOf: string | null, now: Date): string {
  return riyadhDateOf(asOf) ?? activeSessionDate(now);
}

function ageTag(ageMs: number | null): string | null {
  if (ageMs == null) return null;
  const seconds = Math.max(0, Math.round(ageMs / 1000));
  if (seconds < 60) return `${seconds}ث`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}د`;
  return `${Math.round(minutes / 60)}س`;
}

export function quoteFallbackTag(quote: Pick<CanonicalQuote, "fallback" | "source" | "ageMs"> | null | undefined): string | null {
  if (!quote?.fallback) return null;
  const age = ageTag(quote.ageMs);
  return age ? `${QUOTE_SOURCE_LABEL[quote.source]} · ${age}` : QUOTE_SOURCE_LABEL[quote.source];
}

function quoteFromStock(
  row: LiveStockQuote,
  asOf: string | null,
  live: boolean,
  feedSessionDate: string,
  now: Date,
): CanonicalQuote | null {
  const price = positivePrice(row.price);
  if (!price) return null;
  const source: QuoteSessionSource = live ? "live" : "cached_closed";
  const rowAsOf = row.asOf ?? asOf;
  const sessionDate = quoteSessionDate(row, asOf) ?? feedSessionDate;
  const ageMs = liveFeedAgeMs(rowAsOf, now);
  const quote: CanonicalQuote = {
    symbol: String(row.symbol ?? "").trim().toUpperCase(),
    price,
    changePct: row.changePct ?? null,
    asOf: rowAsOf,
    source,
    sessionDate,
    fallback: !live,
    ageMs,
    tag: null,
    lag: quoteLagsSession(sessionDate, now),
  };
  quote.tag = quoteFallbackTag(quote);
  return quote;
}

/** Keep the last positive print so a missing cell can still render a tagged snapshot. */
export function rememberCanonicalQuote(quote: CanonicalQuote): void {
  const symbol = quote.symbol.trim().toUpperCase();
  if (!symbol || !(quote.price > 0)) return;
  lastValid.set(symbol, { ...quote, symbol });
}

export function rememberExternalQuote(
  symbol: string,
  price: number,
  source: Extract<QuoteSessionSource, "tape" | "radar" | "snapshot">,
  asOf: string | null = null,
  changePct: number | null = null,
  now: Date = new Date(),
): CanonicalQuote | null {
  const ticker = symbol.trim().toUpperCase();
  const last = positivePrice(price);
  if (!ticker || last == null) return null;
  const prior = lastValid.get(ticker);
  if (prior && (prior.source === "live" || prior.source === "cached_closed") && !prior.fallback) return prior;
  const sessionDate = prior?.sessionDate ?? sessionDateOf(asOf, now);
  const quote: CanonicalQuote = {
    symbol: ticker,
    price: last,
    changePct,
    asOf: asOf ?? prior?.asOf ?? now.toISOString(),
    source,
    sessionDate,
    fallback: true,
    ageMs: liveFeedAgeMs(asOf ?? prior?.asOf, now),
    tag: null,
    lag: quoteLagsSession(sessionDate, now),
  };
  quote.tag = quoteFallbackTag(quote);
  lastValid.set(ticker, quote);
  return quote;
}

export function lastValidQuote(symbol: string): CanonicalQuote | null {
  return lastValid.get(symbol.trim().toUpperCase()) ?? null;
}

export function buildQuoteSession(feed: LiveFeedClientSnapshot | null | undefined, now: Date = new Date()): QuoteSessionStore {
  const snapshot = feed ?? { live: false, receivedAt: null, tasi: null, stocks: [] };
  const sourceState = snapshot.sourceState ?? feedSourceState(snapshot.live, snapshot);
  const asOf = snapshot.receivedAt;
  const sessionDate = sessionDateOf(asOf, now);
  const live = snapshot.live === true && sourceState === "live";
  const quoteMap = new Map<string, CanonicalQuote>();
  for (const row of snapshot.stocks ?? []) {
    const quote = quoteFromStock(row, asOf, live, sessionDate, now);
    if (!quote) continue;
    quoteMap.set(quote.symbol, quote);
    rememberCanonicalQuote(quote);
  }
  for (const [symbol, held] of lastValid) {
    if (quoteMap.has(symbol)) continue;
    const ageMs = liveFeedAgeMs(held.asOf, now);
    const restored: CanonicalQuote = {
      ...held,
      fallback: true,
      ageMs,
      source: held.source === "live" ? "snapshot" : held.source,
      tag: null,
      lag: quoteLagsSession(held.sessionDate, now),
    };
    restored.tag = quoteFallbackTag(restored);
    quoteMap.set(symbol, restored);
  }
  const source: QuoteSessionSource = live ? "live" : sourceState === "cached_closed" ? "cached_closed" : "awaiting_first_ingest";
  const tasiPrice = positivePrice(snapshot.tasi?.price) ?? null;
  return {
    quoteMap,
    asOf,
    source,
    sessionDate,
    live,
    sourceState,
    tasiPrice,
    fallbackTag: live ? null : source === "cached_closed" ? CACHED_CLOSED_LABEL : quoteMap.size ? QUOTE_SOURCE_LABEL.snapshot : null,
  };
}

export function quotePrice(store: QuoteSessionStore, symbol: string): number | null {
  return store.quoteMap.get(symbol.trim().toUpperCase())?.price ?? lastValidQuote(symbol)?.price ?? null;
}

export function canonicalLiveQuote(feed: LiveFeedClientSnapshot, symbol: string): LiveStockQuote | null {
  return liveStockQuote(feed.stocks, symbol);
}

/** Bridge-shaped row from the confirmed quoteMap print, keeping session high/low from the live tape. */
export function quoteMapBridge(
  mapped: CanonicalQuote | null | undefined,
  tape: LiveStockQuote | null | undefined,
): LiveStockQuote | null {
  if (!mapped && !tape) return null;
  if (!mapped) return tape ?? null;
  return {
    symbol: mapped.symbol,
    name: tape?.name ?? null,
    price: mapped.price,
    change: tape?.change ?? null,
    changePct: mapped.changePct ?? tape?.changePct ?? null,
    volume: tape?.volume ?? null,
    turnover: tape?.turnover ?? null,
    trades: tape?.trades ?? null,
    open: tape?.open ?? null,
    high: tape?.high ?? null,
    low: tape?.low ?? null,
    asOf: mapped.asOf,
    sessionDate: mapped.sessionDate,
  };
}
