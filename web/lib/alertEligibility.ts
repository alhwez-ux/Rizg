import { confirmSignal, type ConfirmHold } from "@/lib/alertGate";
import { closeSectionLocked, isCloseRecommendationLabel } from "@/lib/closeAlertGate";
import type { LiveStockQuote } from "@/lib/liveFeed";
import type { FeedSourceState } from "@/lib/liveFeedQuote";
import type { MarketAlert } from "@/lib/notifications";
import { isBlockedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { tasiSessionPhase } from "@/lib/tasiClock";

/** Relative gap between a screen price and the canonical 127.0.0.1:4000 quote that counts as MISMATCH. */
export const PRICE_PARITY_TOLERANCE = 0.0025;
/** SAR floor for a proactive entry. */
export const ENTRY_SAR_FLOOR = 1_000_000;
/** Relative liquidity multiple for a proactive entry. */
export const ENTRY_LIQUIDITY_MULTIPLE = 1.5;
/** One alert per symbol and kind inside this window unless the price moves by the minimum delta. */
export const ALERT_COOLDOWN_MS = 10 * 60 * 1000;
export const ALERT_MIN_DELTA_PCT = 0.5;

export const PROACTIVE_ENTRY = "دخول استباقي";
export const CAUTIOUS_ENTRY = "دخول حذر";
export const WATCH_ONLY = "مراقبة";
export const CAUTIOUS_EXIT = "خروج حذر";
export const FULL_EXIT = "خروج كلي";
export const LIQUIDITY_EXIT_WARN = "تحذير خروج سيولة";
export const LIQUIDITY_EXIT_CRITICAL = "خروج سيولة طارئ · بيانات عمق ناقصة";
export const LIQUIDITY_EXIT_RESTRICTED = "خروج سيولة مقيّد · ثقة منخفضة · بيانات عمق ناقصة";

export type AlertBlockReason =
  | "FEED_STALE"
  | "SOURCE_CLOSED"
  | "STALE_CACHED_QUOTE"
  | "ROW_MISSING"
  | "MISMATCH"
  | "SHARIAH_BLOCKED"
  | "CLOSE_LOCKED"
  | "AUCTION_NOT_FINAL"
  | "UNCONFIRMED_TICK"
  | "DUPLICATE"
  | "PRICE_MISSING"
  | "PREV_CLOSE_MISSING"
  | "NEGATIVE_FLOW"
  | "FLOW_MISSING"
  | "COOLDOWN";

export interface AlertCooldownMark {
  at: number;
  price: number | null;
}

export type AlertDowngradeReason = "LIQUIDITY_BELOW_FLOOR" | "SINGLE_WICK_EXIT" | "INCOMPLETE_SETUP" | "MISSING_DEPTH";

export interface CanonicalFeed {
  live: boolean;
  stocks: LiveStockQuote[];
  sourceState?: FeedSourceState;
}

export interface EligibilityInput {
  alert: MarketAlert;
  feed: CanonicalFeed;
  shariahFilter: ShariahFilter;
  confirm: Map<string, ConfirmHold>;
  tick: string;
  seen: Set<string>;
  /** Last fired alert per symbol and kind. Without it, only the per-level dedupe applies. */
  cooldown?: Map<string, AlertCooldownMark>;
  now?: Date;
}

export type Eligibility =
  | { ok: true; alert: MarketAlert; downgrade: AlertDowngradeReason | null }
  | { ok: false; reason: AlertBlockReason };

export function canonicalQuote(feed: CanonicalFeed, symbol: string): LiveStockQuote | null {
  const ticker = symbol.trim().toUpperCase();
  return feed.stocks.find((row) => row.symbol === ticker) ?? null;
}

/** Previous close behind a canonical quote, from its change or change percent. Null when neither is known. */
export function quotePrevClose(quote: Pick<LiveStockQuote, "price" | "change" | "changePct"> | null | undefined): number | null {
  if (!quote || !(quote.price > 0)) return null;
  if (quote.change != null && Number.isFinite(quote.change)) {
    const previous = quote.price - quote.change;
    return previous > 0 ? previous : null;
  }
  if (quote.changePct != null && Number.isFinite(quote.changePct) && quote.changePct > -100) {
    return quote.price / (1 + quote.changePct / 100);
  }
  return null;
}

function movedEnough(before: number | null, after: number | null | undefined): boolean {
  if (before == null || after == null || !(before > 0) || !Number.isFinite(after)) return false;
  return (Math.abs(after - before) / before) * 100 >= ALERT_MIN_DELTA_PCT;
}

/** True when a screen price disagrees with the canonical quote beyond the parity tolerance. */
export function priceMismatch(screenPrice: number | null | undefined, canonicalPrice: number | null | undefined): boolean {
  if (screenPrice == null || canonicalPrice == null) return false;
  if (!(screenPrice > 0) || !(canonicalPrice > 0)) return false;
  return Math.abs(screenPrice - canonicalPrice) / canonicalPrice > PRICE_PARITY_TOLERANCE;
}

function isExitAlert(alert: MarketAlert): boolean {
  return (
    alert.kind === "trap" ||
    alert.title.includes(FULL_EXIT) ||
    alert.title.includes(CAUTIOUS_EXIT) ||
    alert.title.includes(LIQUIDITY_EXIT_WARN) ||
    alert.title.includes(LIQUIDITY_EXIT_CRITICAL) ||
    alert.title.includes(LIQUIDITY_EXIT_RESTRICTED)
  );
}

function isCriticalFallbackExit(alert: MarketAlert): boolean {
  return alert.title.includes(LIQUIDITY_EXIT_CRITICAL);
}

function isRestrictedFallbackExit(alert: MarketAlert): boolean {
  return alert.title.includes(LIQUIDITY_EXIT_RESTRICTED);
}

function isEntryAlert(alert: MarketAlert): boolean {
  return alert.kind === "surge" || alert.title.includes(PROACTIVE_ENTRY);
}

/** Dedupe key: one alert per symbol, kind, and price level in a session. */
export function alertDedupeKey(alert: MarketAlert, day: string): string {
  const level = alert.alertPrice != null ? alert.alertPrice.toFixed(2) : "-";
  return `${day}:${alert.symbol}:${alert.kind}:${level}`;
}

function retitle(alert: MarketAlert, from: string, to: string): MarketAlert {
  if (alert.title.includes(from)) return { ...alert, title: alert.title.replace(from, to) };
  return { ...alert, title: `${alert.title} · ${to}` };
}

/**
 * One gate for every trade alert. Blocked alerts carry a reason code. Entries that pass
 * with incomplete liquidity are downgraded to `دخول حذر` / `مراقبة`. `خروج كلي` needs a
 * second confirmed tick, otherwise it is shown as `خروج حذر`.
 */
export function alertEligibility(input: EligibilityInput): Eligibility {
  const { alert, feed, shariahFilter, confirm, tick, seen } = input;
  const now = input.now ?? new Date();
  const phase = tasiSessionPhase(now);
  const trading = phase === "preopen" || phase === "open" || phase === "auction";
  const symbol = alert.symbol.trim().toUpperCase();

  if (!symbol || isBlockedSymbol(symbol, null, alert.name) || !passesShariahFilter(symbol, shariahFilter)) {
    return { ok: false, reason: "SHARIAH_BLOCKED" };
  }
  /** Price predates the last completed session (`قراءة محفوظة`): no alert of any kind. */
  if (alert.isStaleSnapshot === true) return { ok: false, reason: "STALE_CACHED_QUOTE" };
  if (isCloseRecommendationLabel(alert.title) && closeSectionLocked(now)) {
    return { ok: false, reason: phase === "auction" ? "AUCTION_NOT_FINAL" : "CLOSE_LOCKED" };
  }
  const closedSource = feed.sourceState === "cached_closed";
  /** A cached/closed snapshot never fires new entry or exit alerts; only released close recommendations pass. */
  if (!feed.live && (isEntryAlert(alert) || isExitAlert(alert)) && !isCloseRecommendationLabel(alert.title)) {
    return { ok: false, reason: closedSource ? "SOURCE_CLOSED" : "FEED_STALE" };
  }
  if (trading) {
    if (!feed.live) return { ok: false, reason: closedSource ? "SOURCE_CLOSED" : "FEED_STALE" };
    const quote = canonicalQuote(feed, symbol);
    if (!quote) return { ok: false, reason: "ROW_MISSING" };
    if (!(quote.price > 0)) return { ok: false, reason: "PRICE_MISSING" };
    if (quotePrevClose(quote) == null) return { ok: false, reason: "PREV_CLOSE_MISSING" };
    if (priceMismatch(alert.alertPrice, quote.price)) return { ok: false, reason: "MISMATCH" };
  }

  const day = now.toISOString().slice(0, 10);
  const key = alertDedupeKey(alert, day);
  if (seen.has(key)) return { ok: false, reason: "DUPLICATE" };

  const firedPrice = alert.alertPrice ?? canonicalQuote(feed, symbol)?.price ?? null;
  const cooldownKey = `${symbol}:${alert.kind}`;
  const mark = input.cooldown?.get(cooldownKey);
  if (mark && now.getTime() - mark.at < ALERT_COOLDOWN_MS && !movedEnough(mark.price, firedPrice)) {
    return { ok: false, reason: "COOLDOWN" };
  }

  let shown = alert;
  let downgrade: AlertDowngradeReason | null = null;

  if (isCriticalFallbackExit(alert) || isRestrictedFallbackExit(alert)) {
    if (!feed.live || feed.sourceState === "cached_closed") {
      return { ok: false, reason: feed.sourceState === "cached_closed" ? "SOURCE_CLOSED" : "FEED_STALE" };
    }
    if (isCriticalFallbackExit(alert)) {
      shown = retitle(shown, LIQUIDITY_EXIT_CRITICAL, LIQUIDITY_EXIT_RESTRICTED);
      downgrade = "MISSING_DEPTH";
    }
  }

  if (isEntryAlert(alert)) {
    /** Negative or flat net flow never fires a top-priority entry; feeds without buy/sell prints report flow as 0. */
    if (alert.netFlow != null && alert.netFlow < 0) return { ok: false, reason: "NEGATIVE_FLOW" };
    if (alert.netFlow === 0) return { ok: false, reason: "FLOW_MISSING" };
    if (!confirmSignal(confirm, `entry:${symbol}`, true, 2, tick)) return { ok: false, reason: "UNCONFIRMED_TICK" };
    const quote = canonicalQuote(feed, symbol);
    const turnover = quote?.turnover ?? null;
    const multiple = alert.liquidityMultiple ?? null;
    const strong = alert.liquidityState === "strong";
    const liquid = turnover != null && turnover >= ENTRY_SAR_FLOOR && multiple != null && multiple >= ENTRY_LIQUIDITY_MULTIPLE;
    if (alert.alertPrice == null) {
      shown = retitle(shown, PROACTIVE_ENTRY, WATCH_ONLY);
      downgrade = "INCOMPLETE_SETUP";
    } else if (!liquid || !strong) {
      shown = retitle(shown, PROACTIVE_ENTRY, CAUTIOUS_ENTRY);
      downgrade = "LIQUIDITY_BELOW_FLOOR";
    }
  }

  if (isExitAlert(alert) && alert.title.includes(FULL_EXIT)) {
    if (!confirmSignal(confirm, `exit:${symbol}`, true, 2, tick)) {
      shown = retitle(shown, FULL_EXIT, CAUTIOUS_EXIT);
      downgrade = "SINGLE_WICK_EXIT";
    }
  }

  seen.add(key);
  input.cooldown?.set(cooldownKey, { at: now.getTime(), price: firedPrice });
  return { ok: true, alert: shown, downgrade };
}

/** `محفظة رزق` holdings first, then the existing order. */
export function prioritizePortfolio<T extends { symbol: string }>(alerts: T[], held: Set<string>): T[] {
  return [...alerts].sort((left, right) => Number(held.has(right.symbol)) - Number(held.has(left.symbol)));
}

export interface SuppressedAlert {
  id: string;
  symbol: string;
  title: string;
  reason: AlertBlockReason;
  at: string;
}

const SUPPRESSED_LIMIT = 200;
const suppressed: SuppressedAlert[] = [];

export function recordSuppressed(alert: MarketAlert, reason: AlertBlockReason, now: Date = new Date()): void {
  const last = suppressed[suppressed.length - 1];
  if (last && last.id === alert.id && last.reason === reason) return;
  suppressed.push({ id: alert.id, symbol: alert.symbol, title: alert.title, reason, at: now.toISOString() });
  if (suppressed.length > SUPPRESSED_LIMIT) suppressed.splice(0, suppressed.length - SUPPRESSED_LIMIT);
  if (typeof window !== "undefined") {
    (window as Window & { __rizgSuppressedAlerts?: SuppressedAlert[] }).__rizgSuppressedAlerts = suppressed;
  }
}

export function suppressedAlerts(): SuppressedAlert[] {
  return [...suppressed];
}

/** Newest reason an alert on this symbol was held in this tab, for the per-symbol diagnostics badge. */
export function lastSuppressedReason(symbol: string): AlertBlockReason | null {
  const ticker = symbol.trim().toUpperCase();
  for (let index = suppressed.length - 1; index >= 0; index -= 1) {
    if (suppressed[index].symbol.trim().toUpperCase() === ticker) return suppressed[index].reason;
  }
  return null;
}
