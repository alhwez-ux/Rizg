import { liveFeedAgeMs } from "@/lib/liveFeed";
import type { LiveStockQuote } from "@/lib/liveFeed";
import { activeSessionDate, riyadhDateOf } from "@/lib/liquidityGuard";
import { quoteLagsSession, quoteSessionDate } from "@/lib/canonicalScreenQuote";
import { isTasiLiveSession } from "@/lib/tasiClock";
import {
  CACHED_CLOSED_LABEL,
  feedSourceState,
  liveStockQuote,
  type FeedSourceState,
  type LiveFeedClientSnapshot,
} from "@/lib/liveFeedQuote";

export type QuoteSessionSource = "live" | "cached_closed" | "tape" | "radar" | "snapshot" | "yahoo" | "awaiting_first_ingest";
export type QuoteFeedStamp = "TC" | "YF";

export interface CanonicalQuote {
  symbol: string;
  price: number;
  changePct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  asOf: string | null;
  source: QuoteSessionSource;
  feed: QuoteFeedStamp;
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
  yahoo: "ياهو .SR",
  awaiting_first_ingest: "بانتظار أول قراءة",
};

const lastValid = new Map<string, CanonicalQuote>();
const yahooOverlay = new Map<string, CanonicalQuote>();
const watchedSymbols = new Set<string>();
const yahooListeners = new Set<() => void>();

export function quoteFeedStamp(quote: Pick<CanonicalQuote, "feed" | "source"> | null | undefined): QuoteFeedStamp {
  if (quote?.feed === "YF" || quote?.source === "yahoo") return "YF";
  return "TC";
}

export function watchQuoteSymbols(symbols: Iterable<string>): void {
  for (const symbol of symbols) {
    const ticker = String(symbol ?? "").trim().toUpperCase();
    if (/^\d{4}$/.test(ticker)) watchedSymbols.add(ticker);
  }
}

export function watchedQuoteSymbols(): string[] {
  return [...watchedSymbols];
}

export function subscribeYahooQuotes(listener: () => void): () => void {
  yahooListeners.add(listener);
  return () => {
    yahooListeners.delete(listener);
  };
}

function notifyYahooQuotes() {
  yahooListeners.forEach((listener) => listener());
}

export function applyYahooSessionQuotes(
  rows: Array<{
    symbol: string;
    price: number;
    changePct?: number | null;
    open?: number | null;
    high?: number | null;
    low?: number | null;
    asOf?: string | null;
    sessionDate?: string | null;
  }>,
  now: Date = new Date(),
): void {
  let changed = false;
  for (const row of rows) {
    const ticker = String(row.symbol ?? "").trim().toUpperCase();
    const price = positivePrice(row.price);
    if (!ticker || price == null) continue;
    const asOf = row.asOf ?? now.toISOString();
    const sessionDate = row.sessionDate && /^\d{4}-\d{2}-\d{2}$/.test(row.sessionDate) ? row.sessionDate : sessionDateOf(asOf, now);
    const quote: CanonicalQuote = {
      symbol: ticker,
      price,
      changePct: row.changePct ?? null,
      open: positivePrice(row.open ?? null),
      high: positivePrice(row.high ?? null),
      low: positivePrice(row.low ?? null),
      asOf,
      source: "yahoo",
      feed: "YF",
      sessionDate,
      fallback: true,
      ageMs: liveFeedAgeMs(asOf, now),
      tag: null,
      lag: quoteLagsSession(sessionDate, now),
    };
    quote.tag = quoteFallbackTag(quote);
    yahooOverlay.set(ticker, quote);
    lastValid.set(ticker, quote);
    changed = true;
  }
  if (changed) notifyYahooQuotes();
}

export function clearQuoteOverrides(): void {
  lastValid.clear();
  yahooOverlay.clear();
  notifyYahooQuotes();
}

export function yahooQuoteFor(symbol: string): CanonicalQuote | null {
  return yahooOverlay.get(symbol.trim().toUpperCase()) ?? null;
}

function tickerChartUsable(quote: CanonicalQuote | null | undefined, feedLive: boolean): boolean {
  if (!quote || !(quote.price > 0)) return false;
  if (quote.lag) return false;
  if (!feedLive) return false;
  if (quote.source === "yahoo" || quote.source === "snapshot") return false;
  return quote.feed === "TC" && (quote.source === "live" || quote.source === "cached_closed");
}

function quotePricesDisagree(left: number, right: number): boolean {
  const gap = Math.abs(left - right);
  return gap >= 0.015 || gap / Math.max(left, right) >= 0.004;
}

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
    open: positivePrice(row.open),
    high: positivePrice(row.high),
    low: positivePrice(row.low),
    asOf: rowAsOf,
    source,
    feed: "TC",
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
    open: prior?.open ?? null,
    high: prior?.high ?? null,
    low: prior?.low ?? null,
    asOf: asOf ?? prior?.asOf ?? now.toISOString(),
    source,
    feed: prior?.feed ?? "TC",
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
  const wanted = new Set([...quoteMap.keys(), ...watchedSymbols, ...yahooOverlay.keys()]);
  for (const symbol of wanted) {
    const current = quoteMap.get(symbol) ?? null;
    const yahoo = yahooOverlay.get(symbol) ?? null;
    const closedMismatch =
      Boolean(current && yahoo && !yahoo.lag && !isTasiLiveSession(now) && quotePricesDisagree(current.price, yahoo.price));
    if (closedMismatch && yahoo) {
      quoteMap.set(symbol, yahoo);
      continue;
    }
    if (tickerChartUsable(current, live) && current) continue;
    if (yahoo && !yahoo.lag) {
      quoteMap.set(symbol, yahoo);
      continue;
    }
    if (current) continue;
    const held = lastValid.get(symbol);
    if (!held || held.lag) continue;
    const restored: CanonicalQuote = {
      ...held,
      fallback: true,
      ageMs: liveFeedAgeMs(held.asOf, now),
      source: held.source === "live" ? "snapshot" : held.source,
      tag: null,
      lag: quoteLagsSession(held.sessionDate, now),
    };
    restored.tag = quoteFallbackTag(restored);
    if (!restored.lag) quoteMap.set(symbol, restored);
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
    open: mapped.open ?? tape?.open ?? null,
    high: mapped.high ?? tape?.high ?? null,
    low: mapped.low ?? tape?.low ?? null,
    asOf: mapped.asOf,
    sessionDate: mapped.sessionDate,
  };
}
