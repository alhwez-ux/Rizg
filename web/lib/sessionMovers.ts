import { ENTRY_SAR_FLOOR, quotePrevClose } from "@/lib/alertEligibility";
import type { OpeningSurpriseRow } from "@/lib/expectedRatios";
import type { LiveFeedClientSnapshot } from "@/lib/liveFeedQuote";
import { symbolQuoteGate, type QuoteGate } from "@/lib/quoteGate";
import { isBlockedSymbol, passesShariahFilter, shariahStatus, type ShariahFilter } from "@/lib/shariah";
import { nowRiyadh, tasiSessionPhase } from "@/lib/tasiClock";

export interface SessionMover {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
  fromOpenPct: number | null;
  turnover: number | null;
  gate: QuoteGate;
}

export const SESSION_MOVER_BADGE = "متحرك الجلسة";
const MOVE_MIN = 2.0;
const FROM_OPEN_MIN = 1.6;
const LIMIT = 8;

/** Movers built from the last live read of the day; after 15:30 this is the frozen close list. */
let lastLive: { day: string; rows: SessionMover[] } | null = null;

function riyadhDay(moment: Date): string {
  return nowRiyadh(moment).toISOString().slice(0, 10);
}

function liveMovers(feed: LiveFeedClientSnapshot, now: Date): SessionMover[] {
  const rows: SessionMover[] = [];
  for (const quote of feed.stocks) {
    const name = quote.name ?? "";
    if (isBlockedSymbol(quote.symbol, shariahStatus(quote.symbol), name)) continue;
    const gate = symbolQuoteGate({ bridge: quote, bridgeLive: true, receivedAt: feed.receivedAt, server: null, now });
    if (!gate || gate.alert_suppressed_reason) continue;
    const previous = quotePrevClose(quote);
    const change = quote.changePct ?? (previous ? ((quote.price - previous) / previous) * 100 : null);
    if (change == null || !Number.isFinite(change) || change <= 0) continue;
    const fromOpen = quote.open && quote.open > 0 ? ((quote.price - quote.open) / quote.open) * 100 : null;
    if (change < MOVE_MIN && (fromOpen == null || fromOpen < FROM_OPEN_MIN)) continue;
    if (quote.turnover != null && quote.turnover < ENTRY_SAR_FLOOR) continue;
    rows.push({ symbol: quote.symbol, name, price: quote.price, changePct: change, fromOpenPct: fromOpen, turnover: quote.turnover, gate });
  }
  return rows.sort((a, b) => b.changePct - a.changePct || a.symbol.localeCompare(b.symbol));
}

/**
 * Session gainers from the TickerChart bridge. Built only while the feed is live and the quote gate is clear;
 * from 15:30 the last live list of the day is returned unchanged.
 */
export function sessionMovers(feed: LiveFeedClientSnapshot, filter: ShariahFilter, now = new Date()): SessionMover[] {
  const phase = tasiSessionPhase(now);
  const day = riyadhDay(now);
  if (feed.live && (phase === "open" || phase === "auction")) {
    lastLive = { day, rows: liveMovers(feed, now) };
  }
  const rows = lastLive && lastLive.day === day && phase !== "preopen" ? lastLive.rows : [];
  return rows.filter((row) => passesShariahFilter(row.symbol, filter)).slice(0, LIMIT);
}

export function moverSurpriseRow(mover: SessionMover): OpeningSurpriseRow {
  const status = shariahStatus(mover.symbol);
  const fromOpen = mover.fromOpenPct == null ? "" : ` · من الافتتاح ${mover.fromOpenPct >= 0 ? "+" : ""}${mover.fromOpenPct.toFixed(2)}%`;
  return {
    symbol: mover.symbol,
    name: mover.name || mover.symbol,
    lastPrice: mover.price,
    changePercent: Number(mover.changePct.toFixed(2)),
    liquidityMultiple: null,
    badge: SESSION_MOVER_BADGE,
    origin: "opening_surprise",
    reason: `${mover.gate.price_source}${fromOpen}`,
    shariahStatus: status,
    shariahLabel: status ?? "",
  };
}

/** Backend surprises win on a shared symbol; the rest keep the strongest move first. */
export function mergeSurprises(backend: OpeningSurpriseRow[], movers: OpeningSurpriseRow[]): OpeningSurpriseRow[] {
  const seen = new Set(backend.map((row) => row.symbol));
  return [...backend, ...movers.filter((row) => !seen.has(row.symbol))].sort((a, b) => b.changePercent - a.changePercent);
}

/** Live bridge prints (last and session high) for the next-day ratio check. */
export function verificationPricesFromLiveFeed(feed: LiveFeedClientSnapshot): Map<string, number> {
  const map = new Map<string, number>();
  if (!feed.live) return map;
  for (const quote of feed.stocks) {
    const price = Math.max(quote.price || 0, quote.high || 0);
    if (price > 0) map.set(quote.symbol, price);
  }
  return map;
}
