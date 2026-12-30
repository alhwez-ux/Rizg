import { outsideDailyBand } from "@/lib/canonicalScreenQuote";
import { ICT_TIMING_WAIT, type IctTimingResult } from "@/lib/ictTiming";
import { isBlockedSymbol, isDebtInstrument, isExchangeFund, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { isFundName } from "@/lib/purification";
import {
  applyPullbackLivePrice,
  isSnatchQualified,
  pullbackReadiness,
  type PullbackRow,
} from "@/lib/pullbackDip";
import { pullbackKindLabel } from "@/lib/pullbackTableSort";
import { entryCloseConflict, type CanonicalQuote } from "@/lib/quoteSession";
import { FLOW_INFLOW_MIN, FLOW_RVOL_MIN, type FlowSplitRow } from "@/lib/flowSplit";
import type { MarketRecommendation } from "@/lib/recommendations";
import { TRADE_BURST_LABEL, type TradeBurstRow } from "@/lib/tradeBurstRadar";
import { cachedDailySeries } from "@/lib/dailySeries";

export const OVERVIEW_UNSYNCED = "غير متزامن";
export const OVERVIEW_DISTRIBUTIVE = "تحذير: انفجار تصريفي";
export const OVERVIEW_DISTRIBUTIVE_SHORT = "تحذير تصريف";

export type OverviewDeepLink = "tradeBurst" | "pullback" | "recommendations" | "reboundGroup" | "flow";

export interface OverviewQuote {
  price: number | null;
  changePct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  unsynced: boolean;
  outOfBand: boolean;
}

export const OVERVIEW_REBOUND_TRUE = "ارتداد حقيقي";
export const OVERVIEW_REBOUND_FAKE = "ارتداد وهمي";
export const OVERVIEW_REBOUND_DIP = "اختبار هبوط";
export const OVERVIEW_REBOUND_OPEN = "غير محسوم";
export type OverviewReboundLabel =
  | typeof OVERVIEW_REBOUND_TRUE
  | typeof OVERVIEW_REBOUND_FAKE
  | typeof OVERVIEW_REBOUND_DIP
  | typeof OVERVIEW_REBOUND_OPEN
  | "—";

export interface OverviewReadyRow {
  symbol: string;
  name: string;
  price: number | null;
  changePct: number | null;
  reason: string;
  source: "tradeBurst" | "pullback" | "recommendation";
  deepLink: OverviewDeepLink;
  entry: number | null;
  stop: number | null;
  target1: number | null;
  target2: number | null;
  unsynced: boolean;
  distributive: boolean;
}

export interface OverviewWatchRow {
  symbol: string;
  name: string;
  price: number | null;
  changePct: number | null;
  reason: string;
  trigger: number | null;
  triggerLabel: string;
  proximity: number;
  deepLink: OverviewDeepLink;
  unsynced: boolean;
  distributive: boolean;
  entry: number | null;
  stop: number | null;
  rebound: OverviewReboundLabel;
  reboundTitle: string;
}

export interface OverviewAlertRow {
  symbol: string;
  name: string;
  price: number | null;
  changePct: number | null;
  reason: string;
  netFlow: number | null;
  tracked: boolean;
  deepLink: OverviewDeepLink;
}

export function overviewSymbolAllowed(symbol: string, name: string, filter: ShariahFilter): boolean {
  const ticker = symbol.trim().toUpperCase();
  if (!/^[1-8]\d{3}$/.test(ticker)) return false;
  if (isBlockedSymbol(ticker, null, name) || isDebtInstrument(ticker, name) || isExchangeFund(ticker, name) || isFundName(name)) {
    return false;
  }
  return passesShariahFilter(ticker, filter);
}

export function overviewQuoteOf(
  quote: CanonicalQuote | null | undefined,
  fields: { price: number | null; changePct: number | null; open?: number | null; unsynced: boolean; outOfBand: boolean },
): OverviewQuote {
  if (!quote || fields.unsynced || fields.price == null) {
    return { price: null, changePct: null, open: null, high: null, low: null, unsynced: true, outOfBand: false };
  }
  return {
    price: fields.price,
    changePct: fields.changePct,
    open: quote.open != null && quote.open > 0 ? quote.open : fields.open ?? null,
    high: quote.high != null && quote.high > 0 ? quote.high : null,
    low: quote.low != null && quote.low > 0 ? quote.low : null,
    unsynced: false,
    outOfBand: fields.outOfBand || outsideDailyBand(fields.changePct, quote.symbol),
  };
}

export function overviewHardBlocked(row: { unsynced?: boolean; distributive?: boolean; reason?: string }): boolean {
  if (row.unsynced) return true;
  if (row.distributive) return true;
  const reason = row.reason ?? "";
  return reason.includes(OVERVIEW_UNSYNCED) || reason.includes(OVERVIEW_DISTRIBUTIVE);
}

function finitePrice(value: string | number | null | undefined): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function roundPx(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Display targets from the plan already on the row. Missing levels fall back to 1R / 2R, otherwise null. */
export function overviewPlanLevels(input: {
  entry: number | null;
  stop: number | null;
  target1?: number | null;
  target2?: number | null;
}): { target1: number | null; target2: number | null } {
  const entry = input.entry;
  const stop = input.stop;
  let target1 = finitePrice(input.target1);
  let target2 = finitePrice(input.target2);
  const risk = entry != null && stop != null && entry > stop ? entry - stop : null;
  if (target1 == null && risk != null && entry != null) target1 = roundPx(entry + risk);
  if (target2 == null && target1 != null && entry != null && target1 > entry) {
    target2 = roundPx(entry + (target1 - entry) * 2);
  } else if (target2 == null && risk != null && entry != null) {
    target2 = roundPx(entry + risk * 2);
  }
  return { target1, target2 };
}

function proximityOf(price: number | null, trigger: number | null): number {
  if (price == null || trigger == null || !(price > 0) || !(trigger > 0)) return Number.POSITIVE_INFINITY;
  return Math.abs(trigger - price) / price;
}

function nearLevel(price: number | null, level: number | null, band = 0.015): boolean {
  return proximityOf(price, level) <= band;
}

function sessionShapeReady(symbol: string, quote: OverviewQuote | undefined): boolean {
  if (quote?.open != null && quote.high != null && quote.low != null && quote.high >= quote.low) return true;
  const bars = cachedDailySeries(symbol)?.bars.length ?? 0;
  return bars >= 5;
}

function candleShape(quote: OverviewQuote): { closePos: number; upperWick: number } | null {
  const price = quote.price;
  const high = quote.high;
  const low = quote.low;
  if (price == null || high == null || low == null || !(high > low)) return null;
  const open = quote.open ?? price;
  const range = high - low;
  return {
    closePos: (price - low) / range,
    upperWick: (high - Math.max(open, price)) / range,
  };
}

export function overviewReboundOf(input: {
  symbol: string;
  quote: OverviewQuote | undefined;
  distributive: boolean;
  unsynced: boolean;
  netFlow: number | null;
  rvol: number | null;
  trigger: number | null;
  entry: number | null;
  stop: number | null;
  reason: string;
}): { rebound: OverviewReboundLabel; reboundTitle: string } {
  const quote = input.quote;
  if (input.unsynced || !quote || quote.unsynced || quote.price == null) {
    return { rebound: "—", reboundTitle: "غير متزامن: لا تُحسب قراءة الارتداد قبل مزامنة السعر." };
  }
  if (quote.outOfBand) {
    return { rebound: "—", reboundTitle: "خارج نطاق ±10%: قراءة الارتداد موقوفة حتى يعود السعر للنطاق." };
  }
  if (!sessionShapeReady(input.symbol, quote)) {
    return { rebound: "—", reboundTitle: "شموع غير كافية: لا يتوفر مدى الجلسة أو سلسلة يومية كافية لحسم الارتداد." };
  }

  const shape = candleShape(quote);
  const change = quote.changePct;
  const bounced = (change != null && change > 0) || (quote.open != null && quote.price > quote.open);
  const inflow = (input.netFlow != null && input.netFlow >= FLOW_INFLOW_MIN) || (input.rvol != null && input.rvol >= FLOW_RVOL_MIN && (change ?? 0) > 0);
  const outflow = (input.netFlow != null && input.netFlow <= -FLOW_INFLOW_MIN) || ((change ?? 0) < 0 && (input.rvol ?? 0) >= 1.2);
  const weakWick = shape != null && shape.upperWick >= 0.4;
  const closeConfirmed = shape != null && shape.closePos >= 0.62 && shape.upperWick < 0.38;
  const reference = input.trigger ?? input.entry ?? quote.open;
  const heldReference = reference == null || quote.price >= reference;
  const testingStop = nearLevel(quote.price, input.stop, 0.018) || (input.stop != null && quote.price <= input.stop * 1.01);
  const testingEntry =
    nearLevel(quote.price, input.entry ?? input.trigger, 0.018) ||
    input.reason.includes("اقتراب دخول الهبوط") ||
    input.reason.includes("انتظار إعادة اختبار");

  if (input.distributive) {
    return {
      rebound: OVERVIEW_REBOUND_FAKE,
      reboundTitle: "ارتداد وهمي: تحذير: انفجار تصريفي — ضغط تصريف يمنع اعتبار الارتداد حقيقياً.",
    };
  }
  if (bounced && closeConfirmed && inflow && heldReference && !weakWick && !testingStop) {
    return {
      rebound: OVERVIEW_REBOUND_TRUE,
      reboundTitle: "ارتداد حقيقي: الإغلاق قرب قمة الجلسة مع تأكيد الحجم/السيولة والثبات فوق المستوى المرجعي.",
    };
  }
  if (bounced && (outflow || weakWick || (shape != null && shape.closePos < 0.45) || !heldReference)) {
    return {
      rebound: OVERVIEW_REBOUND_FAKE,
      reboundTitle: outflow
        ? "ارتداد وهمي: السعر يرتفع لحظياً بينما صافي السيولة خارج أو الحجم لا يؤكد الإغلاق."
        : "ارتداد وهمي: ذيل علوي ضعيف أو إغلاق بعيد عن القمة بعد محاولة الارتداد.",
    };
  }
  if (testingStop || testingEntry || ((change ?? 0) < 0 && (input.stop == null || quote.price > input.stop))) {
    return {
      rebound: OVERVIEW_REBOUND_DIP,
      reboundTitle: testingStop
        ? "اختبار هبوط: السعر يختبر الوقف/المستوى المرجعي دون تأكيد ارتداد."
        : "اختبار هبوط: السعر يقترب من الدخول أو يعيد اختبار المستوى مع سيولة غير مكتملة.",
    };
  }
  return {
    rebound: OVERVIEW_REBOUND_OPEN,
    reboundTitle: "غير محسوم: الحجم والإغلاق والقرب من المستوى لم يحسموا ارتداداً حقيقياً أو وهمياً بعد.",
  };
}

function withWatchRebound(
  row: Omit<OverviewWatchRow, "rebound" | "reboundTitle">,
  quote: OverviewQuote | undefined,
  flow: { netFlow: number | null; rvol: number | null },
): OverviewWatchRow {
  return {
    ...row,
    ...overviewReboundOf({
      symbol: row.symbol,
      quote,
      distributive: row.distributive,
      unsynced: row.unsynced,
      netFlow: flow.netFlow,
      rvol: flow.rvol,
      trigger: row.trigger,
      entry: row.entry,
      stop: row.stop,
      reason: row.reason,
    }),
  };
}

function withPlanFallback(winner: OverviewReadyRow, other: OverviewReadyRow): OverviewReadyRow {
  const entry = winner.entry ?? other.entry;
  const stop = winner.stop ?? other.stop;
  const levels = overviewPlanLevels({
    entry,
    stop,
    target1: winner.target1 ?? other.target1,
    target2: winner.target2 ?? other.target2,
  });
  return { ...winner, entry, stop, ...levels };
}

function betterReady(current: OverviewReadyRow | undefined, next: OverviewReadyRow): OverviewReadyRow {
  if (!current) return next;
  const rank = { pullback: 0, tradeBurst: 1, recommendation: 2 };
  if (rank[next.source] < rank[current.source]) {
    return withPlanFallback({ ...next, reason: `${next.reason} · ${current.reason}` }, current);
  }
  return withPlanFallback(
    { ...current, reason: current.reason.includes(next.reason) ? current.reason : `${current.reason} · ${next.reason}` },
    next,
  );
}

export function collectReadyRows(input: {
  bursts: readonly TradeBurstRow[];
  pullbacks: readonly PullbackRow[];
  recommendations: readonly MarketRecommendation[];
  quotes: ReadonlyMap<string, OverviewQuote>;
  accumulation: ReadonlySet<string>;
  outflow: ReadonlySet<string>;
  distributive: ReadonlySet<string>;
  filter: ShariahFilter;
}): OverviewReadyRow[] {
  const bySymbol = new Map<string, OverviewReadyRow>();

  for (const row of input.bursts) {
    if (row.klass !== "confirmed") continue;
    if (!overviewSymbolAllowed(row.symbol, row.name, input.filter)) continue;
    const quote = input.quotes.get(row.symbol);
    const next: OverviewReadyRow = {
      symbol: row.symbol,
      name: row.name,
      price: quote?.price ?? null,
      changePct: quote?.changePct ?? null,
      reason: TRADE_BURST_LABEL.confirmed,
      source: "tradeBurst",
      deepLink: "tradeBurst",
      entry: null,
      stop: null,
      target1: null,
      target2: null,
      unsynced: row.unsynced || quote?.unsynced === true || quote?.price == null,
      distributive: input.distributive.has(row.symbol),
    };
    if (overviewHardBlocked(next) || quote?.outOfBand) continue;
    bySymbol.set(row.symbol, betterReady(bySymbol.get(row.symbol), next));
  }

  for (const row of input.pullbacks) {
    if (!overviewSymbolAllowed(row.symbol, row.name, input.filter)) continue;
    const quote = input.quotes.get(row.symbol);
    const priced = applyPullbackLivePrice(row, quote?.price);
    const unsynced = quote?.unsynced === true || quote?.price == null;
    if (!isSnatchQualified(priced, { unsynced })) continue;
    const next: OverviewReadyRow = {
      symbol: row.symbol,
      name: row.name,
      price: quote?.price ?? null,
      changePct: quote?.changePct ?? null,
      reason: pullbackKindLabel(row.kind),
      source: "pullback",
      deepLink: "pullback",
      entry: row.entry,
      stop: row.stop,
      ...overviewPlanLevels({ entry: row.entry, stop: row.stop, target1: row.target1, target2: row.target2 }),
      unsynced,
      distributive: input.distributive.has(row.symbol),
    };
    if (overviewHardBlocked(next) || quote?.outOfBand) continue;
    bySymbol.set(row.symbol, betterReady(bySymbol.get(row.symbol), next));
  }

  for (const row of input.recommendations) {
    const symbol = row.symbol.trim().toUpperCase();
    if (!overviewSymbolAllowed(symbol, row.name, input.filter)) continue;
    if (input.accumulation.has(symbol) || input.outflow.has(symbol) || input.distributive.has(symbol)) continue;
    const quote = input.quotes.get(symbol);
    const unsynced = quote?.unsynced === true || quote?.price == null;
    if (unsynced || quote?.outOfBand) continue;
    if (entryCloseConflict(row.entry_price, quote?.price ?? null, quote?.changePct ?? null)) continue;
    const next: OverviewReadyRow = {
      symbol,
      name: row.name,
      price: quote?.price ?? null,
      changePct: quote?.changePct ?? null,
      reason: row.signal_type || "توصية",
      source: "recommendation",
      deepLink: "recommendations",
      entry: finitePrice(row.entry_price),
      stop: finitePrice(row.stop_loss),
      ...overviewPlanLevels({
        entry: finitePrice(row.entry_price),
        stop: finitePrice(row.stop_loss),
        target1: finitePrice(row.target_price),
      }),
      unsynced: false,
      distributive: false,
    };
    if (overviewHardBlocked(next)) continue;
    bySymbol.set(symbol, betterReady(bySymbol.get(symbol), next));
  }

  return [...bySymbol.values()].sort((left, right) => left.symbol.localeCompare(right.symbol, "en"));
}

export function collectWatchRows(input: {
  accumulation: readonly FlowSplitRow[];
  pullbacks: readonly PullbackRow[];
  bursts?: readonly TradeBurstRow[];
  recommendations?: readonly MarketRecommendation[];
  ict: ReadonlyMap<string, IctTimingResult>;
  quotes: ReadonlyMap<string, OverviewQuote>;
  ready: ReadonlySet<string>;
  names: ReadonlyMap<string, string>;
  distributive: ReadonlySet<string>;
  filter: ShariahFilter;
}): OverviewWatchRow[] {
  const bySymbol = new Map<string, Omit<OverviewWatchRow, "rebound" | "reboundTitle">>();
  const flow = new Map<string, { netFlow: number | null; rvol: number | null }>();
  for (const row of input.accumulation) flow.set(row.symbol, { netFlow: row.netFlow, rvol: row.rvol });
  for (const row of input.bursts ?? []) {
    if (!flow.has(row.symbol)) flow.set(row.symbol, { netFlow: row.netFlow, rvol: row.rvol });
  }
  for (const row of input.recommendations ?? []) {
    const symbol = row.symbol.trim().toUpperCase();
    if (!flow.has(symbol)) flow.set(symbol, { netFlow: row.net_flow ?? null, rvol: row.volume_ratio });
  }

  for (const row of input.accumulation) {
    if (input.ready.has(row.symbol)) continue;
    if (!overviewSymbolAllowed(row.symbol, row.name, input.filter)) continue;
    const quote = input.quotes.get(row.symbol);
    if (row.unsynced || quote?.unsynced || quote?.outOfBand || quote?.price == null) continue;
    const trigger = row.breakoutLevel;
    bySymbol.set(row.symbol, {
      symbol: row.symbol,
      name: row.name,
      price: quote.price,
      changePct: quote.changePct,
      reason: "تجميع لم يعطِ بعد",
      trigger,
      triggerLabel: trigger != null ? `مشروط بالاختراق ${trigger.toFixed(2)}` : "مشروط بالاختراق",
      proximity: proximityOf(quote.price, trigger),
      deepLink: "recommendations",
      unsynced: false,
      distributive: input.distributive.has(row.symbol),
      entry: trigger,
      stop: null,
    });
  }

  for (const row of input.pullbacks) {
    if (input.ready.has(row.symbol)) continue;
    if (!overviewSymbolAllowed(row.symbol, row.name, input.filter)) continue;
    const quote = input.quotes.get(row.symbol);
    if (!quote || quote.unsynced || quote.outOfBand || quote.price == null) continue;
    const priced = applyPullbackLivePrice(row, quote.price);
    if (pullbackReadiness(priced) !== "waiting" && row.status !== "near") continue;
    const next: Omit<OverviewWatchRow, "rebound" | "reboundTitle"> = {
      symbol: row.symbol,
      name: row.name,
      price: quote.price,
      changePct: quote.changePct,
      reason: "اقتراب دخول الهبوط",
      trigger: row.entry,
      triggerLabel: `دخول ${row.entry.toFixed(2)}`,
      proximity: proximityOf(quote.price, row.entry),
      deepLink: "pullback",
      unsynced: false,
      distributive: input.distributive.has(row.symbol),
      entry: row.entry,
      stop: row.stop,
    };
    const current = bySymbol.get(row.symbol);
    if (!current || next.proximity < current.proximity) bySymbol.set(row.symbol, next);
  }

  for (const [symbol, timing] of input.ict) {
    if (timing.status !== ICT_TIMING_WAIT) continue;
    if (input.ready.has(symbol)) continue;
    const quote = input.quotes.get(symbol);
    if (!quote || quote.unsynced || quote.outOfBand || quote.price == null) continue;
    const name = input.names.get(symbol) || symbol;
    if (!overviewSymbolAllowed(symbol, name, input.filter)) continue;
    const current = bySymbol.get(symbol);
    if (current) {
      bySymbol.set(symbol, {
        ...current,
        reason: current.reason.includes(ICT_TIMING_WAIT) ? current.reason : `${current.reason} · ${ICT_TIMING_WAIT}`,
      });
      continue;
    }
    bySymbol.set(symbol, {
      symbol,
      name,
      price: quote.price,
      changePct: quote.changePct,
      reason: ICT_TIMING_WAIT,
      trigger: null,
      triggerLabel: ICT_TIMING_WAIT,
      proximity: Number.POSITIVE_INFINITY,
      deepLink: "reboundGroup",
      unsynced: false,
      distributive: input.distributive.has(symbol),
      entry: null,
      stop: null,
    });
  }

  return [...bySymbol.values()]
    .map((row) => withWatchRebound(row, input.quotes.get(row.symbol), flow.get(row.symbol) ?? { netFlow: null, rvol: null }))
    .sort((left, right) => {
      if (left.proximity !== right.proximity) return left.proximity - right.proximity;
      return left.symbol.localeCompare(right.symbol, "en");
    });
}

export function collectAlertRows(input: {
  bursts: readonly TradeBurstRow[];
  outflow: readonly FlowSplitRow[];
  quotes: ReadonlyMap<string, OverviewQuote>;
  tracked: ReadonlySet<string>;
  watch: ReadonlySet<string>;
  filter: ShariahFilter;
}): OverviewAlertRow[] {
  const bySymbol = new Map<string, OverviewAlertRow>();

  for (const row of input.bursts) {
    if (row.klass !== "distributive") continue;
    if (input.watch.has(row.symbol) && !input.tracked.has(row.symbol)) continue;
    if (!overviewSymbolAllowed(row.symbol, row.name, input.filter)) continue;
    const quote = input.quotes.get(row.symbol);
    bySymbol.set(row.symbol, {
      symbol: row.symbol,
      name: row.name,
      price: quote?.price ?? row.price,
      changePct: quote?.changePct ?? row.changePct,
      reason: OVERVIEW_DISTRIBUTIVE,
      netFlow: row.netFlow,
      tracked: input.tracked.has(row.symbol),
      deepLink: "tradeBurst",
    });
  }

  for (const row of input.outflow) {
    if (input.watch.has(row.symbol) && !input.tracked.has(row.symbol)) continue;
    if (!overviewSymbolAllowed(row.symbol, row.name, input.filter)) continue;
    const quote = input.quotes.get(row.symbol);
    const current = bySymbol.get(row.symbol);
    const next: OverviewAlertRow = {
      symbol: row.symbol,
      name: row.name,
      price: quote?.price ?? row.price,
      changePct: quote?.changePct ?? row.changePct,
      reason: current?.reason ?? "خروج سيولة عالٍ",
      netFlow: row.netFlow,
      tracked: input.tracked.has(row.symbol),
      deepLink: current ? current.deepLink : "recommendations",
    };
    if (current) {
      bySymbol.set(row.symbol, {
        ...current,
        netFlow: current.netFlow ?? row.netFlow,
        reason: current.reason.includes("خروج") ? current.reason : `${current.reason} · خروج سيولة عالٍ`,
      });
    } else {
      bySymbol.set(row.symbol, next);
    }
  }

  return [...bySymbol.values()].sort((left, right) => {
    if (left.tracked !== right.tracked) return left.tracked ? -1 : 1;
    const flow = Math.abs(right.netFlow ?? 0) - Math.abs(left.netFlow ?? 0);
    if (flow !== 0) return flow;
    return left.symbol.localeCompare(right.symbol, "en");
  });
}

export function recommendationOutflow(row: MarketRecommendation, changePct: number | null): boolean {
  const net = row.net_flow;
  const heavyOut = net != null && net < 0 && Math.abs(net) >= 1_000_000;
  const weakMfi = row.mfi != null && row.mfi <= 35 && (changePct ?? 0) < 0;
  return heavyOut || weakMfi;
}
