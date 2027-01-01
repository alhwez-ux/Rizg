import { fetchCompletedDailySeries, type OhlcBar } from "@/lib/dailySeries";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import { liveStockQuote } from "@/lib/liveFeedQuote";
import type { LiveStockQuote } from "@/lib/liveFeed";
import {
  canonicalCloseFields,
  type CanonicalQuote,
  type QuoteSessionStore,
} from "@/lib/quoteSession";
import { isBlockedSymbol, isDebtInstrument, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { isPostCloseSession, latestCompletedSession } from "@/lib/tasiClock";
import { moneyRound, tickSize } from "@/lib/tradeTargets";

export const CANDLE_STATUSES = [
  "ابتلاع بيعي",
  "ابتلاع شرائي",
  "اختراق شرائي",
  "اختراق بيعي",
  "انعكاس",
  "هبوط",
  "ترقب",
] as const;

export type CandleStatus = (typeof CANDLE_STATUSES)[number];

export const CANDLE_GUIDANCE = ["شراء", "بيع", "مراقبة"] as const;
export type CandleGuidance = (typeof CANDLE_GUIDANCE)[number];

export const CANDLE_UNSYNCED = "غير متزامن";
export const CANDLE_BAND = "خارج نطاق ±10%";

export const CANDLE_LOOKBACKS = ["3-5", "10", "20"] as const;
export type CandleLookbackId = (typeof CANDLE_LOOKBACKS)[number];
export const DEFAULT_CANDLE_LOOKBACK: CandleLookbackId = "10";

export const CANDLE_LOOKBACK_OPTIONS: ReadonlyArray<{
  id: CandleLookbackId;
  sessions: number;
  minSessions: number;
  minMove: number;
  label: string;
  noteSpan: string;
}> = [
  { id: "3-5", sessions: 5, minSessions: 3, minMove: 0.006, label: "3–5 جلسات", noteSpan: "3–5 جلسات" },
  { id: "10", sessions: 10, minSessions: 8, minMove: 0.012, label: "10 جلسات", noteSpan: "10 جلسات" },
  { id: "20", sessions: 20, minSessions: 16, minMove: 0.02, label: "20 جلسة", noteSpan: "20 جلسة" },
];

export type PriorTrend = "هابط" | "صاعد" | "عرضي";

export interface PriorContext {
  lookback: CandleLookbackId;
  sessions: number;
  trend: PriorTrend;
  changePct: number | null;
  note: string;
}

const BREAKOUT_LOOKBACK = 20;
const VOLUME_LOOKBACK = 20;
const RVOL_CONFIRM = 1.2;
const MIN_BARS = 3;
const REWARD_R = 2;

export function candleLookbackOption(id: CandleLookbackId = DEFAULT_CANDLE_LOOKBACK) {
  return CANDLE_LOOKBACK_OPTIONS.find((item) => item.id === id) ?? CANDLE_LOOKBACK_OPTIONS[1];
}

export function isCandleLookbackId(value: string): value is CandleLookbackId {
  return (CANDLE_LOOKBACKS as readonly string[]).includes(value);
}

export interface CandleBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
}

export interface CandleRadarRow {
  symbol: string;
  name: string;
  closePrice: number | null;
  status: CandleStatus;
  guidance: CandleGuidance;
  price: number | null;
  target: number | null;
  stop: number | null;
  rr: number | null;
  volumeTag: string;
  unsynced: boolean;
  outOfBand: boolean;
  actionable: boolean;
  gate: string | null;
  invalidation: string;
  priorTrend: PriorTrend;
  lookback: CandleLookbackId;
  contextNote: string;
  patternSummary: string;
  bars: CandleBar[];
}

export const CANDLE_RANGE_WATCH_SUMMARY = "نموذج شمعة داخل نطاق عرضي — بانتظار تأكيد الاختراق";
export const CANDLE_RANGE_WATCH_INVALIDATION = "لا يُعتمد الشراء أو البيع قبل إغلاق خارج النطاق العرضي.";

