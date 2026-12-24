/** Display structure from the daily TASI ZigZag chart. It does not replace trade formulas. */

export const INDEX_RESISTANCE = 10342.06;
export const INDEX_SUPPORT = 9367.91;
export const INDEX_EXTENSION = 9090;
export const RSI_PERIOD = 14;
export const DAILY_ZIGZAG_REVERSAL = 0.03;
export const SESSION_ZIGZAG_REVERSAL = 0.012;
export const DECISIVE_BREAK = 0.0015;
export const RETEST_BAND = 0.004;
export const STOP_BAND = 0.008;
export const FIRST_TARGET_BAND = 0.01;

export type ChartFrame = "daily" | "session";
export type IndexScenarioKind = "breakout" | "rejection" | "hold" | "retest" | "breakdown" | "extension";

export interface IndexScenario {
  kind: IndexScenarioKind;
  label: string;
  note: string;
}

export interface FibLevel {
  ratio: number;
  price: number;
  role: "retracement" | "extension";
}

export interface SwingAnchors {
  high: number;
  low: number;
  /** True when the leg ran low → high. Undefined keeps the falling-leg layout (the index chart). */
  up?: boolean;
}

const RETRACE = [0.236, 0.382, 0.5, 0.618, 0.786];
const EXTEND = [1.272, 1.618];

export function indexSwingScenario(live: number | null | undefined): IndexScenario | null {
  if (live == null || !Number.isFinite(live) || live <= 0) return null;
  if (live > INDEX_RESISTANCE * (1 + DECISIVE_BREAK)) {
    return {
      kind: "breakout",
      label: "اختراق 10342.06",
      note: "إغلاق حاسم فوق مقاومة الشارت. اترك الربح ما دام الثبات فوقها.",
    };
  }
  if (live >= INDEX_RESISTANCE * (1 - RETEST_BAND)) {
    return {
      kind: "rejection",
      label: "مراقبة رفض 10342.06",
      note: "القمة المتعرجة لم تُكسر بثبات. راقب الرفض قبل مطاردة الصعود.",
    };
  }
  if (live < INDEX_SUPPORT * (1 - DECISIVE_BREAK)) {
    if (live <= INDEX_EXTENSION) {
      return {
        kind: "extension",
        label: "امتداد 9090",
        note: "الكسر تحت 9367.91 مؤكد والسعر عند امتداد الهبوط.",
      };
    }
    return {
      kind: "breakdown",
      label: "كسر 9367.91",
      note: "كسر دعم الارتداد. هدف الامتداد 9090 ما لم يعد السعر فوق 9367.91.",
    };
  }
  if (live <= INDEX_SUPPORT || indexRetestPressure(live)) {
    return {
      kind: "retest",
      label: "ضغط 9367.91",
      note: "اقتراب من دعم الارتداد قبل امتداد 9090. وقف مبكر إذا أُغلق الكسر.",
    };
  }
  return {
    kind: "hold",
    label: "فوق 9367.91",
    note: "السعر بين دعم الارتداد ومقاومة 10342.06. اترك الربح ما دام الدعم صامداً.",
  };
}

export function indexRetestPressure(live: number, support = INDEX_SUPPORT, band = RETEST_BAND): boolean {
  if (!(live > support)) return false;
  return (live - support) / live <= band;
}

export function zigzagAnchors(closes: number[], reversal: number): SwingAnchors | null {
  const prices = closes.filter((price) => Number.isFinite(price) && price > 0);
  if (prices.length < 2 || !(reversal > 0)) return null;
  let direction = 0;
  let extreme = prices[0];
  const points: { price: number; kind: "high" | "low" }[] = [];
  for (let index = 1; index < prices.length; index += 1) {
    const price = prices[index];
    if (direction === 0) {
      if (price >= extreme * (1 + reversal)) {
        points.push({ price: extreme, kind: "low" });
        direction = 1;
        extreme = price;
      } else if (price <= extreme * (1 - reversal)) {
        points.push({ price: extreme, kind: "high" });
        direction = -1;
        extreme = price;
      } else if (price > extreme) {
        extreme = price;
      } else if (price < extreme) {
        extreme = price;
      }
      continue;
    }
    if (direction === 1) {
      if (price >= extreme) extreme = price;
      else if (price <= extreme * (1 - reversal)) {
        points.push({ price: extreme, kind: "high" });
        direction = -1;
        extreme = price;
      }
    } else if (price <= extreme) {
      extreme = price;
    } else if (price >= extreme * (1 + reversal)) {
      points.push({ price: extreme, kind: "low" });
      direction = 1;
      extreme = price;
    }
  }
  if (direction === 1) points.push({ price: extreme, kind: "high" });
  if (direction === -1) points.push({ price: extreme, kind: "low" });
  const highAt = points.map((point) => point.kind).lastIndexOf("high");
  const lowAt = points.map((point) => point.kind).lastIndexOf("low");
  const high = highAt >= 0 ? points[highAt].price : undefined;
  const low = lowAt >= 0 ? points[lowAt].price : undefined;
  if (high != null && low != null && high > low) return { high, low, up: lowAt < highAt };
  const spanHigh = Math.max(...prices);
  const spanLow = Math.min(...prices);
  if (!(spanHigh > spanLow)) return null;
  return { high: spanHigh, low: spanLow, up: prices.lastIndexOf(spanLow) < prices.lastIndexOf(spanHigh) };
}

