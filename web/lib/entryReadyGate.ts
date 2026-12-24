import { discoverFlowSize } from "@/lib/marketDiscover";
import type { LiquidityPrint, StrategyRow } from "@/lib/rizgStrategy";
import { nowRiyadh, tasiSessionPhase } from "@/lib/tasiClock";
import { rsi, RSI_PERIOD } from "@/lib/wadaaniStructure";

/** Tight slip under the published entry. The entry, stop, and targets stay unchanged. */
export const ENTRY_SLIPPAGE = 0.002;
/** Above this run over the entry the published risk/reward no longer holds, so the row is not ready. */
export const ENTRY_CHASE = 0.05;

export const GATE_SOURCE = "تأخر المصدر";
export const GATE_MISSING_ROW = "صف ناقص";
export const GATE_BELOW_ENTRY = "السعر دون الدخول";
export const GATE_CHASED = "السعر ابتعد عن الدخول";
export const GATE_UNDER_STOP = "تحت الوقف";
export const GATE_LIQUIDITY = "السيولة غير مؤكدة";
export const GATE_BELOW_AVERAGE = "السيولة دون متوسط السهم";
export const GATE_BELOW_FLOOR = "دون الحد الأدنى للسيولة";
export const GATE_ESTIMATE = "تقديري";

/** Existing سيولة متوسطة floor. Micro-caps under this SAR turnover cannot confirm ready. */
export const MIN_TURNOVER_SAR = 1_000_000;
export const RELATIVE_TURNOVER = 1.2;
export const RELATIVE_TURNOVER_STRONG = 1;
export const TURNOVER_SESSIONS = 20;
export const TURNOVER_SESSIONS_MIN = 10;
export const GATE_CONFIRM = "التأكيد غير مكتمل";
export const GATE_RSI = "الزخم هابط";
export const GATE_RSI_WAIT = "RSI غير مؤكد";

export interface ReadyQuote {
  price: number;
  turnover: number | null;
  volume: number | null;
}

export interface DailyTurnoverBar {
  close: number;
  volume: number | null;
  high: number | null;
  low: number | null;
}

export interface ReadyGateBook {
  feedLive: boolean;
  coverageIncomplete: boolean;
  quotes: ReadonlyMap<string, ReadyQuote>;
  rsi: ReadonlyMap<string, number | null>;
  turnoverAvg: ReadonlyMap<string, number | null>;
  sessionFraction: number;
}

export interface ReadyGateResult {
  ok: boolean;
  invalidated: boolean;
  livePrice: number;
  reasons: string[];
  estimate: boolean;
}

export function livePriceAtEntry(livePrice: number, entry: number): boolean {
  if (!(livePrice > 0) || !(entry > 0)) return false;
  return livePrice + 1e-9 >= entry * (1 - ENTRY_SLIPPAGE) && !priceChasedEntry(livePrice, entry);
}

export function priceChasedEntry(livePrice: number, entry: number): boolean {
  return livePrice > 0 && entry > 0 && livePrice > entry * (1 + ENTRY_CHASE) + 1e-9;
}

export function bullishStructure(confirm: string): boolean {
  return /BOS|FVG|AMD|سحب/.test(confirm);
}

/** RSI (14) upward vote already used by the technical readout: 55 up to, not including, 75. */
export function rsiConfirmsUp(value: number | null | undefined): boolean {
  return value != null && Number.isFinite(value) && value >= 55 && value < 75;
}

export function rsiFromCloses(closes: number[], livePrice?: number | null): number | null {
  const prices = closes.filter((price) => Number.isFinite(price) && price > 0);
  if (livePrice != null && livePrice > 0) {
    const last = prices[prices.length - 1];
    if (last == null || Math.abs(last - livePrice) > 0.0001) prices.push(livePrice);
    else prices[prices.length - 1] = livePrice;
  }
  return rsi(prices, RSI_PERIOD);
}

export function liquidityBaseline(
  quote: ReadyQuote | undefined,
  print: LiquidityPrint | undefined,
): number | null {
  const turnover = firstPositive(quote?.turnover, print?.value, print?.inflow);
  if (turnover != null) return turnover;
  return null;
}

export function liquidityMeetsBaseline(amount: number | null): boolean {
  if (amount == null || !(amount > 0)) return false;
  const band = discoverFlowSize(amount);
  return band === "سيولة كبيرة" || band === "سيولة متوسطة";
}

export function barTurnoverSar(bar: DailyTurnoverBar): number | null {
  if (!(bar.close > 0) || bar.volume == null || !(bar.volume > 0)) return null;
  const typical =
    bar.high != null && bar.low != null && bar.high > 0 && bar.low > 0 ? (bar.high + bar.low + bar.close) / 3 : bar.close;
  const turnover = typical * bar.volume;
  return Number.isFinite(turnover) && turnover > 0 ? turnover : null;
}

/** Trailing 10–20 session average of the stock's own SAR turnover. */
export function trailingTurnoverAverage(bars: DailyTurnoverBar[], sessions = TURNOVER_SESSIONS): number | null {
  const turnovers = bars.map(barTurnoverSar).filter((value): value is number => value != null);
  const window = turnovers.slice(-Math.max(TURNOVER_SESSIONS_MIN, sessions));
  if (window.length < TURNOVER_SESSIONS_MIN) return null;
  const sum = window.reduce((total, value) => total + value, 0);
  const average = sum / window.length;
  return Number.isFinite(average) && average > 0 ? average : null;
}

