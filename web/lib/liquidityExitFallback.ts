import type { LiveFeedClientSnapshot } from "@/lib/liveFeedQuote";
import { liveFeedClientFresh } from "@/lib/liveFeedQuote";
import type { LiveStockQuote } from "@/lib/liveFeed";
import { LIVE_FEED_MAX_AGE_MS, liveFeedAgeMs } from "@/lib/liveFeed";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import type { MarketAlert } from "@/lib/notifications";
import { isBlockedSymbol } from "@/lib/shariah";
import { canonicalScreenQuote, drawdownFromHigh } from "@/lib/canonicalScreenQuote";

export const LIQUIDITY_EXIT_WARN = "تحذير خروج سيولة";
export const LIQUIDITY_EXIT_CRITICAL = "خروج سيولة طارئ · بيانات عمق ناقصة";
export const LIQUIDITY_EXIT_RESTRICTED = "خروج سيولة مقيّد · ثقة منخفضة · بيانات عمق ناقصة";
export const SWING_REVERSAL_PCT = 5.5;

const TIER_DRAWDOWN = {
  large: { warn: 3.0, critical: 5.0 },
  mid: { warn: 4.5, critical: 7.0 },
  high_vol: { warn: 5.5, critical: 8.5 },
} as const;

const LARGE_CAP = new Set([
  "1010",
  "1020",
  "1030",
  "1050",
  "1060",
  "1080",
  "1120",
  "1140",
  "1150",
  "1180",
  "1211",
  "2010",
  "2020",
  "2082",
  "2222",
  "2280",
  "2290",
  "2330",
  "2350",
  "2380",
  "4030",
  "4200",
  "5110",
  "7010",
  "7020",
  "8010",
  "8210",
]);

export type LiquidityTier = keyof typeof TIER_DRAWDOWN;

export interface FallbackExitContext {
  live?: boolean;
  sourceState?: LiveFeedClientSnapshot["sourceState"];
  receivedAt?: string | null;
  depthPresent?: boolean;
  now?: Date;
}

export function liquidityTier(symbol: string, price: number | null, high: number | null, low: number | null): LiquidityTier {
  const ticker = symbol.trim().toUpperCase();
  if (LARGE_CAP.has(ticker)) return "large";
  const span = high != null && low != null && high > 0 && high >= low ? ((high - low) / high) * 100 : null;
  if ((price != null && price < 10) || (span != null && span >= SWING_REVERSAL_PCT)) return "high_vol";
  return "mid";
}

function quoteAgeMs(quote: LiveStockQuote, receivedAt: string | null | undefined, now: Date): number | null {
  return liveFeedAgeMs(quote.asOf ?? receivedAt ?? null, now);
}

/** Canonical live-feed quotes carry price and session range only. Depth is absent unless a caller proves otherwise. */
export function fallbackQuoteFresh(quote: LiveStockQuote, context: FallbackExitContext = {}): boolean {
  const now = context.now ?? new Date();
  if (context.live === false) return false;
  if (context.sourceState === "cached_closed" || context.sourceState === "awaiting_first_ingest") return false;
  const age = quoteAgeMs(quote, context.receivedAt, now);
  if (age != null && age > LIVE_FEED_MAX_AGE_MS) return false;
  return quote.price > 0;
}

export function fallbackExitForQuote(quote: LiveStockQuote, now: Date = new Date(), context: FallbackExitContext = {}): MarketAlert | null {
  const screen = canonicalScreenQuote(quote, null);
  const price = screen.price;
  const high = screen.high;
  if (price == null || high == null) return null;
  if (!fallbackQuoteFresh(quote, { ...context, now })) return null;
  const symbol = quote.symbol.trim().toUpperCase();
  if (!symbol || isBlockedSymbol(symbol, null, quote.name ?? undefined)) return null;
  const name = displayCompanyTitle(symbol, quote.name ?? undefined) || quote.name || symbol;
  if (!name || name === symbol) return null;
  const tier = liquidityTier(symbol, price, high, screen.low);
  const bands = TIER_DRAWDOWN[tier];
  const drawdown = drawdownFromHigh(price, high) ?? 0;
  const reversed = high > (screen.open ?? 0) || high > price;
  const severe = drawdown >= bands.critical;
  const warning = drawdown >= bands.warn || (reversed && drawdown >= SWING_REVERSAL_PCT);
  if (!severe && !warning) return null;
  const depthPresent = context.depthPresent === true;
  const title = severe && depthPresent ? LIQUIDITY_EXIT_CRITICAL : severe ? LIQUIDITY_EXIT_RESTRICTED : LIQUIDITY_EXIT_WARN;
  const at = now.toISOString();
  const day = at.slice(0, 10);
  return {
    id: `${severe && depthPresent ? "exit-critical" : severe ? "exit-restricted" : "exit-warn"}-${symbol}-${day}`,
    kind: "trap",
    type: "alert",
    symbol,
    name,
    title,
    message: `تراجع ${drawdown.toFixed(2)}٪ من قمة الجلسة ${high.toFixed(2)} · السعر ${price.toFixed(2)}`,
    at,
    time: at,
    alertPrice: price,
    liquidityState: "absent",
    reason: `تراجع ${drawdown.toFixed(2)}٪ من قمة الجلسة`,
  };
}

/** Live-feed fallback exits. A closed, cached, or stale snapshot stays silent. */
export function fallbackLiquidityExitAlerts(
  feed: LiveFeedClientSnapshot | null | undefined,
  now: Date = new Date(),
): MarketAlert[] {
  if (!feed?.live || !feed.stocks?.length) return [];
  if (feed.sourceState === "cached_closed" || feed.sourceState === "awaiting_first_ingest") return [];
  if (!liveFeedClientFresh(feed, now)) return [];
  const alerts: MarketAlert[] = [];
  for (const quote of feed.stocks) {
    const alert = fallbackExitForQuote(quote, now, {
      live: feed.live,
      sourceState: feed.sourceState,
      receivedAt: feed.receivedAt,
      depthPresent: false,
      now,
    });
    if (alert) alerts.push(alert);
  }
  return alerts;
}

export function mergeFallbackLiquidityExits(existing: MarketAlert[], fallback: MarketAlert[]): MarketAlert[] {
  const covered = new Set(
    existing
      .filter((item) => item.kind === "trap" || item.title.includes("خروج"))
      .map((item) => item.symbol.trim().toUpperCase()),
  );
  const extra = fallback.filter((item) => !covered.has(item.symbol.trim().toUpperCase()));
  return extra.length ? [...existing, ...extra] : existing;
}

export function isFallbackExitTitle(title: string): boolean {
  return title.includes(LIQUIDITY_EXIT_CRITICAL) || title.includes(LIQUIDITY_EXIT_RESTRICTED) || title.includes(LIQUIDITY_EXIT_WARN);
}

export function isCriticalFallbackExit(title: string): boolean {
  return title.includes(LIQUIDITY_EXIT_CRITICAL);
}

export function isRestrictedFallbackExit(title: string): boolean {
  return title.includes(LIQUIDITY_EXIT_RESTRICTED);
}