export const CANDLE_PATTERN_COPY: Record<
  CandleStatus,
  { title: string; summary: string; invalidation: string }
> = {
  "ابتلاع بيعي": {
    title: "ابتلاع بيعي",
    summary: "شمعة هابطة تبتلع جسم الشمعة الصاعدة السابقة بالكامل.",
    invalidation: "يُلغى النموذج بإغلاق فوق قمة شمعة الابتلاع.",
  },
  "ابتلاع شرائي": {
    title: "ابتلاع شرائي",
    summary: "شمعة صاعدة تبتلع جسم الشمعة الهابطة السابقة بالكامل.",
    invalidation: "يُلغى النموذج بإغلاق دون قاع شمعة الابتلاع.",
  },
  "اختراق شرائي": {
    title: "اختراق شرائي",
    summary: "إغلاق صاعد فوق أعلى قمة في آخر 20 جلسة.",
    invalidation: "يُلغى النموذج بإغلاق دون مستوى الاختراق.",
  },
  "اختراق بيعي": {
    title: "اختراق بيعي",
    summary: "إغلاق هابط دون أدنى قاع في آخر 20 جلسة.",
    invalidation: "يُلغى النموذج بإغلاق فوق مستوى الاختراق.",
  },
  انعكاس: {
    title: "انعكاس",
    summary: "ذيل رفض واضح بعد اتجاه قصير: مطرقة بعد هبوط أو نجمة بعد صعود.",
    invalidation: "يُلغى النموذج بكسر ذيل شمعة الانعكاس عكس الاتجاه.",
  },
  هبوط: {
    title: "هبوط",
    summary: "إغلاق هابط دون الافتتاح ودون إغلاق الجلسة السابقة.",
    invalidation: "يُلغى النموذج بإغلاق فوق قمة شمعة الهبوط.",
  },
  ترقب: {
    title: "ترقب",
    summary: "لا يوجد نموذج شمعة حاسم على آخر الجلسات.",
    invalidation: "لا يُعتمد شراء أو بيع قبل اكتمال شمعة واضحة.",
  },
};

function bodyTop(bar: CandleBar): number {
  return Math.max(bar.open, bar.close);
}

function bodyBottom(bar: CandleBar): number {
  return Math.min(bar.open, bar.close);
}

function bodySize(bar: CandleBar): number {
  return Math.abs(bar.close - bar.open);
}

function bullish(bar: CandleBar): boolean {
  return bar.close > bar.open;
}

function bearish(bar: CandleBar): boolean {
  return bar.close < bar.open;
}

function asCandle(bar: OhlcBar): CandleBar {
  return bar;
}

export function bullishEngulfing(previous: CandleBar, candle: CandleBar): boolean {
  if (!bearish(previous) || !bullish(candle)) return false;
  return candle.open <= previous.close && candle.close >= previous.open && bodySize(candle) > bodySize(previous);
}

export function bearishEngulfing(previous: CandleBar, candle: CandleBar): boolean {
  if (!bullish(previous) || !bearish(candle)) return false;
  return candle.open >= previous.close && candle.close <= previous.open && bodySize(candle) > bodySize(previous);
}

function priorExtreme(bars: CandleBar[], pick: "high" | "low"): number | null {
  const window = bars.slice(-(BREAKOUT_LOOKBACK + 1), -1);
  if (window.length < 5) return null;
  return pick === "high" ? Math.max(...window.map((bar) => bar.high)) : Math.min(...window.map((bar) => bar.low));
}

export function bullishBreakout(bars: CandleBar[]): boolean {
  const candle = bars.at(-1);
  const level = priorExtreme(bars, "high");
  if (!candle || level == null) return false;
  return bullish(candle) && candle.close > level;
}

export function bearishBreakout(bars: CandleBar[]): boolean {
  const candle = bars.at(-1);
  const level = priorExtreme(bars, "low");
  if (!candle || level == null) return false;
  return bearish(candle) && candle.close < level;
}

