/** Same Bollinger / RSI / EMA200 rules as `app.services.reversal_radar`. Missing bars stay silent. */

export const EMA_PERIOD = 200;
const BB_PERIOD = 20;
const BB_MULT = 2;
const RSI_PERIOD = 14;
const RSI_OS = 30;
const RSI_OB = 70;
const STOP_CUSHION = 0.0015;
const VOLUME_FLOOR = 10_000;
const VOLUME_CONFIRM = 1.5;
const VOLUME_SPIKE = 4;
const THIN_RANGE = 0.002;
const TOUCH_LOOKBACK = 5;

export type EngineBar = {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ranged: boolean;
  timestamp?: Date;
  date?: string;
};

export type EngineFlow = {
  net_flow?: number | null;
  institutional_inflow?: number | null;
  institutional_outflow?: number | null;
  buy_volume?: number | null;
  sell_volume?: number | null;
};

export type FrameDiag = {
  evaluated: number;
  missingBars: number;
  failedSma200: number;
  failedBandOrRsi: number;
  failedFlow: number;
  missingSeries: number;
  shown: number;
};

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function num(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function emptyDiag(): FrameDiag {
  return { evaluated: 0, missingBars: 0, failedSma200: 0, failedBandOrRsi: 0, failedFlow: 0, missingSeries: 0, shown: 0 };
}

export function barsFromHistory(history: unknown): EngineBar[] {
  if (!Array.isArray(history)) return [];
  const rows: EngineBar[] = [];
  for (const item of history) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const close = positive(row.close ?? row.last_price);
    if (close == null) continue;
    const high = positive(row.high);
    const low = positive(row.low);
    const open = positive(row.open);
    const volume = num(row.volume);
    const stamp = row.timestamp instanceof Date ? row.timestamp : undefined;
    rows.push({
      open: open ?? close,
      high: high ?? close,
      low: low ?? close,
      close,
      volume: volume == null || volume < 0 ? 0 : volume,
      ranged: high != null && low != null,
      timestamp: stamp,
    });
  }
  return rows;
}

function sma(values: number[], period: number): number | null {
  if (period < 1 || values.length < period) return null;
  const window = values.slice(-period);
  return window.reduce((sum, value) => sum + value, 0) / period;
}

function stdev(values: number[], period: number): number | null {
  const mean = sma(values, period);
  if (mean == null) return null;
  const window = values.slice(-period);
  return Math.sqrt(window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period);
}

function ema(values: number[], period: number): number | null {
  if (period < 1 || values.length < period) return null;
  const weight = 2 / (period + 1);
  let current = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  for (const price of values.slice(period)) current = price * weight + current * (1 - weight);
  return current;
}