export function chartSwing(frame: ChartFrame, closes: number[], session?: { high?: number | null; low?: number | null }): SwingAnchors | null {
  if (frame === "session") {
    const high = session?.high;
    const low = session?.low;
    if (high != null && low != null && high > low) return { high, low };
  }
  return zigzagAnchors(closes, frame === "daily" ? DAILY_ZIGZAG_REVERSAL : SESSION_ZIGZAG_REVERSAL);
}

/** The attached daily chart swing. Fibonacci is measured on this leg; 9090 stays the published extension. */
export function indexChartSwing(): SwingAnchors {
  return { high: INDEX_RESISTANCE, low: INDEX_SUPPORT };
}

export function fibonacciLevels(swing: SwingAnchors): FibLevel[] {
  const span = swing.high - swing.low;
  if (!(span > 0)) return [];
  const levels: FibLevel[] = RETRACE.map((ratio) => ({
    ratio,
    price: roundLevel(swing.up ? swing.high - span * ratio : swing.low + span * ratio),
    role: "retracement",
  }));
  for (const ratio of EXTEND) {
    levels.push({
      ratio,
      price: roundLevel(swing.up ? swing.low + span * ratio : swing.high - span * ratio),
      role: "extension",
    });
  }
  return levels;
}

export function rsi(closes: number[], period = RSI_PERIOD): number | null {
  const prices = closes.filter((price) => Number.isFinite(price) && price > 0);
  if (prices.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let index = 1; index <= period; index += 1) {
    const diff = prices[index] - prices[index - 1];
    if (diff >= 0) gain += diff;
    else loss -= diff;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let index = period + 1; index < prices.length; index += 1) {
    const diff = prices[index] - prices[index - 1];
    const up = diff > 0 ? diff : 0;
    const down = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + up) / period;
    avgLoss = (avgLoss * (period - 1) + down) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const value = 100 - 100 / (1 + avgGain / avgLoss);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 10) / 10;
}

export function rsiNote(value: number | null): string {
  if (value == null) return "RSI 14 بانتظار إغلاقات الإطار";
  if (value >= 70) return `RSI 14 ${value.toFixed(1)} تشبع شراء`;
  if (value <= 30) return `RSI 14 ${value.toFixed(1)} تشبع بيع`;
  if (value >= 55) return `RSI 14 ${value.toFixed(1)} زخم صاعد`;
  if (value <= 45) return `RSI 14 ${value.toFixed(1)} زخم هابط`;
  return `RSI 14 ${value.toFixed(1)} حياد`;
}

export function nearInvalidation(price: number | null | undefined, level: number | null | undefined, band = STOP_BAND): boolean {
  if (price == null || level == null || !(price > 0) || !(level > 0)) return false;
  if (price <= level) return true;
  return (price - level) / price <= band;
}

export function nearFirstTarget(price: number | null | undefined, target: number | null | undefined, band = FIRST_TARGET_BAND): boolean {
  if (price == null || target == null || !(target > price) || !(price > 0)) return false;
  return (target - price) / target <= band;
}

export function firstTargetAbove(price: number, levels: FibLevel[]): number | null {
  const above = levels
    .map((level) => level.price)
    .filter((level) => level > price)
    .sort((left, right) => left - right);
  return above[0] ?? null;
}

export function roundLevel(value: number): number {
  return Math.round(value * 100) / 100;
}

export async function fetchDailyCloses(symbol: string): Promise<number[]> {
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
      return Number.isFinite(close) && close > 0 ? close : null;
    })
    .filter((close): close is number => close != null);
}