function decliningInto(bars: CandleBar[]): boolean {
  if (bars.length < 3) return false;
  return bars[bars.length - 2].close < bars[bars.length - 3].close;
}

function risingInto(bars: CandleBar[]): boolean {
  if (bars.length < 3) return false;
  return bars[bars.length - 2].close > bars[bars.length - 3].close;
}

function closeSlope(closes: number[]): number {
  const n = closes.length;
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (let i = 0; i < n; i += 1) {
    sumX += i;
    sumY += closes[i];
    sumXY += i * closes[i];
    sumXX += i * i;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return 0;
  return (n * sumXY - sumX * sumY) / denom;
}

function averageRangePct(window: CandleBar[]): number {
  if (!window.length) return 0;
  const total = window.reduce((sum, bar) => sum + (bar.close > 0 ? (bar.high - bar.low) / bar.close : 0), 0);
  return total / window.length;
}

export function priorBars(bars: CandleBar[], lookback: CandleLookbackId = DEFAULT_CANDLE_LOOKBACK): CandleBar[] {
  const option = candleLookbackOption(lookback);
  return bars.slice(-(option.sessions + 1), -1);
}

export function measurePriorTrend(
  bars: CandleBar[],
  lookback: CandleLookbackId = DEFAULT_CANDLE_LOOKBACK,
): PriorContext {
  const option = candleLookbackOption(lookback);
  const window = priorBars(bars, lookback);
  const noteFor = (trend: PriorTrend) => `السياق السابق: ${trend} خلال ${option.noteSpan}`;
  if (window.length < option.minSessions) {
    return { lookback, sessions: window.length, trend: "عرضي", changePct: null, note: noteFor("عرضي") };
  }
  const closes = window.map((bar) => bar.close);
  const first = closes[0];
  const last = closes[closes.length - 1];
  if (!(first > 0) || !(last > 0)) {
    return { lookback, sessions: window.length, trend: "عرضي", changePct: null, note: noteFor("عرضي") };
  }
  const changePct = ((last - first) / first) * 100;
  const slopeMove = (closeSlope(closes) * (closes.length - 1)) / first;
  const netMove = (last - first) / first;
  const threshold = Math.max(option.minMove, 0.45 * averageRangePct(window));
  let trend: PriorTrend = "عرضي";
  if (netMove <= -threshold && slopeMove < 0) trend = "هابط";
  else if (netMove >= threshold && slopeMove > 0) trend = "صاعد";
  return { lookback, sessions: window.length, trend, changePct, note: noteFor(trend) };
}

export function reversalKind(bars: CandleBar[]): "hammer" | "star" | null {
  const candle = bars.at(-1);
  if (!candle) return null;
  const body = Math.max(bodySize(candle), candle.close * 0.001);
  const upper = candle.high - bodyTop(candle);
  const lower = bodyBottom(candle) - candle.low;
  const hammer = lower >= body * 2 && upper <= body && candle.close >= (candle.high + candle.low) / 2 && decliningInto(bars);
  const star = upper >= body * 2 && lower <= body && candle.close <= (candle.high + candle.low) / 2 && risingInto(bars);
  if (hammer) return "hammer";
  if (star) return "star";
  return null;
}

export function reversalCandle(bars: CandleBar[]): boolean {
  return reversalKind(bars) != null;
}

export function declineCandle(bars: CandleBar[]): boolean {
  const candle = bars.at(-1);
  const previous = bars.at(-2);
  if (!candle || !previous) return false;
  return bearish(candle) && candle.close < previous.close;
}

export function classifyCandle(bars: CandleBar[], lookback: CandleLookbackId = DEFAULT_CANDLE_LOOKBACK): CandleStatus {
  if (bars.length < 2) return "ترقب";
  const candle = bars[bars.length - 1];
  const previous = bars[bars.length - 2];
  const prior = measurePriorTrend(bars, lookback);
  if (bearishEngulfing(previous, candle)) return prior.trend === "صاعد" ? "ابتلاع بيعي" : "ترقب";
  if (bullishEngulfing(previous, candle)) return prior.trend === "هابط" ? "ابتلاع شرائي" : "ترقب";
  if (bullishBreakout(bars)) return "اختراق شرائي";
  if (bearishBreakout(bars)) return "اختراق بيعي";
  const reversal = reversalKind(bars);
  if (reversal === "hammer") return prior.trend === "هابط" ? "انعكاس" : "ترقب";
  if (reversal === "star") return prior.trend === "صاعد" ? "انعكاس" : "ترقب";
  if (declineCandle(bars)) return prior.trend === "صاعد" ? "هبوط" : "ترقب";
  return "ترقب";
}

/** True when a named candle printed, but the lookback is still a tight sideways range. */
export function rangeGatedPattern(
  bars: CandleBar[],
  lookback: CandleLookbackId = DEFAULT_CANDLE_LOOKBACK,
): boolean {
  if (bars.length < 2) return false;
  if (measurePriorTrend(bars, lookback).trend !== "عرضي") return false;
  const candle = bars[bars.length - 1];
  const previous = bars[bars.length - 2];
  return (
    bullishEngulfing(previous, candle) ||
    bearishEngulfing(previous, candle) ||
    reversalKind(bars) != null
  );
}

export function candlePatternSummary(
  status: CandleStatus,
  bars: CandleBar[],
  lookback: CandleLookbackId = DEFAULT_CANDLE_LOOKBACK,
): string {
  if (status === "ترقب" && rangeGatedPattern(bars, lookback)) return CANDLE_RANGE_WATCH_SUMMARY;
  return CANDLE_PATTERN_COPY[status].summary;
}

export function candlePatternInvalidation(
  status: CandleStatus,
  bars: CandleBar[],
  lookback: CandleLookbackId = DEFAULT_CANDLE_LOOKBACK,
): string {
  if (status === "ترقب" && rangeGatedPattern(bars, lookback)) return CANDLE_RANGE_WATCH_INVALIDATION;
  return CANDLE_PATTERN_COPY[status].invalidation;
}

function sessionDateKey(value: string | null | undefined): string {
  return String(value ?? "").slice(0, 10);
}

function candleSessionDate(value: string | null | undefined, postClose: boolean): string {
  const stamped = sessionDateKey(value);
  if (!postClose) return stamped;
  return latestCompletedSession();
}

function quoteHasSessionRange(quote: CanonicalQuote | null): boolean {
  return Boolean(
    quote &&
      quote.price > 0 &&
      quote.open != null &&
      quote.open > 0 &&
      quote.high != null &&
      quote.high > 0 &&
      quote.low != null &&
      quote.low > 0,
  );
}

function closesAligned(left: number, right: number): boolean {
  return Math.abs(left - right) <= Math.max(tickSize(left), tickSize(right));
}

/** Daily close the candle reading and the displayed target must share. */
export function latestSessionClose(
  bars: Array<{ date: string; close: number }>,
  quotePrice: number | null,
  prevClose: number | null,
  sessionDate?: string | null,
  postClose = isPostCloseSession(),
): number | null {
  const last = bars.at(-1);
  const lastClose = last != null && last.close > 0 ? last.close : null;
  if (postClose) {
    const session = sessionDateKey(sessionDate);
    if (last && session && last.date === session && lastClose != null) return lastClose;
    return quotePrice ?? lastClose ?? prevClose;
  }
  return quotePrice ?? lastClose ?? prevClose;
}

function beyondClose(target: number, price: number, side: "up" | "down"): number | null {
  if (side === "up") {
    if (target > price) return target;
    const nudged = moneyRound(price + tickSize(price), "up");
    return nudged > price ? nudged : null;
  }
  if (target < price && target > 0) return target;
  const nudged = moneyRound(price - tickSize(price), "down");
  return nudged > 0 && nudged < price ? nudged : null;
}

function averageVolume(bars: CandleBar[]): number | null {
  const volumes = bars
    .slice(-(VOLUME_LOOKBACK + 1), -1)
    .map((bar) => bar.volume)
    .filter((value): value is number => value != null && value > 0);
  if (volumes.length < 5) return null;
  return volumes.reduce((sum, value) => sum + value, 0) / volumes.length;
}

export function volumeConfluenceTag(input: {
  bars: CandleBar[];
  status: CandleStatus;
  changePct: number | null;
  liveVolume: number | null;
}): string {
  const candle = input.bars.at(-1);
  const volume = input.liveVolume ?? candle?.volume ?? null;
  const average = averageVolume(input.bars);
  const rvol = volume != null && average != null && average > 0 ? volume / average : null;
  const volumePart = rvol == null ? "حجم غير متوفر" : rvol >= RVOL_CONFIRM ? "حجم مؤكد" : "حجم ضعيف";
  const bullishSetup = input.status === "ابتلاع شرائي" || input.status === "اختراق شرائي";
  const bearishSetup = input.status === "ابتلاع بيعي" || input.status === "اختراق بيعي" || input.status === "هبوط";
  const priceUp = (input.changePct != null && input.changePct > 0) || (candle != null && bullish(candle));
  const priceDown = (input.changePct != null && input.changePct < 0) || (candle != null && bearish(candle));
  const aligned = (bullishSetup && priceUp) || (bearishSetup && priceDown) || (!bullishSetup && !bearishSetup && rvol != null && rvol >= RVOL_CONFIRM);
  return `${volumePart} · ${aligned ? "توافق" : "بدون توافق"}`;
}

function bandCap(price: number, prevClose: number | null, side: "up" | "down"): number | null {
  if (prevClose == null || !(prevClose > 0)) return null;
  return moneyRound(prevClose * (side === "up" ? 1.1 : 0.9), side === "up" ? "down" : "up");
}

function levelsFor(
  status: CandleStatus,
  bars: CandleBar[],
  price: number,
  prevClose: number | null,
  priorTrend: PriorTrend,
): { target: number | null; stop: number | null; rr: number | null; bias: "buy" | "sell" | "watch" } {
  const candle = bars.at(-1);
  const previous = bars.at(-2);
  if (!candle || !(price > 0)) return { target: null, stop: null, rr: null, bias: "watch" };

  if (status === "ابتلاع شرائي" || status === "اختراق شرائي" || (status === "انعكاس" && priorTrend === "هابط")) {
    const rawStop = status === "اختراق شرائي" ? Math.min(candle.low, previous?.low ?? candle.low) : candle.low;
    const stop = moneyRound(rawStop, "down");
    if (!(stop < price)) return { target: null, stop: null, rr: null, bias: "watch" };
    let target = moneyRound(price + REWARD_R * (price - stop), "down");
    const cap = bandCap(price, prevClose, "up");
    if (cap != null) target = Math.min(target, cap);
    const lifted = beyondClose(target, price, "up");
    if (lifted == null || (cap != null && lifted > cap)) return { target: null, stop: null, rr: null, bias: "watch" };
    target = lifted;
    const rr = (target - price) / (price - stop);
    return { target, stop, rr, bias: status === "انعكاس" ? "watch" : "buy" };
  }

  if (status === "ابتلاع بيعي" || status === "اختراق بيعي" || status === "هبوط" || (status === "انعكاس" && priorTrend === "صاعد")) {
    const rawStop = status === "اختراق بيعي" ? Math.max(candle.high, previous?.high ?? candle.high) : candle.high;
    const stop = moneyRound(rawStop, "up");
    if (!(stop > price)) return { target: null, stop: null, rr: null, bias: "watch" };
    let target = moneyRound(price - REWARD_R * (stop - price), "up");
    const cap = bandCap(price, prevClose, "down");
    if (cap != null) target = Math.max(target, cap);
    const lifted = beyondClose(target, price, "down");
    if (lifted == null || (cap != null && lifted < cap)) return { target: null, stop: null, rr: null, bias: "watch" };
    target = lifted;
    const rr = (price - target) / (stop - price);
    const bias = status === "انعكاس" ? "watch" : "sell";
    return { target, stop, rr, bias };
  }

  return { target: null, stop: null, rr: null, bias: "watch" };
}

export function overlayLiveBar(
  bars: OhlcBar[],
  quote: CanonicalQuote,
  sessionDate: string,
  liveVolume: number | null,
): CandleBar[] {
  const history = bars.map(asCandle);
  const open = quote.open != null && quote.open > 0 ? quote.open : quote.price;
  const high = quote.high != null && quote.high > 0 ? Math.max(quote.high, quote.price, open) : Math.max(quote.price, open);
  const low = quote.low != null && quote.low > 0 ? Math.min(quote.low, quote.price, open) : Math.min(quote.price, open);
  const live: CandleBar = {
    date: sessionDate || quote.sessionDate,
    open,
    high,
    low,
    close: quote.price,
    volume: liveVolume,
  };
  const last = history.at(-1);
  if (last && last.date === live.date) {
    history[history.length - 1] = {
      ...last,
      open: live.open || last.open,
      high: Math.max(last.high, live.high),
      low: Math.min(last.low, live.low),
      close: live.close,
      volume: live.volume ?? last.volume,
    };
    return history;
  }
  if (!live.date) return history;
  return [...history, live];
}

function eligibleSymbol(symbol: string, name: string, filter: ShariahFilter): boolean {
  if (isBlockedSymbol(symbol, null, name) || isDebtInstrument(symbol, name)) return false;
  return passesShariahFilter(symbol, filter);
}

export function buildCandleRadarRow(input: {
  symbol: string;
  name?: string | null;
  quote: CanonicalQuote | null;
  bars: OhlcBar[];
  liveVolume?: number | null;
  sessionDate?: string | null;
  filter: ShariahFilter;
  lookback?: CandleLookbackId;
}): CandleRadarRow | null {
  const symbol = input.symbol.trim().toUpperCase();
  const name = displayCompanyTitle(symbol, input.name || "") || input.name || symbol;
  if (!/^[1-8]\d{3}$/.test(symbol) || !eligibleSymbol(symbol, name, input.filter)) return null;

  const fields = canonicalCloseFields(input.quote);
  const unsynced = fields.unsynced;
  const outOfBand = fields.outOfBand;
  const postClose = isPostCloseSession();
  const sessionDate = candleSessionDate(input.sessionDate || input.quote?.sessionDate, postClose);
  const history = input.bars.map(asCandle).filter((bar) => !sessionDate || bar.date <= sessionDate);
  const lastHistory = history.at(-1);
  const quoteReady = quoteHasSessionRange(input.quote);
  const seriesHasCompleted = Boolean(postClose && lastHistory && sessionDate && lastHistory.date === sessionDate);
  const quoteAgrees = Boolean(input.quote && lastHistory && closesAligned(lastHistory.close, input.quote.price));
  const bars =
    input.quote && !unsynced && quoteReady && (!seriesHasCompleted || quoteAgrees)
      ? overlayLiveBar(history, input.quote, sessionDate || input.quote.sessionDate, input.liveVolume ?? null)
      : history;
  const lookback = input.lookback ?? DEFAULT_CANDLE_LOOKBACK;
  const prior = measurePriorTrend(bars, lookback);
  const status = bars.length >= MIN_BARS ? classifyCandle(bars, lookback) : "ترقب";
  const patternSummary = candlePatternSummary(status, bars, lookback);
  const invalidation = candlePatternInvalidation(status, bars, lookback);
  const sessionClose = latestSessionClose(bars, fields.price, fields.prevClose, sessionDate, postClose);
  const closePrice = postClose ? sessionClose : fields.prevClose ?? bars.at(-2)?.close ?? sessionClose;
  const price = postClose ? sessionClose : fields.price;
  const prevClose = postClose ? bars.at(-2)?.close ?? fields.prevClose : fields.prevClose;
  const tag = volumeConfluenceTag({
    bars,
    status,
    changePct: fields.changePct,
    liveVolume: input.liveVolume ?? null,
  });

  if (unsynced || price == null) {
    return {
      symbol,
      name,
      closePrice: closePrice,
      status,
      guidance: "مراقبة",
      price: null,
      target: null,
      stop: null,
      rr: null,
      volumeTag: tag,
      unsynced: true,
      outOfBand: false,
      actionable: false,
      gate: CANDLE_UNSYNCED,
      invalidation,
      priorTrend: prior.trend,
      lookback,
      contextNote: prior.note,
      patternSummary,
      bars: bars.slice(-24),
    };
  }

  const plan = levelsFor(status, bars, price, prevClose, prior.trend);
  const blocked = outOfBand;
  const guidance: CandleGuidance = blocked
    ? "مراقبة"
    : plan.bias === "buy"
      ? "شراء"
      : plan.bias === "sell"
        ? "بيع"
        : "مراقبة";
  const showLevels = guidance === "شراء" || guidance === "بيع";

  return {
    symbol,
    name,
    closePrice,
    status,
    guidance,
    price,
    target: showLevels ? plan.target : null,
    stop: showLevels ? plan.stop : null,
    rr: showLevels ? plan.rr : null,
    volumeTag: tag,
    unsynced: false,
    outOfBand,
    actionable: showLevels,
    gate: blocked ? CANDLE_BAND : null,
    invalidation,
    priorTrend: prior.trend,
    lookback,
    contextNote: prior.note,
    patternSummary,
    bars: bars.slice(-24),
  };
}

export function candleRadarCandidates(session: QuoteSessionStore, filter: ShariahFilter): CanonicalQuote[] {
  const rows: CanonicalQuote[] = [];
  for (const quote of session.quoteMap.values()) {
    const name = displayCompanyTitle(quote.symbol) || quote.symbol;
    if (!eligibleSymbol(quote.symbol, name, filter)) continue;
    rows.push(quote);
  }
  return rows.sort((left, right) => left.symbol.localeCompare(right.symbol, "en"));
}

export async function loadCandleSeries(symbols: string[]): Promise<Map<string, OhlcBar[]>> {
  const series = new Map<string, OhlcBar[]>();
  await Promise.all(
    symbols.map(async (symbol) => {
      try {
        const daily = await fetchCompletedDailySeries(symbol);
        series.set(symbol, daily.bars);
      } catch {
        series.set(symbol, []);
      }
    }),
  );
  return series;
}

export function buildCandleRadarRows(
  session: QuoteSessionStore,
  tapeQuotes: LiveStockQuote[],
  series: Map<string, OhlcBar[]>,
  filter: ShariahFilter,
  lookback: CandleLookbackId = DEFAULT_CANDLE_LOOKBACK,
): CandleRadarRow[] {
  const rows: CandleRadarRow[] = [];
  for (const quote of candleRadarCandidates(session, filter)) {
    const tape = liveStockQuote(tapeQuotes, quote.symbol);
    const rangedQuote =
      quote.open != null && quote.high != null && quote.low != null
        ? quote
        : {
            ...quote,
            open: quote.open ?? tape?.open ?? null,
            high: quote.high ?? tape?.high ?? null,
            low: quote.low ?? tape?.low ?? null,
          };
    const row = buildCandleRadarRow({
      symbol: quote.symbol,
      name: tape?.name,
      quote: rangedQuote,
      bars: series.get(quote.symbol) ?? [],
      liveVolume: tape?.volume ?? null,
      sessionDate: session.sessionDate,
      filter,
      lookback,
    });
    if (row) rows.push(row);
  }
  const rank: Record<CandleGuidance, number> = { شراء: 0, بيع: 1, مراقبة: 2 };
  return rows.sort((left, right) => rank[left.guidance] - rank[right.guidance] || left.symbol.localeCompare(right.symbol, "en"));
}

export function formatRewardRisk(rr: number | null): string {
  if (rr == null || !Number.isFinite(rr) || rr <= 0) return "—";
  return `${rr.toFixed(1)}R`;
}