function rsiValue(avgGain: number, avgLoss: number): number {
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

function rsiTail(closes: number[], period = RSI_PERIOD): number[] {
  if (period < 2 || closes.length < period + 1) return [];
  let gain = 0;
  let loss = 0;
  for (let index = 1; index <= period; index += 1) {
    const delta = closes[index] - closes[index - 1];
    if (delta >= 0) gain += delta;
    else loss -= delta;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  const series = [rsiValue(avgGain, avgLoss)];
  for (let index = period + 1; index < closes.length; index += 1) {
    const delta = closes[index] - closes[index - 1];
    avgGain = (avgGain * (period - 1) + (delta > 0 ? delta : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (delta < 0 ? -delta : 0)) / period;
    series.push(rsiValue(avgGain, avgLoss));
  }
  return series;
}

function buySide(flow: EngineFlow): boolean {
  const net = num(flow.net_flow);
  if (net != null && net > 0) return true;
  const inflow = num(flow.institutional_inflow);
  const outflow = num(flow.institutional_outflow);
  if (inflow != null && outflow != null && inflow > outflow) return true;
  const buy = num(flow.buy_volume);
  const sell = num(flow.sell_volume);
  return buy != null && sell != null && buy > sell;
}

function sellSide(flow: EngineFlow): boolean {
  const net = num(flow.net_flow);
  if (net != null && net < 0) return true;
  const inflow = num(flow.institutional_inflow);
  const outflow = num(flow.institutional_outflow);
  if (inflow != null && outflow != null && outflow > inflow) return true;
  const buy = num(flow.buy_volume);
  const sell = num(flow.sell_volume);
  return buy != null && sell != null && sell > buy;
}

function confirmedLiquidity(volumes: number[], candle: EngineBar, flow: EngineFlow): "confirmed" | "thin" | "anomalous" | "absent" {
  if (volumes.length < 10) return "absent";
  const prior = volumes.slice(-21, -1).filter((value) => value > 0);
  if (prior.length < 8) return "absent";
  const ordered = [...prior].sort((a, b) => a - b);
  const median = ordered[Math.floor(ordered.length / 2)];
  if (median <= 0 || candle.volume < VOLUME_FLOOR) return "thin";
  const span = candle.close > 0 ? (candle.high - candle.low) / candle.close : 0;
  const spiked = candle.volume > median * VOLUME_SPIKE;
  if (spiked && span < THIN_RANGE) return "anomalous";
  const buy = buySide(flow);
  if (spiked && !buy) return "anomalous";
  if (candle.volume < median * VOLUME_CONFIRM || !buy) return "thin";
  return "confirmed";
}

function bandAt(closes: number[], fallback: number | null): number | null {
  const middle = sma(closes, BB_PERIOD);
  const sigma = stdev(closes, BB_PERIOD);
  if (middle == null || sigma == null) return fallback;
  return middle - BB_MULT * sigma;
}

function shootingStar(candle: EngineBar): boolean {
  const body = Math.abs(candle.close - candle.open);
  const upper = candle.high - Math.max(candle.open, candle.close);
  const lower = Math.min(candle.open, candle.close) - candle.low;
  if (body <= 0) return false;
  return candle.close < candle.open && upper >= body * 2 && upper > lower;
}

function bearishEngulfing(previous: EngineBar, candle: EngineBar): boolean {
  if (previous.close <= previous.open) return false;
  if (candle.close >= candle.open) return false;
  return candle.open >= previous.close && candle.close <= previous.open;
}

export function evaluateReversal(
  history: unknown,
  flow: EngineFlow = {},
  timeframe: "daily" | "4h" = "daily",
  livePrice?: number | null,
): Record<string, unknown> | null {
  const bars = barsFromHistory(history);
  if (bars.length < EMA_PERIOD) return null;
  const closes = bars.map((bar) => bar.close);
  const ema200 = ema(closes, EMA_PERIOD);
  const middle = sma(closes, BB_PERIOD);
  const sigma = stdev(closes, BB_PERIOD);
  const rsiValues = rsiTail(closes);
  if (ema200 == null || middle == null || sigma == null || rsiValues.length < 2) return null;
  const lower = middle - BB_MULT * sigma;
  const upper = middle + BB_MULT * sigma;
  const candle = bars[bars.length - 1];
  const previous = bars[bars.length - 2];
  const close = candle.close;
  const rsiNow = rsiValues[rsiValues.length - 1];
  const rsiPrev = rsiValues[rsiValues.length - 2];
  const volumes = bars.map((bar) => bar.volume);
  const liquidity = confirmedLiquidity(volumes, candle, flow);
  let touchIndex: number | null = null;
  const lookback = bars.slice(-TOUCH_LOOKBACK).reverse();
  for (let offset = 0; offset < lookback.length; offset += 1) {
    const bar = lookback[offset];
    if (!bar.ranged) continue;
    const band = bandAt(closes.slice(0, closes.length - offset || undefined), offset === 0 ? null : lower);
    const level = offset === 0 ? lower : band;
    if (level == null) continue;
    if (bar.low <= level) {
      touchIndex = bars.length - 1 - offset;
      break;
    }
  }
  const touch = touchIndex == null ? null : bars[touchIndex];
  const stop = touch == null ? null : Math.round(touch.low * (1 - STOP_CUSHION) * 10_000) / 10_000;
  const price = positive(livePrice) ?? close;
  const stopHit = stop != null && price < stop;
  const aboveEma = close > ema200;
  const lowerTouch = touch != null;
  const rsiTurn = rsiPrev <= RSI_OS && rsiNow > rsiPrev;
  const reclaim = close > candle.open && lower < close && close < upper && rsiPrev <= RSI_OS && rsiNow > RSI_OS && candle.ranged;
  const entryChecks = [
    { id: "ema", label: "السعر فوق متوسط 200", met: aboveEma },
    { id: "lower", label: "ملامسة أو اختراق الحد السفلي لبولنجر", met: lowerTouch },
    { id: "rsi", label: "RSI عند 30 أو دونه ثم انحناء للأعلى", met: rsiTurn },
    { id: "reclaim", label: "شمعة خضراء أغلقت داخل بولنجر مع عودة RSI فوق 30", met: reclaim },
  ];
  const upperTouch = candle.ranged && candle.high >= upper;
  const rsiHot = rsiNow >= RSI_OB;
  const reversal = candle.ranged && close < candle.open && (shootingStar(candle) || bearishEngulfing(previous, candle));
  const rsiBreak = rsiPrev >= RSI_OB && rsiNow < RSI_OB;
  const exitReversal = upperTouch && reversal && rsiBreak && sellSide(flow);
  const exitChecks = [
    { id: "upper", label: "ملامسة أو اختراق الحد العلوي لبولنجر", met: upperTouch },
    { id: "hot", label: "RSI عند 70 أو فوقه", met: rsiHot },
    { id: "reversal", label: "شمعة انعكاس هابطة مع كسر RSI تحت 70", met: exitReversal },
  ];
  const nearMiddle = middle ? Math.abs(close - middle) / middle <= 0.0035 : false;
  const partial = nearMiddle && aboveEma && touch != null && !stopHit && RSI_OS < rsiNow && rsiNow < RSI_OB;
  const entryReady = entryChecks.every((item) => item.met) && liquidity === "confirmed" && !stopHit;
  const exitReady = exitChecks.every((item) => item.met);
  const metEntry = entryChecks.filter((item) => item.met).length;
  const metExit = exitChecks.filter((item) => item.met).length;
  if (!entryReady && !exitReady && !partial && !stopHit && metEntry < 1 && metExit < 1) return null;
  return {
    timeframe,
    last_price: Math.round(price * 10_000) / 10_000,
    ema200: Math.round(ema200 * 10_000) / 10_000,
    rsi: Math.round(rsiNow * 100) / 100,
    lower: Math.round(lower * 10_000) / 10_000,
    middle: Math.round(middle * 10_000) / 10_000,
    upper: Math.round(upper * 10_000) / 10_000,
    entry_ready: entryReady,
    exit_ready: exitReady,
    partial_ready: partial,
    stop,
    breakeven: partial ? Math.round(close * 10_000) / 10_000 : null,
    stop_hit: stopHit,
    liquidity,
    entry_checks: entryChecks,
    exit_checks: exitChecks,
    partial_label: partial ? "جني جزئي عند الخط الأوسط لبولنجر ونقل الوقف لنقطة الدخول" : "",
  };
}

export function fold4h(hourly: EngineBar[]): EngineBar[] {
  const buckets = new Map<string, EngineBar>();
  for (const item of hourly) {
    const stamp = item.timestamp;
    if (!(stamp instanceof Date) || Number.isNaN(stamp.getTime())) continue;
    const riyadh = new Date(stamp.getTime() + 3 * 3_600_000);
    const hour = Math.floor(riyadh.getUTCHours() / 4) * 4;
    const key = `${riyadh.toISOString().slice(0, 10)}-${String(hour).padStart(2, "0")}`;
    const current = buckets.get(key);
    if (!current) {
      buckets.set(key, { ...item, ranged: true });
      continue;
    }
    current.high = Math.max(current.high, item.high);
    current.low = Math.min(current.low, item.low);
    current.close = item.close;
    current.volume += item.volume;
  }
  return [...buckets.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([, bar]) => bar);
}

export function indicatorsReady(history: unknown): boolean {
  const bars = barsFromHistory(history);
  if (bars.length < EMA_PERIOD) return false;
  const closes = bars.map((bar) => bar.close);
  return ema(closes, EMA_PERIOD) != null && sma(closes, BB_PERIOD) != null && stdev(closes, BB_PERIOD) != null && rsiTail(closes).length >= 2;
}
