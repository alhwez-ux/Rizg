import type { OhlcBar } from "@/lib/dailySeries";
import { MARKET_LIQUIDITY_LINE } from "@/lib/marketLiquidity";
import { nowRiyadh, tasiSessionPhase } from "@/lib/tasiClock";

export const CHANNEL_LOOKBACK_MIN = 60;
export const CHANNEL_LOOKBACK_MAX = 90;
export const CHANNEL_SWING = 3;
export const CHANNEL_CUSHION = 0.0015;
export const CHANNEL_OVERRIDE_KEY = "rizg-tasi-channel-levels";

export const REGIME_CHANNEL = "تماسك ضمن قناة هابطة";
export const REGIME_BREAKOUT = "اختراق محور مؤكد";
export const REGIME_SUPPORT_BREAK = "كسر دعم / حذر";
export const SOURCE_AUTO = "تلقائي";
export const SOURCE_MANUAL = "مثبت يدوياً";

export type ChannelRegime = "channel" | "breakout" | "support_break";
export type LevelSource = "auto" | "manual";

export interface AutoChannelLevels {
  support: number;
  resistance: number;
  bars: number;
  slope: number;
}

export interface ChannelOverride {
  support: number | null;
  resistance: number | null;
}

export interface ChannelReading {
  regime: ChannelRegime;
  label: string;
  live: number;
  support: number;
  resistance: number;
  supportSource: LevelSource;
  resistanceSource: LevelSource;
  autoSupport: number;
  autoResistance: number;
  note: string;
}

