import { formatPrice } from "@/lib/liquidity";
import type { RadarSetup } from "@/lib/radarSetup";
import { isBlockedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

export type TechnicalState = "uptrend" | "accumulation" | "breakout" | "caution" | "downtrend";

export const TECHNICAL_STATE_LABEL: Record<TechnicalState, string> = {
  uptrend: "اتجاه صاعد",
  accumulation: "تجميع",
  breakout: "اختراق",
  caution: "حذر",
  downtrend: "اتجاه هابط",
};

export interface SessionPrint {
  close: number;
  volume?: number | null;
}

export interface TechnicalInput {
  symbol: string;
  name?: string | null;
  last: number | null;
  vwap: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  changePercent: number | null;
  atr: number | null;
  volumeRatio: number | null;
  buyVolume: number | null;
  sellVolume: number | null;
  netFlow: number | null;
  buyRatio: number | null;
  ichimoku: "up" | "range" | "down" | null;
  /** Live prints already on the card. The last point is replaced by the current price. */
  closes?: SessionPrint[] | null;
}

export interface TechnicalLevels {
  support: number | null;
  resistance: number | null;
  fib382: number | null;
  fib500: number | null;
  fib618: number | null;
}

export interface TechnicalReadout {
  state: TechnicalState;
  stateLabel: string;
  confidence: number | null;
  reasons: string[];
  unavailable: string | null;
  rsi: number | null;
  rsiPeriod: number | null;
  macdHistogram: number | null;
  rvol: number | null;
  atrPct: number | null;
  levels: TechnicalLevels;
}

interface Pillar {
  weight: number;
  text: string;
  vote: "up" | "down" | "accum" | "break" | "caution";
}

const RSI_PERIOD = 14;
const RSI_MIN_PERIOD = 9;
const MACD_FAST = 12;
const MACD_SLOW = 26;
const MACD_SIGNAL = 9;

const prints = new Map<string, number[]>();

export function noteSessionPrint(symbol: string, price: number | null | undefined) {
  const ticker = symbol.trim().toUpperCase();
  if (!ticker || price == null || !Number.isFinite(price) || price <= 0) return;
  if (isBlockedSymbol(ticker)) return;
  const list = prints.get(ticker) ?? [];
  if (list[list.length - 1] === price) return;
  list.push(price);
  if (list.length > 40) list.splice(0, list.length - 40);
  prints.set(ticker, list);
}

export function sessionPrints(symbol: string): number[] {
  return (prints.get(symbol.trim().toUpperCase()) ?? []).slice();
}

export function clearSessionPrints(symbol?: string) {
  if (!symbol) {
    prints.clear();
    return;
  }
  prints.delete(symbol.trim().toUpperCase());
}

export function technicalAllowed(symbol: string, name: string | null | undefined, filter: ShariahFilter): boolean {
  if (isBlockedSymbol(symbol, null, name)) return false;
  return passesShariahFilter(symbol, filter);
}

export function rsi(closes: number[], period = RSI_PERIOD): number | null {
  if (period < 2 || closes.length < period + 1) return null;
  let gain = 0;
  let loss = 0;
  for (let index = 1; index <= period; index += 1) {
    const delta = closes[index] - closes[index - 1];
    if (delta >= 0) gain += delta;
    else loss -= delta;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let index = period + 1; index < closes.length; index += 1) {
    const delta = closes[index] - closes[index - 1];
    const up = delta > 0 ? delta : 0;
    const down = delta < 0 ? -delta : 0;
    avgGain = (avgGain * (period - 1) + up) / period;
    avgLoss = (avgLoss * (period - 1) + down) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return clamp((100 - 100 / (1 + rs)), 0, 100);
}

export function macdHistogram(closes: number[]): number | null {
  if (closes.length < MACD_SLOW + MACD_SIGNAL) return null;
  const fast = ema(closes, MACD_FAST);
  const slow = ema(closes, MACD_SLOW);
  const start = MACD_SLOW - 1;
  const line: number[] = [];
  for (let index = start; index < closes.length; index += 1) {
    line.push(fast[index] - slow[index]);
  }
  const signal = ema(line, MACD_SIGNAL);
  const last = line.length - 1;
  if (last < MACD_SIGNAL - 1) return null;
  return line[last] - signal[last];
}

export function obv(closes: number[], volumes: number[]): number | null {
  if (closes.length < 2 || volumes.length !== closes.length) return null;
  if (volumes.every((volume) => !(volume > 0))) return null;
  let total = 0;
  for (let index = 1; index < closes.length; index += 1) {
    const volume = volumes[index] > 0 ? volumes[index] : 0;
    if (closes[index] > closes[index - 1]) total += volume;
    else if (closes[index] < closes[index - 1]) total -= volume;
  }
  return total;
}

function ema(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  let seed = 0;
  for (let index = 0; index < period; index += 1) seed += values[index];
  let previous = seed / period;
  for (let index = 0; index < values.length; index += 1) {
    if (index < period - 1) {
      out.push(Number.NaN);
      continue;
    }
    if (index === period - 1) {
      out.push(previous);
      continue;
    }
    previous = values[index] * k + previous * (1 - k);
    out.push(previous);
  }
  return out;
}

export function buildTechnicalReadout(input: TechnicalInput): TechnicalReadout | null {
  const symbol = input.symbol.trim().toUpperCase();
  if (!symbol || isBlockedSymbol(symbol, null, input.name)) return null;
  const last = positive(input.last);
  const vwap = positive(input.vwap);
  const high = positive(input.high);
  const low = positive(input.low);
  const swingHigh = high == null && low == null ? null : maxPositive(high, last);
  const swingLow = high == null && low == null ? null : minPositive(low, last);
  const levels = fibonacci(swingHigh, swingLow);
  const closes = withLiveLast(seriesFrom(input), last);
  const rsiPeriod = closes.length >= RSI_PERIOD + 1 ? RSI_PERIOD : closes.length >= RSI_MIN_PERIOD + 1 ? closes.length - 1 : 0;
  const rsiValue = rsiPeriod >= RSI_MIN_PERIOD ? round(rsi(closes, rsiPeriod), 1) : null;
  const histogram = macdHistogram(closes);
  const rvol = positive(input.volumeRatio);
  const atr = positive(input.atr);
  const atrPct = atr != null && last != null ? round((atr / last) * 100, 2) : null;
  const flow = sessionFlow(input);
  const gap = vwap != null && last != null ? ((last - vwap) / vwap) * 100 : null;

  const pillars: Pillar[] = [];
  if (gap != null) pillars.push(vwapPillar(gap));
  if (rsiValue != null) pillars.push(rsiPillar(rsiValue, rsiPeriod));
  if (histogram != null && Number.isFinite(histogram)) pillars.push(macdPillar(histogram));
  if (flow != null) pillars.push(flow.pillar);
  if (rvol != null) pillars.push(rvolPillar(rvol, gap));
  if (atrPct != null) pillars.push(atrPillar(atrPct));
  if (levels.support != null && levels.resistance != null && last != null) {
    pillars.push(rangePillar(last, levels));
  }
  if (input.ichimoku === "up" || input.ichimoku === "down") {
    pillars.push(ichimokuPillar(input.ichimoku));
  }

  const missing = missingLabels({
    vwap: gap != null,
    rsi: rsiValue != null,
    macd: histogram != null,
    obv: flow != null,
    rvol: rvol != null,
    atr: atrPct != null,
    range: levels.support != null,
  });

  if (!last || pillars.length === 0) {
    return {
      state: "caution",
      stateLabel: TECHNICAL_STATE_LABEL.caution,
      confidence: null,
      reasons: [],
      unavailable: missing || "لا توجد مدخلات جلسة كافية لبناء قراءة فنية.",
      rsi: rsiValue,
      rsiPeriod: rsiValue != null ? rsiPeriod : null,
      macdHistogram: histogram != null && Number.isFinite(histogram) ? round(histogram, 4) : null,
      rvol,
      atrPct,
      levels,
    };
  }

  const state = chooseState({ gap, rvol, last, high, flow: flow?.balance ?? null, rsi: rsiValue, pillars });
  const aligned = pillars.filter((pillar) => supports(pillar.vote, state));
  const ranked = (aligned.length ? aligned : pillars).slice().sort((left, right) => right.weight - left.weight);
  const reasons = ranked.slice(0, 3).map((pillar) => pillar.text);
  const confidence = scoreConfidence(pillars, state);
  const unavailable = missing && (rsiValue == null || histogram == null || pillars.length < 3) ? missing : null;

  return {
    state,
    stateLabel: TECHNICAL_STATE_LABEL[state],
    confidence,
    reasons,
    unavailable,
    rsi: rsiValue,
    rsiPeriod: rsiValue != null ? rsiPeriod : null,
    macdHistogram: histogram != null && Number.isFinite(histogram) ? round(histogram, 4) : null,
    rvol,
    atrPct,
    levels,
  };
}

export function technicalScenarios(plan: RadarSetup | null): { positive: string; negative: string } {
  const entry = positive(plan?.entry);
  const stop = positive(plan?.exit);
  const first = positive(plan?.nextResistance);
  const second = positive(plan?.second);
  const wait = "السيناريو ينتظر قفل الهدف على البطاقة. هذا التحليل لا يضع دخولاً أو هدفاً أو وقفاً.";
  if (!plan || entry == null || stop == null || first == null || second == null || !(first > entry) || !(entry > stop) || !(second > first)) {
    return { positive: wait, negative: wait };
  }
  const entryText = formatPrice(entry);
  const stopText = formatPrice(stop);
  const firstText = formatPrice(first);
  const secondText = formatPrice(second);
  if (plan.status === "invalidated") {
    return {
      positive: `الخطة مقفلة وأُبطلت عند الوقف ${stopText}. لا يُرسم هدف جديد من هذه القراءة.`,
      negative: `السعر لامس الوقف ${stopText} أو كسره. الدخول ${entryText} والهدف ${firstText} لم يعودا مسار شراء قائماً.`,
    };
  }
  return {
    positive: `الثبات فوق الدخول ${entryText} يبقي المسار نحو ${firstText} ثم ${secondText}، والوقف ثابت عند ${stopText}.`,
    negative: `فقدان الدخول ${entryText} يعيد السيناريو نحو الوقف ${stopText} دون تغيير الأهداف المقفلة.`,
  };
}

function chooseState(facts: {
  gap: number | null;
  rvol: number | null;
  last: number | null;
  high: number | null;
  flow: number | null;
  rsi: number | null;
  pillars: Pillar[];
}): TechnicalState {
  const up = facts.pillars.filter((pillar) => pillar.vote === "up").length;
  const down = facts.pillars.filter((pillar) => pillar.vote === "down").length;
  const atHigh = facts.last != null && facts.high != null && facts.last >= facts.high * 0.998;
  const flowOk = facts.flow == null || facts.flow >= -0.05;
  if (atHigh && (facts.rvol ?? 0) >= 1.5 && (facts.gap == null || facts.gap >= -0.05) && flowOk && (facts.rsi == null || facts.rsi >= 50)) {
    return "breakout";
  }
  const nearVwap = facts.gap != null && Math.abs(facts.gap) <= 0.35;
  if (nearVwap && flowOk && (facts.rvol == null || facts.rvol < 2.2) && (facts.rsi == null || (facts.rsi >= 40 && facts.rsi <= 62))) {
    return "accumulation";
  }
  if ((facts.gap ?? 0) > 0.15 && up >= down) return "uptrend";
  if ((facts.gap ?? 0) < -0.15 && down >= up) return "downtrend";
  if (down > up) return "downtrend";
  if (up > down && (facts.gap ?? 0) >= 0) return "uptrend";
  return "caution";
}

function scoreConfidence(pillars: Pillar[], state: TechnicalState): number | null {
  if (!pillars.length) return null;
  const aligned = pillars.filter((pillar) => supports(pillar.vote, state)).length;
  return clamp(Math.round(38 + (52 * aligned) / pillars.length), 36, 90);
}

function supports(vote: Pillar["vote"], state: TechnicalState): boolean {
  if (state === "caution") return vote === "caution" || vote === "down";
  if (state === "breakout") return vote === "break" || vote === "up";
  if (state === "accumulation") return vote === "accum" || vote === "up";
  if (state === "uptrend") return vote === "up" || vote === "break";
  return vote === "down" || vote === "caution";
}

function vwapPillar(gap: number): Pillar {
  const abs = Math.abs(gap);
  const text =
    gap > 0.15
      ? `السعر فوق متوسط الجلسة بـ ${abs.toFixed(2)}%، والمسار اللحظي في جهة الشراء.`
      : gap < -0.15
        ? `السعر تحت متوسط الجلسة بـ ${abs.toFixed(2)}%، والمسار اللحظي في جهة البيع.`
        : `السعر ملاصق لمتوسط الجلسة (الفارق ${gap.toFixed(2)}%)، وهي منطقة توازن.`;
  return {
    weight: clamp(Math.round(20 + abs * 18), 20, 90),
    text,
    vote: gap > 0.15 ? "up" : gap < -0.15 ? "down" : "accum",
  };
}

function rsiPillar(value: number, period: number): Pillar {
  const window = period === RSI_PERIOD ? "14" : `مسار الجلسة (نافذة ${period})`;
  let text = `القوة النسبية ${window} عند ${value.toFixed(1)}، حول خط التوازن.`;
  let vote: Pillar["vote"] = "accum";
  if (value >= 75) {
    text = `القوة النسبية ${window} عند ${value.toFixed(1)}، في تشبع شرائي يستدعي الحذر.`;
    vote = "caution";
  } else if (value >= 55) {
    text = `القوة النسبية ${window} عند ${value.toFixed(1)}، داخل منطقة الاتجاه الصاعد دون تشبع.`;
    vote = "up";
  } else if (value <= 30) {
    text = `القوة النسبية ${window} عند ${value.toFixed(1)}، في ضعف بيعي واضح.`;
    vote = "down";
  } else if (value < 45) {
    text = `القوة النسبية ${window} عند ${value.toFixed(1)}، تحت خط التوازن.`;
    vote = "down";
  }
  return { weight: clamp(Math.round(Math.abs(value - 50) * 1.4 + 20), 20, 88), text, vote };
}

function macdPillar(histogram: number): Pillar {
  const vote: Pillar["vote"] = histogram > 0.0000001 ? "up" : histogram < -0.0000001 ? "down" : "accum";
  const text =
    vote === "up"
      ? "زخم الماكد موجب: خط الماكد فوق إشارته."
      : vote === "down"
        ? "زخم الماكد سالب: خط الماكد تحت إشارته."
        : "زخم الماكد محايد قرب الصفر.";
  return { weight: vote === "accum" ? 24 : 64, text, vote };
}

function sessionFlow(input: TechnicalInput): { balance: number; pillar: Pillar } | null {
  const buy = finite(input.buyVolume);
  const sell = finite(input.sellVolume);
  if (buy != null && sell != null && buy + sell > 0) {
    const balance = (buy - sell) / (buy + sell);
    const vote: Pillar["vote"] = balance > 0.08 ? "up" : balance < -0.08 ? "down" : "accum";
    const text =
      vote === "up"
        ? `ميزان أحجام الجلسة شرائي: حجم الشراء يتقدم بنسبة ${Math.round(balance * 100)}%.`
        : vote === "down"
          ? `ميزان أحجام الجلسة بيعي: حجم البيع يتقدم بنسبة ${Math.round(Math.abs(balance) * 100)}%.`
          : "ميزان أحجام الجلسة متوازن بين الشراء والبيع.";
    return { balance, pillar: { weight: clamp(Math.round(Math.abs(balance) * 90 + 15), 15, 90), text, vote } };
  }
  const net = finite(input.netFlow);
  if (net == null || net === 0) return null;
  const vote: Pillar["vote"] = net > 0 ? "up" : "down";
  return {
    balance: net > 0 ? 0.2 : -0.2,
    pillar: {
      weight: 48,
      text: net > 0 ? "صافي تدفق السيولة موجب في الجلسة." : "صافي تدفق السيولة سالب في الجلسة.",
      vote,
    },
  };
}

function rvolPillar(rvol: number, gap: number | null): Pillar {
  const hot = rvol >= 1.8;
  const quiet = rvol < 0.8;
  const vote: Pillar["vote"] = hot && (gap ?? 0) < -0.15 ? "caution" : hot ? "break" : quiet ? "caution" : "accum";
  const text = hot
    ? `معامل الحجم RVOL عند ${rvol.toFixed(2)}×، أعلى من العادة.`
    : quiet
      ? `معامل الحجم RVOL عند ${rvol.toFixed(2)}×، أضعف من العادة.`
      : `معامل الحجم RVOL عند ${rvol.toFixed(2)}×، قريب من معدله.`;
  return { weight: hot ? 78 : quiet ? 46 : 36, text, vote };
}

function atrPillar(atrPct: number): Pillar {
  const wide = atrPct >= 3;
  return {
    weight: wide ? 42 : 22,
    text: wide
      ? `تقلب ATR يمثل ${atrPct.toFixed(2)}% من السعر، والنطاق واسع.`
      : `تقلب ATR يمثل ${atrPct.toFixed(2)}% من السعر، والنطاق قابل للقياس.`,
    vote: wide ? "caution" : "accum",
  };
}

function rangePillar(last: number, levels: TechnicalLevels): Pillar {
  const support = levels.support ?? last;
  const resistance = levels.resistance ?? last;
  const near = (level: number | null) => level != null && Math.abs(last - level) / level <= 0.004;
  let vote: Pillar["vote"] = "accum";
  let text = `دعم الجلسة ${formatPrice(support)} ومقاومتها ${formatPrice(resistance)}.`;
  let weight = 34;
  if (near(levels.fib618)) {
    text = `السعر عند فيبوناتشي 0.618 (${formatPrice(levels.fib618)}) بين دعم الجلسة ومقاومتها.`;
    weight = 72;
    vote = "accum";
  } else if (near(resistance)) {
    text = `السعر عند مقاومة الجلسة ${formatPrice(resistance)}.`;
    weight = 70;
    vote = "break";
  } else if (near(support)) {
    text = `السعر عند دعم الجلسة ${formatPrice(support)}.`;
    weight = 68;
    vote = "caution";
  } else if (levels.fib500 != null) {
    text = `دعم الجلسة ${formatPrice(support)}، ومقاومتها ${formatPrice(resistance)}، ومنتصف فيبوناتشي ${formatPrice(levels.fib500)}.`;
  }
  return { weight, text, vote };
}

function ichimokuPillar(trend: "up" | "down"): Pillar {
  return trend === "up"
    ? { weight: 56, text: "هيكل إيشيموكو اللحظي صاعد.", vote: "up" }
    : { weight: 56, text: "هيكل إيشيموكو اللحظي هابط.", vote: "down" };
}

function missingLabels(present: Record<string, boolean>): string | null {
  const labels: Record<string, string> = {
    vwap: "متوسط الجلسة",
    rsi: "القوة النسبية",
    macd: "الماكد",
    obv: "ميزان أحجام الشراء والبيع",
    rvol: "معامل الحجم",
    atr: "ATR",
    range: "دعم الجلسة وفيبوناتشي",
  };
  const missing = Object.entries(labels)
    .filter(([key]) => !present[key])
    .map(([, label]) => label);
  if (!missing.length) return null;
  return `لم تُحتسب لنقص مدخلاتها: ${missing.join("، ")}.`;
}

function seriesFrom(input: TechnicalInput): number[] {
  const supplied = (input.closes ?? [])
    .map((print) => positive(print.close))
    .filter((close): close is number => close != null);
  if (supplied.length >= 3) return supplied;
  const last = positive(input.last);
  const path: number[] = [];
  if (last != null && input.changePercent != null && input.changePercent > -99 && Number.isFinite(input.changePercent)) {
    const previous = last / (1 + input.changePercent / 100);
    if (previous > 0) path.push(previous);
  }
  const open = positive(input.open);
  if (open != null) path.push(open);
  if (last != null) path.push(last);
  return dedupe(path);
}

function withLiveLast(closes: number[], last: number | null): number[] {
  if (last == null) return closes;
  if (!closes.length) return [last];
  if (closes[closes.length - 1] === last) return closes;
  return [...closes, last];
}

function fibonacci(high: number | null, low: number | null): TechnicalLevels {
  if (high == null || low == null || !(high > low)) {
    return { support: low, resistance: high, fib382: null, fib500: null, fib618: null };
  }
  const range = high - low;
  return {
    support: low,
    resistance: high,
    fib382: round(high - range * 0.382, 4),
    fib500: round(high - range * 0.5, 4),
    fib618: round(high - range * 0.618, 4),
  };
}

function dedupe(values: number[]): number[] {
  return values.filter((value, index) => index === 0 || Math.abs(value - values[index - 1]) > 0.0000001);
}

function positive(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

function finite(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

function maxPositive(left: number | null, right: number | null): number | null {
  if (left == null) return right;
  if (right == null) return left;
  return Math.max(left, right);
}

function minPositive(left: number | null, right: number | null): number | null {
  if (left == null) return right;
  if (right == null) return left;
  return Math.min(left, right);
}

function round(value: number | null, digits: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}
