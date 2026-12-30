import { liveFeedAgeMs } from "@/lib/liveFeed";
import type { LiveStockQuote } from "@/lib/liveFeed";
import { activeSessionDate, riyadhDateOf } from "@/lib/liquidityGuard";
import { changeFromClose, changeFromOpen, outsideDailyBand, quoteLagsSession, quoteSessionDate } from "@/lib/canonicalScreenQuote";
import { isPostCloseSession, isTasiLiveSession } from "@/lib/tasiClock";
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
  prevClose: number | null;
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

const SOURCE_RANK: Record<QuoteSessionSource, number> = {
  yahoo: 60,
  live: 50,
  cached_closed: 40,
  tape: 20,
  radar: 10,
  snapshot: 5,
  awaiting_first_ingest: 0,
};

const QUOTE_STORE_PREFIXES = ["rizg.live.v1.", "rizg-closed-pin:", "rizg-quote-"];

const lastValid = new Map<string, CanonicalQuote>();
const yahooOverlay = new Map<string, CanonicalQuote>();
const watchedSymbols = new Set<string>();
const yahooListeners = new Set<() => void>();
const watchListeners = new Set<() => void>();

export function quoteFeedStamp(quote: Pick<CanonicalQuote, "feed" | "source"> | null | undefined): QuoteFeedStamp {
  if (quote?.feed === "YF" || quote?.source === "yahoo") return "YF";
  return "TC";
}