function finite(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function swingIndexes(bars: OhlcBar[], side: "low" | "high", span = CHANNEL_SWING): number[] {
  const indexes: number[] = [];
  for (let i = span; i < bars.length - span; i += 1) {
    const pivot = side === "low" ? bars[i].low : bars[i].high;
    let hit = true;
    for (let k = 1; k <= span && hit; k += 1) {
      const left = side === "low" ? bars[i - k].low : bars[i - k].high;
      const right = side === "low" ? bars[i + k].low : bars[i + k].high;
      if (side === "low" ? left <= pivot || right < pivot : left >= pivot || right > pivot) hit = false;
    }
    if (hit) indexes.push(i);
  }
  return indexes;
}

function projectUpper(bars: OhlcBar[]): { resistance: number; slope: number } | null {
  const highs = swingIndexes(bars, "high");
  const points = (highs.length >= 2 ? highs : bars.map((_, index) => index)).map((index) => ({
    x: index,
    y: bars[index].high,
  }));
  if (points.length < 2) return null;
  const n = points.length;
  const meanX = points.reduce((sum, point) => sum + point.x, 0) / n;
  const meanY = points.reduce((sum, point) => sum + point.y, 0) / n;
  const denom = points.reduce((sum, point) => sum + (point.x - meanX) ** 2, 0);
  const slope = denom > 0 ? points.reduce((sum, point) => sum + (point.x - meanX) * (point.y - meanY), 0) / denom : 0;
  const intercept = meanY - slope * meanX;
  const last = bars.length - 1;
  const fitted = intercept + slope * last;
  const recentHigh = Math.max(...bars.slice(-20).map((bar) => bar.high));
  const resistance = slope < 0 ? Math.max(fitted, bars[highs[highs.length - 1] ?? last].high) : recentHigh;
  return Number.isFinite(resistance) && resistance > 0 ? { resistance, slope } : null;
}

function structuralSupport(bars: OhlcBar[]): number | null {
  const lows = swingIndexes(bars, "low");
  if (lows.length > 0) {
    const recent = lows.slice(-3).map((index) => bars[index].low);
    const floor = Math.min(...recent);
    return floor > 0 ? floor : null;
  }
  const floor = Math.min(...bars.slice(-20).map((bar) => bar.low));
  return floor > 0 ? floor : null;
}

/** Auto pivot support and upper-channel resistance from the last 60–90 daily candles. */
export function autoChannelLevels(bars: OhlcBar[]): AutoChannelLevels | null {
  if (bars.length < CHANNEL_LOOKBACK_MIN) return null;
  const window = bars.slice(-Math.min(CHANNEL_LOOKBACK_MAX, bars.length));
  const support = structuralSupport(window);
  const upper = projectUpper(window);
  if (support == null || upper == null || !(upper.resistance > support)) return null;
  return {
    support: Math.round(support * 100) / 100,
    resistance: Math.round(upper.resistance * 100) / 100,
    bars: window.length,
    slope: upper.slope,
  };
}

export function readChannelOverride(): ChannelOverride {
  if (typeof window === "undefined") return { support: null, resistance: null };
  try {
    const raw = JSON.parse(window.localStorage.getItem(CHANNEL_OVERRIDE_KEY) || "null") as ChannelOverride | null;
    return {
      support: finite(raw?.support),
      resistance: finite(raw?.resistance),
    };
  } catch {
    return { support: null, resistance: null };
  }
}

export function writeChannelOverride(next: ChannelOverride): void {
  if (typeof window === "undefined") return;
  const support = finite(next.support);
  const resistance = finite(next.resistance);
  if (support == null && resistance == null) {
    window.localStorage.removeItem(CHANNEL_OVERRIDE_KEY);
    return;
  }
  window.localStorage.setItem(CHANNEL_OVERRIDE_KEY, JSON.stringify({ support, resistance }));
}

export function clearChannelOverride(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(CHANNEL_OVERRIDE_KEY);
}

export function classifyChannelRegime(live: number, support: number, resistance: number): ChannelRegime {
  if (live < support * (1 - CHANNEL_CUSHION)) return "support_break";
  if (live > resistance * (1 + CHANNEL_CUSHION)) return "breakout";
  return "channel";
}

export function regimeLabel(regime: ChannelRegime): string {
  if (regime === "breakout") return REGIME_BREAKOUT;
  if (regime === "support_break") return REGIME_SUPPORT_BREAK;
  return REGIME_CHANNEL;
}

export function channelConfidenceNote(input: {
  now?: Date;
  liquidity: number | null;
  advances: number | null;
  declines: number | null;
  sectorsUp: number | null;
  sectorsDown: number | null;
}): string {
  const now = input.now ?? new Date();
  const phase = tasiSessionPhase(now);
  const minutes = nowRiyadh(now).getUTCHours() * 60 + nowRiyadh(now).getUTCMinutes();
  const late = phase === "auction" || (phase === "open" && minutes >= 14 * 60 + 30);
  const parts: string[] = [];
  if (late) {
    if (input.liquidity != null && input.liquidity > 0 && input.liquidity < MARKET_LIQUIDITY_LINE) {
      parts.push("سيولة ختامية دون خط 4 مليار");
    } else if (input.liquidity != null && input.liquidity >= MARKET_LIQUIDITY_LINE) {
      parts.push("سيولة ختامية فوق خط 4 مليار");
    } else {
      parts.push(phase === "auction" ? "مزاد الإغلاق: السيولة قيد التثبيت" : "سيولة أواخر الجلسة قيد القراءة");
    }
  }
  if (input.sectorsUp != null && input.sectorsDown != null && input.sectorsUp + input.sectorsDown > 0) {
    parts.push(`اتساع قطاعي ${input.sectorsUp} صاعد / ${input.sectorsDown} هابط`);
  } else if (input.advances != null && input.declines != null) {
    parts.push(`اتساع السوق ${input.advances} مرتفع / ${input.declines} منخفض`);
  }
  return parts.join(" · ");
}

export function readChannel(input: {
  bars: OhlcBar[];
  live: number | null;
  override?: ChannelOverride;
  note?: string;
}): ChannelReading | null {
  const auto = autoChannelLevels(input.bars);
  const live = finite(input.live);
  if (!auto || live == null) return null;
  const override = input.override ?? { support: null, resistance: null };
  const support = override.support ?? auto.support;
  const resistance = override.resistance ?? auto.resistance;
  if (!(resistance > support)) return null;
  const regime = classifyChannelRegime(live, support, resistance);
  return {
    regime,
    label: regimeLabel(regime),
    live,
    support,
    resistance,
    supportSource: override.support != null ? "manual" : "auto",
    resistanceSource: override.resistance != null ? "manual" : "auto",
    autoSupport: auto.support,
    autoResistance: auto.resistance,
    note: input.note ?? "",
  };
}

export function channelTooltip(reading: ChannelReading): string {
  const supportTag = reading.supportSource === "manual" ? SOURCE_MANUAL : SOURCE_AUTO;
  const resistanceTag = reading.resistanceSource === "manual" ? SOURCE_MANUAL : SOURCE_AUTO;
  const autoRef = `المرجع التلقائي دعم ${reading.autoSupport.toFixed(2)} · مقاومة ${reading.autoResistance.toFixed(2)}`;
  return [
    reading.label,
    `دعم ${reading.support.toFixed(2)} (${supportTag})`,
    `مقاومة القناة ${reading.resistance.toFixed(2)} (${resistanceTag})`,
    autoRef,
    reading.note,
  ]
    .filter(Boolean)
    .join(" — ");
}

export function sourceTag(source: LevelSource): string {
  return source === "manual" ? SOURCE_MANUAL : SOURCE_AUTO;
}
