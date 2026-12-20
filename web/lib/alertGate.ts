import { LIVE_FEED_MAX_AGE_MS } from "@/lib/liveFeed";
import { tasiQuoteAgeMs } from "@/lib/tasiQuoteSource";

export const ALERT_CONFIRM_TICKS = 2;
export const LIVE_FEED_COVERAGE_FLOOR = 80;
export const LIVE_FEED_COVERAGE_RATIO = 0.45;

/** Mobile/UI trade alerts fire only on a fresh TickerChart Web print. */
export function tickerchartAlertsAllowed(input: {
  feed?: string | null;
  receivedAt?: string | null;
  now?: Date;
}): boolean {
  if (input.feed !== "tickerchart-web") return false;
  const age = tasiQuoteAgeMs(input.receivedAt, input.now ?? new Date());
  return age != null && age <= LIVE_FEED_MAX_AGE_MS;
}

export interface ConfirmHold {
  count: number;
  tick: string;
}

/** Require the same condition on consecutive observations so a single wick cannot fire. */
export function confirmSignal(
  state: Map<string, ConfirmHold>,
  key: string,
  active: boolean,
  needed = ALERT_CONFIRM_TICKS,
  tick = "",
): boolean {
  if (!active) {
    state.delete(key);
    return false;
  }
  const prior = state.get(key);
  if (prior && tick && prior.tick === tick) return prior.count >= needed;
  const next = (prior?.count ?? 0) + 1;
  state.set(key, { count: next, tick });
  return next >= needed;
}

export function liveFeedExpectedCount(input: {
  expectedCount?: number | null;
  advances?: number | null;
  declines?: number | null;
  unchanged?: number | null;
}): number | null {
  if (input.expectedCount != null && input.expectedCount > 0) return Math.round(input.expectedCount);
  const parts = [input.advances, input.declines, input.unchanged];
  if (parts.every((value) => value == null)) return null;
  const total = parts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  return total > 0 ? total : null;
}

export function liveFeedCoverageIncomplete(stockCount: number, expectedCount: number | null): boolean {
  if (!(stockCount >= 0) || !Number.isFinite(stockCount)) return false;
  if (expectedCount != null && expectedCount > 0) {
    const floor = Math.min(expectedCount, Math.max(LIVE_FEED_COVERAGE_FLOOR, Math.round(expectedCount * LIVE_FEED_COVERAGE_RATIO)));
    return stockCount < floor;
  }
  return stockCount > 0 && stockCount < LIVE_FEED_COVERAGE_FLOOR;
}

export function liveFeedTurnoverSar(payload: {
  live?: boolean;
  tasi?: { turnover?: number | null; liquidity?: number | null; marketFlowPct?: number | null } | null;
} | null): number | null {
  if (!payload?.live || !payload.tasi) return null;
  const turnover = payload.tasi.turnover ?? payload.tasi.liquidity;
  if (turnover == null || !Number.isFinite(turnover) || !(turnover > 1_000_000)) return null;
  if (payload.tasi.marketFlowPct != null && turnover === payload.tasi.marketFlowPct) return null;
  return turnover;
}

export type LiveFeedFidelity = "watch" | "trades" | "depth";

export function liveFeedFidelityLabel(fidelity: LiveFeedFidelity | null | undefined): string {
  if (fidelity === "trades" || fidelity === "depth") return "صفقات تفصيلية / عمق السوق";
  return "متابع السوق (تقديري)";
}
