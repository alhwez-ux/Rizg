import type { LiveFeedClientSnapshot } from "@/lib/liveFeedQuote";
import type { LiveStockQuote } from "@/lib/liveFeed";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import type { MarketAlert } from "@/lib/notifications";
import { isBlockedSymbol } from "@/lib/shariah";
import { canonicalScreenQuote, drawdownFromHigh } from "@/lib/canonicalScreenQuote";

export const LIQUIDITY_EXIT_WARN = "تحذير خروج سيولة";
export const LIQUIDITY_EXIT_CRITICAL = "خروج سيولة طارئ · بيانات عمق ناقصة";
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

export function liquidityTier(symbol: string, price: number | null, high: number | null, low: number | null): LiquidityTier {
  const ticker = symbol.trim().toUpperCase();
  if (LARGE_CAP.has(ticker)) return "large";
  const span = high != null && low != null && high > 0 && high >= low ? ((high - low) / high) * 100 : null;
  if ((price != null && price < 10) || (span != null && span >= SWING_REVERSAL_PCT)) return "high_vol";
  return "mid";
}

export function fallbackExitForQuote(quote: LiveStockQuote, now: Date = new Date()): MarketAlert | null {
  const screen = canonicalScreenQuote(quote, null);
  const price = screen.price;
  const high = screen.high;
  if (price == null || high == null) return null;
  const symbol = quote.symbol.trim().toUpperCase();
  if (!symbol || isBlockedSymbol(symbol, null, quote.name ?? undefined)) return null;
  const name = displayCompanyTitle(symbol, quote.name ?? undefined) || quote.name || symbol;
  if (!name || name === symbol) return null;
  const tier = liquidityTier(symbol, price, high, screen.low);
  const bands = TIER_DRAWDOWN[tier];
  const drawdown = drawdownFromHigh(price, high) ?? 0;
  const reversed = high > (screen.open ?? 0) || high > price;
  const critical = drawdown >= bands.critical;
  const warning = drawdown >= bands.warn || (reversed && drawdown >= SWING_REVERSAL_PCT);
  if (!critical && !warning) return null;
  const title = critical ? LIQUIDITY_EXIT_CRITICAL : LIQUIDITY_EXIT_WARN;
  const at = now.toISOString();
  const day = at.slice(0, 10);
  return {
    id: `${critical ? "exit-critical" : "exit-warn"}-${symbol}-${day}`,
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

/** Live-feed fallback exits. A closed or cached snapshot stays silent. */
export function fallbackLiquidityExitAlerts(
  feed: LiveFeedClientSnapshot | null | undefined,
  now: Date = new Date(),
): MarketAlert[] {
  if (!feed?.live || !feed.stocks?.length) return [];
  const alerts: MarketAlert[] = [];
  for (const quote of feed.stocks) {
    const alert = fallbackExitForQuote(quote, now);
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
  return title.includes(LIQUIDITY_EXIT_CRITICAL) || title.includes(LIQUIDITY_EXIT_WARN);
}

export function isCriticalFallbackExit(title: string): boolean {
  return title.includes(LIQUIDITY_EXIT_CRITICAL);
}