/** Share of the 10:00–15:00 session already elapsed. Full day outside continuous trading. */
export function sessionTurnoverFraction(now: Date = new Date()): number {
  const phase = tasiSessionPhase(now);
  if (phase !== "open") return 1;
  const riyadh = nowRiyadh(now);
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes() + riyadh.getUTCSeconds() / 60;
  const open = 10 * 60;
  const close = 15 * 60;
  if (minutes <= open) return 0.1;
  if (minutes >= close) return 1;
  return Math.min(1, Math.max(0.1, (minutes - open) / (close - open)));
}

export function bullishConfirmationStrong(confirm: string, momentum: number | null | undefined): boolean {
  return bullishStructure(confirm) && rsiConfirmsUp(momentum);
}

export function evaluateLiquidityGate(input: {
  current: number | null;
  average: number | null;
  sessionFraction: number;
  strong: boolean;
}): { ok: boolean; estimate: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const current = input.current;
  if (current == null || !(current >= MIN_TURNOVER_SAR)) reasons.push(GATE_BELOW_FLOOR);

  const average = input.average;
  if (average != null && average > 0) {
    const fraction = input.sessionFraction > 0 ? input.sessionFraction : 1;
    const expected = average * fraction;
    const need = input.strong ? RELATIVE_TURNOVER_STRONG : RELATIVE_TURNOVER;
    if (current == null || !(expected > 0) || current + 1e-6 < expected * need) reasons.push(GATE_BELOW_AVERAGE);
    return { ok: reasons.length === 0, estimate: false, reasons };
  }

  if (!liquidityMeetsBaseline(current)) reasons.push(GATE_LIQUIDITY);
  return { ok: reasons.length === 0, estimate: true, reasons };
}

export async function fetchDailyBars(symbol: string): Promise<DailyTurnoverBar[]> {
  const ticker = symbol.trim().toUpperCase();
  if (!ticker) return [];
  const { apiFetch } = await import("@/lib/api");
  const response = await apiFetch(`/api/v1/tickchart/closes/${encodeURIComponent(ticker)}`, { timeoutMs: 12_000 });
  const payload = (await response.json().catch(() => null)) as { bars?: unknown } | null;
  if (!response.ok || !payload || !Array.isArray(payload.bars)) return [];
  return payload.bars
    .map((bar) => {
      if (!bar || typeof bar !== "object") return null;
      const close = Number((bar as { close?: unknown }).close);
      if (!Number.isFinite(close) || !(close > 0)) return null;
      return {
        close,
        volume: finiteBar((bar as { volume?: unknown }).volume),
        high: finiteBar((bar as { high?: unknown }).high),
        low: finiteBar((bar as { low?: unknown }).low),
      };
    })
    .filter((bar): bar is DailyTurnoverBar => bar != null);
}

export function evaluateReadyGate(
  row: Pick<StrategyRow, "symbol" | "price" | "entry" | "stop" | "confirm">,
  book: ReadyGateBook | undefined,
  liquidity?: ReadonlyMap<string, LiquidityPrint>,
): ReadyGateResult {
  const quote = book?.quotes.get(row.symbol);
  const livePrice = quote && quote.price > 0 ? quote.price : row.price;
  const reasons: string[] = [];

  if (!book?.feedLive) reasons.push(GATE_SOURCE);
  else if (book.coverageIncomplete || !quote) reasons.push(GATE_MISSING_ROW);

  if (!(livePrice > row.stop)) {
    reasons.push(GATE_UNDER_STOP);
    return { ok: false, invalidated: true, livePrice, reasons, estimate: false };
  }
  if (priceChasedEntry(livePrice, row.entry)) reasons.push(GATE_CHASED);
  else if (!livePriceAtEntry(livePrice, row.entry)) reasons.push(GATE_BELOW_ENTRY);

  const momentum = book?.rsi.get(row.symbol) ?? null;
  const liquidityGate = evaluateLiquidityGate({
    current: liquidityBaseline(quote, liquidity?.get(row.symbol)),
    average: book?.turnoverAvg.get(row.symbol) ?? null,
    sessionFraction: book?.sessionFraction ?? 1,
    strong: bullishConfirmationStrong(row.confirm, momentum),
  });
  reasons.push(...liquidityGate.reasons);

  if (!bullishStructure(row.confirm)) reasons.push(GATE_CONFIRM);
  if (momentum == null) reasons.push(GATE_RSI_WAIT);
  else if (!rsiConfirmsUp(momentum)) reasons.push(GATE_RSI);

  return {
    ok: reasons.length === 0,
    invalidated: false,
    livePrice,
    reasons,
    estimate: liquidityGate.estimate,
  };
}

export function readyGateReason(reasons: string[]): string {
  return reasons.filter(Boolean).join(" · ");
}

function firstPositive(...values: Array<number | null | undefined>): number | null {
  for (const value of values) {
    if (value != null && Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

function finiteBar(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