export function watchQuoteSymbols(symbols: Iterable<string>): void {
  let added = false;
  for (const symbol of symbols) {
    const ticker = String(symbol ?? "").trim().toUpperCase();
    if (!/^\d{4}$/.test(ticker) || watchedSymbols.has(ticker)) continue;
    watchedSymbols.add(ticker);
    added = true;
  }
  if (added) watchListeners.forEach((listener) => listener());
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

export function subscribeWatchedQuotes(listener: () => void): () => void {
  watchListeners.add(listener);
  return () => {
    watchListeners.delete(listener);
  };
}

function notifyYahooQuotes() {
  yahooListeners.forEach((listener) => listener());
}

function isYahooQuote(quote: Pick<CanonicalQuote, "feed" | "source"> | null | undefined): boolean {
  return quote?.feed === "YF" || quote?.source === "yahoo";
}

function isVerifiedClose(quote: CanonicalQuote | null | undefined): boolean {
  if (!quote || !(quote.price > 0) || quote.lag) return false;
  return isYahooQuote(quote) || quote.source === "live" || quote.source === "cached_closed";
}

/** Display prices may come only from a verified session print, never radar/tape/scan leftovers. */
export function isCanonicalDisplayQuote(quote: CanonicalQuote | null | undefined): boolean {
  if (!quote || !(quote.price > 0) || quote.lag) return false;
  if (isYahooQuote(quote)) return true;
  if (quote.feed !== "TC") return false;
  return quote.source === "live" || quote.source === "cached_closed" || (quote.source === "snapshot" && quote.fallback);
}

export type QuoteSyncStatus = "synced" | "unsynced" | "unhydrated";

export function quoteSyncMeta(
  quote: CanonicalQuote | null | undefined,
  now: Date = new Date(),
): { sessionDate: string; syncStatus: QuoteSyncStatus; sourceAge: number | null } {
  const sessionDate = quote?.sessionDate && /^\d{4}-\d{2}-\d{2}$/.test(quote.sessionDate) ? quote.sessionDate : activeSessionDate(now);
  const sourceAge = quote?.ageMs ?? null;
  if (!quote || !(quote.price > 0)) return { sessionDate, syncStatus: "unhydrated", sourceAge };
  if (!quoteDisplayReady(quote, now)) return { sessionDate, syncStatus: "unsynced", sourceAge };
  return { sessionDate, syncStatus: "synced", sourceAge };
}

export function quoteLinkAttrs(quote: CanonicalQuote | null | undefined, now: Date = new Date()): {
  "data-session-date": string;
  "data-sync-status": QuoteSyncStatus;
  "data-source-age": string;
} {
  const meta = quoteSyncMeta(quote, now);
  return {
    "data-session-date": meta.sessionDate,
    "data-sync-status": meta.syncStatus,
    "data-source-age": meta.sourceAge == null ? "" : String(meta.sourceAge),
  };
}

/** After close, wait for Yahoo before painting so a stale TickerChart snapshot cannot flash. */
export function quoteDisplayReady(quote: CanonicalQuote | null | undefined, now: Date = new Date()): quote is CanonicalQuote {
  if (!quote || !(quote.price > 0) || quote.lag) return false;
  if (!quote.sessionDate || quoteLagsSession(quote.sessionDate, now)) return false;
  if (!isCanonicalDisplayQuote(quote)) return false;
  if (!isPostCloseSession(now)) return true;
  const yahoo = yahooOverlay.get(quote.symbol.trim().toUpperCase());
  if (!yahoo || yahoo.lag || !(yahoo.price > 0)) return false;
  if (isYahooQuote(quote)) return true;
  return isVerifiedClose(quote) && !quotePricesDisagree(quote.price, yahoo.price);
}

function quoteTime(quote: Pick<CanonicalQuote, "asOf"> | null | undefined): number {
  const at = Date.parse(String(quote?.asOf ?? ""));
  return Number.isFinite(at) ? at : 0;
}

/** Newer sessionDate wins. After close, a Yahoo/Bridge verified close beats snapshot/radar/tape. */
export function quoteBeats(candidate: CanonicalQuote, incumbent: CanonicalQuote | null | undefined, now: Date = new Date()): boolean {
  if (!incumbent || !(incumbent.price > 0)) return candidate.price > 0;
  if (!(candidate.price > 0)) return false;
  if (candidate.sessionDate !== incumbent.sessionDate) return candidate.sessionDate > incumbent.sessionDate;
  if (candidate.lag !== incumbent.lag) return !candidate.lag;
  const closed = isPostCloseSession(now);
  if (closed) {
    const candidateVerified = isVerifiedClose(candidate);
    const incumbentVerified = isVerifiedClose(incumbent);
    if (candidateVerified !== incumbentVerified) return candidateVerified;
    if (isYahooQuote(candidate) !== isYahooQuote(incumbent)) return isYahooQuote(candidate);
  } else {
    const candidateTape = candidate.feed === "TC" && (candidate.source === "live" || candidate.source === "cached_closed");
    const incumbentTape = incumbent.feed === "TC" && (incumbent.source === "live" || incumbent.source === "cached_closed");
    if (candidateTape !== incumbentTape && (isYahooQuote(candidate) || isYahooQuote(incumbent))) {
      return candidateTape;
    }
    if (isTasiLiveSession(now)) {
      const candidateLive = candidate.source === "live" && candidate.feed === "TC";
      const incumbentLive = incumbent.source === "live" && incumbent.feed === "TC";
      if (candidateLive !== incumbentLive) return candidateLive;
    }
  }
  const candidateRank = SOURCE_RANK[candidate.source] ?? 0;
  const incumbentRank = SOURCE_RANK[incumbent.source] ?? 0;
  if (candidateRank !== incumbentRank) return candidateRank > incumbentRank;
  return quoteTime(candidate) >= quoteTime(incumbent);
}

function pickQuote(now: Date, ...quotes: Array<CanonicalQuote | null | undefined>): CanonicalQuote | null {
  let winner: CanonicalQuote | null = null;
  for (const quote of quotes) {
    if (!quote || !(quote.price > 0) || quote.lag) continue;
    if (!winner || quoteBeats(quote, winner, now)) winner = quote;
  }
  return winner;
}

function quotePricesDisagree(left: number, right: number): boolean {
  const gap = Math.abs(left - right);
  return gap >= 0.015 || gap / Math.max(left, right) >= 0.004;
}

function pickSessionClose(
  now: Date,
  tape: CanonicalQuote | null,
  yahoo: CanonicalQuote | null,
  held: CanonicalQuote | null,
): CanonicalQuote | null {
  if (isPostCloseSession(now)) {
    const verifiedYahoo = yahoo && !yahoo.lag ? yahoo : held && isYahooQuote(held) && !held.lag ? held : null;
    const verifiedTape = tape && !tape.lag && tape.feed === "TC" ? tape : null;
    if (verifiedTape && verifiedYahoo && quotePricesDisagree(verifiedTape.price, verifiedYahoo.price)) return verifiedYahoo;
    if (verifiedTape && verifiedYahoo) {
      return {
        ...verifiedTape,
        changePct: verifiedYahoo.changePct ?? verifiedTape.changePct,
        prevClose: verifiedYahoo.prevClose ?? verifiedTape.prevClose,
        open: verifiedYahoo.open ?? verifiedTape.open,
      };
    }
    if (verifiedTape) return verifiedTape;
    if (verifiedYahoo) return verifiedYahoo;
  }
  return pickQuote(now, tape, yahoo, held && isVerifiedClose(held) ? held : null);
}

export function applyYahooSessionQuotes(
  rows: Array<{
    symbol: string;
    price: number;
    changePct?: number | null;
    prevClose?: number | null;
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
      changePct: row.changePct ?? changeFromClose(price, positivePrice(row.prevClose ?? null)),
      prevClose: positivePrice(row.prevClose ?? null),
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
    const priorYahoo = yahooOverlay.get(ticker);
    if (priorYahoo && !quoteBeats(quote, priorYahoo, now) && priorYahoo.sessionDate > quote.sessionDate) continue;
    yahooOverlay.set(ticker, quote);
    rememberCanonicalQuote(quote, now);
    changed = true;
  }
  if (changed) notifyYahooQuotes();
}

function dropQuoteStorage(): void {
  if (typeof window === "undefined") return;
  for (const store of [window.localStorage, window.sessionStorage]) {
    try {
      const keys: string[] = [];
      for (let index = 0; index < store.length; index += 1) {
        const key = store.key(index);
        if (key && QUOTE_STORE_PREFIXES.some((prefix) => key.startsWith(prefix))) keys.push(key);
      }
      for (const key of keys) store.removeItem(key);
    } catch {
      /* private mode */
    }
  }
}

export function clearQuoteOverrides(): void {
  lastValid.clear();
  yahooOverlay.clear();
  dropQuoteStorage();
  notifyYahooQuotes();
}

export function clearStaleQuoteOverrides(now: Date = new Date()): void {
  for (const [symbol, quote] of [...lastValid.entries()]) {
    if (quote.lag || !isVerifiedClose(quote) || quote.sessionDate < activeSessionDate(now)) lastValid.delete(symbol);
  }
  for (const [symbol, quote] of [...yahooOverlay.entries()]) {
    if (quote.lag || quote.sessionDate < activeSessionDate(now)) yahooOverlay.delete(symbol);
  }
  dropQuoteStorage();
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

function positivePrice(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

function sessionDateOf(asOf: string | null, now: Date): string {
  const stamped = riyadhDateOf(asOf);
  if (stamped) return stamped;
  return activeSessionDate(now);
}

/** Footer/session label: newest verified quote day, never a lagging receivedAt or prior close. */
export function verifiedSessionDate(store: Pick<QuoteSessionStore, "quoteMap" | "asOf" | "sessionDate" | "live">, now: Date = new Date()): string {
  const active = activeSessionDate(now);
  let newest = "";
  for (const quote of store.quoteMap.values()) {
    if (quote.lag || !(quote.price > 0) || !quote.sessionDate) continue;
    if (quote.sessionDate > newest) newest = quote.sessionDate;
  }
  const feedDay = riyadhDateOf(store.asOf);
  if (newest >= active) return newest;
  if (store.live && feedDay && feedDay >= active) return feedDay;
  if (store.sessionDate >= active) return store.sessionDate;
  return active;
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
  const stamped = quoteSessionDate(row, row.asOf ?? asOf);
  const sessionDate = stamped ?? feedSessionDate;
  const ageMs = liveFeedAgeMs(rowAsOf, now);
  const quote: CanonicalQuote = {
    symbol: String(row.symbol ?? "").trim().toUpperCase(),
    price,
    changePct: row.changePct ?? null,
    prevClose:
      row.changePct != null && Number.isFinite(row.changePct) && row.changePct > -100
        ? positivePrice(price / (1 + row.changePct / 100))
        : row.change != null && Number.isFinite(row.change)
          ? positivePrice(price - row.change)
          : null,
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
    lag: !stamped || quoteLagsSession(sessionDate, now),
  };
  quote.tag = quoteFallbackTag(quote);
  return quote;
}

/** Keep the last positive print so a missing cell can still render a tagged snapshot. */
export function rememberCanonicalQuote(quote: CanonicalQuote, now: Date = new Date()): void {
  const symbol = quote.symbol.trim().toUpperCase();
  if (!symbol || !(quote.price > 0)) return;
  const prior = lastValid.get(symbol);
  if (prior && !quoteBeats(quote, prior, now)) return;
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
  if (isVerifiedClose(prior) && prior && prior.sessionDate >= activeSessionDate(now)) return prior;
  const sessionDate = prior?.sessionDate ?? sessionDateOf(asOf, now);
  const quote: CanonicalQuote = {
    symbol: ticker,
    price: last,
    changePct,
    prevClose: prior?.prevClose ?? null,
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
  rememberCanonicalQuote(quote, now);
  return lastValid.get(ticker) ?? quote;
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
  }
  const wanted = new Set([...quoteMap.keys(), ...watchedSymbols, ...yahooOverlay.keys(), ...lastValid.keys()]);
  for (const symbol of wanted) {
    const current = quoteMap.get(symbol) ?? null;
    const yahoo = yahooOverlay.get(symbol) ?? null;
    const held = lastValid.get(symbol) ?? null;
    const winner = pickSessionClose(now, current, yahoo, held);
    if (winner) {
      quoteMap.set(symbol, winner);
      rememberCanonicalQuote(winner, now);
      continue;
    }
    if (current && tickerChartUsable(current, live)) {
      quoteMap.set(symbol, current);
      rememberCanonicalQuote(current, now);
      continue;
    }
    if (current && !current.lag) {
      quoteMap.set(symbol, current);
      continue;
    }
    if (!held || held.lag) continue;
    if (!isVerifiedClose(held) && !isYahooQuote(held)) continue;
    const restored: CanonicalQuote = {
      ...held,
      fallback: true,
      ageMs: liveFeedAgeMs(held.asOf, now),
      source: held.source === "live" ? "snapshot" : held.source,
      tag: null,
      lag: quoteLagsSession(held.sessionDate, now),
    };
    restored.tag = quoteFallbackTag(restored);
    if (!restored.lag && (!isPostCloseSession(now) || isVerifiedClose(held) || restored.source === "yahoo")) {
      quoteMap.set(symbol, restored);
    }
  }
  const source: QuoteSessionSource = live ? "live" : sourceState === "cached_closed" ? "cached_closed" : "awaiting_first_ingest";
  const tasiPrice = positivePrice(snapshot.tasi?.price) ?? null;
  const resolvedDate = verifiedSessionDate({ quoteMap, asOf, sessionDate, live }, now);
  const display = sessionDisplayMeta({ quoteMap, asOf, source, live, sourceState, fallbackTag: null }, now);
  return {
    quoteMap,
    asOf: display.asOf,
    source: display.source,
    sessionDate: resolvedDate,
    live: display.liveTicks || live,
    sourceState: display.liveTicks ? "live" : sourceState,
    tasiPrice,
    fallbackTag: display.fallbackTag,
  };
}

/** Footer/session flags from verified same-session quoteMap ticks, never a prior close. */
export function sessionDisplayMeta(
  store: Pick<QuoteSessionStore, "quoteMap" | "asOf" | "source" | "live" | "sourceState" | "fallbackTag">,
  now: Date = new Date(),
): { asOf: string | null; source: QuoteSessionSource; fallbackTag: string | null; liveTicks: boolean; sessionTicks: boolean } {
  const active = activeSessionDate(now);
  let asOf: string | null = null;
  let asOfMs = 0;
  let liveTicks = false;
  let yahooTicks = false;
  let sessionTicks = false;
  for (const quote of store.quoteMap.values()) {
    if (quote.lag || !(quote.price > 0) || !quote.sessionDate || quote.sessionDate < active) continue;
    sessionTicks = true;
    if (quote.source === "live" && quote.feed === "TC") liveTicks = true;
    if (isYahooQuote(quote)) yahooTicks = true;
    const ms = Date.parse(String(quote.asOf ?? ""));
    if (Number.isFinite(ms) && ms >= asOfMs) {
      asOfMs = ms;
      asOf = quote.asOf;
    }
  }
  if (liveTicks) {
    return { asOf: asOf ?? store.asOf, source: "live", fallbackTag: null, liveTicks: true, sessionTicks: true };
  }
  if (yahooTicks && sessionTicks) {
    return { asOf: asOf ?? store.asOf, source: "yahoo", fallbackTag: QUOTE_SOURCE_LABEL.yahoo, liveTicks: false, sessionTicks: true };
  }
  return {
    asOf: store.asOf,
    source: store.source,
    fallbackTag: store.live ? null : store.source === "cached_closed" ? CACHED_CLOSED_LABEL : store.quoteMap.size ? QUOTE_SOURCE_LABEL.snapshot : null,
    liveTicks: false,
    sessionTicks,
  };
}

export function quotePrice(store: QuoteSessionStore, symbol: string): number | null {
  const quote = store.quoteMap.get(symbol.trim().toUpperCase());
  if (!quoteDisplayReady(quote) || !quote) return null;
  return quote.price;
}

export function canonicalCloseFields(quote: CanonicalQuote | null | undefined): {
  price: number | null;
  open: number | null;
  prevClose: number | null;
  changePct: number | null;
  priorClosePct: number | null;
  openPct: number | null;
  unsynced: boolean;
  outOfBand: boolean;
} {
  if (!quoteDisplayReady(quote) || !quote) {
    return { price: null, open: null, prevClose: null, changePct: null, priorClosePct: null, openPct: null, unsynced: true, outOfBand: false };
  }
  const open = quote.open != null && quote.open > 0 ? quote.open : null;
  const prevClose = quote.prevClose != null && quote.prevClose > 0 ? quote.prevClose : null;
  const official = changeFromClose(quote.price, prevClose) ?? quote.changePct;
  return {
    price: quote.price,
    open,
    prevClose,
    changePct: official,
    priorClosePct: official,
    openPct: changeFromOpen(quote.price, open),
    unsynced: false,
    outOfBand: outsideDailyBand(official, quote.symbol),
  };
}

export function entryCloseConflict(
  entry: number | string | null | undefined,
  close: number | null | undefined,
  changePct: number | null | undefined,
  pathChange: number | null | undefined = changePct,
): boolean {
  const entryPrice = typeof entry === "number" ? entry : Number(entry);
  if (close != null && close > 0 && Number.isFinite(entryPrice) && entryPrice > 0) {
    if (Math.abs(entryPrice - close) / close >= 0.08) return true;
  }
  if (changePct != null && pathChange != null && Number.isFinite(changePct) && Number.isFinite(pathChange)) {
    if (changePct !== 0 && pathChange !== 0 && Math.sign(changePct) !== Math.sign(pathChange)) return true;
  }
  return false;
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
    change: tape && Math.abs((tape.price ?? 0) - mapped.price) / mapped.price <= 0.0025 ? tape.change ?? null : null,
    changePct:
      mapped.changePct ??
      (tape && Math.abs((tape.price ?? 0) - mapped.price) / mapped.price <= 0.0025 ? tape.changePct ?? null : null),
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
