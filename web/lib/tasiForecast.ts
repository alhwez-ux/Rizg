import { apiFetch } from "@/lib/api";
import type { OhlcBar } from "@/lib/dailySeries";
import { MARKET_LIQUIDITY_LINE } from "@/lib/marketLiquidity";
import { toFiniteNumber } from "@/lib/screener";
import { activeSessionDate } from "@/lib/liquidityGuard";

const READ_TIMEOUT_MS = 20_000;
const MIN_POINTS = 6;
const DECADE_YEARS = 9;
export const FORECAST_SNAPSHOT_KEY = "rizg-tasi-forecast-snapshot";
export const FORECAST_INSUFFICIENT = "بيانات غير كافية";

export type ForecastDirection = "up" | "down" | "flat";
export type ForecastStance = "opportunity" | "caution" | "balance";
export type ForecastCoverage = "decade" | "partial" | "none";
export type CautionBand = "low" | "mid" | "high";

export interface TasiForecast {
  direction: ForecastDirection;
  stance: ForecastStance;
  coverage: ForecastCoverage;
  years: number;
  points: number;
  position: number | null;
  momentum: number | null;
  liquidityRatio: number | null;
  extension: number | null;
  volatilityRatio: number | null;
  last: number | null;
  support: number | null;
  upside: number | null;
  cautionLevel: number | null;
  low: number | null;
  high: number | null;
  source?: string | null;
  sessionDate?: string | null;
  cached?: boolean;
}

export interface ForecastSnapshot {
  forecast: TasiForecast;
  sessionDate: string;
  source: string;
  savedAt: string;
}

export interface CautionGauge {
  level: number;
  band: CautionBand;
  reasons: string[];
}

export function forecastIsPopulated(forecast: TasiForecast | null | undefined): boolean {
  return Boolean(forecast && forecast.last != null && forecast.last > 0 && (forecast.position != null || forecast.momentum != null));
}

export function parseTasiForecast(payload: unknown): TasiForecast {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  return {
    direction: directionOf(body.direction),
    stance: stanceOf(body.stance),
    coverage: coverageOf(body.coverage),
    years: toFiniteNumber(body.years) ?? 0,
    points: toFiniteNumber(body.points) ?? 0,
    position: unit(body.position),
    momentum: toFiniteNumber(body.momentum),
    liquidityRatio: positiveOrNull(body.liquidity_ratio ?? body.liquidityRatio),
    extension: toFiniteNumber(body.extension),
    volatilityRatio: positiveOrNull(body.volatility_ratio ?? body.volatilityRatio),
    last: positiveOrNull(body.last),
    support: positiveOrNull(body.support),
    upside: positiveOrNull(body.upside),
    cautionLevel: positiveOrNull(body.caution_level ?? body.cautionLevel),
    low: positiveOrNull(body.low),
    high: positiveOrNull(body.high),
    source: typeof body.source === "string" ? body.source : null,
    sessionDate: typeof body.sessionDate === "string" ? body.sessionDate : typeof body.session_date === "string" ? body.session_date : null,
    cached: body.cached === true,
  };
}

function emptyForecast(points: number): TasiForecast {
  return {
    direction: "flat",
    stance: "caution",
    coverage: "none",
    years: 0,
    points,
    position: null,
    momentum: null,
    liquidityRatio: null,
    extension: null,
    volatilityRatio: null,
    last: null,
    support: null,
    upside: null,
    cautionLevel: null,
    low: null,
    high: null,
  };
}

function monthKey(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** Fold daily TASI candles into monthly points so the decade calculator stays on the published cycle. */
export function monthlyForecastPoints(bars: OhlcBar[]): Array<{ date: string; close: number; volume: number | null }> {
  const folded = new Map<string, { date: string; close: number; volume: number | null }>();
  for (const bar of bars) {
    if (!(bar.close > 0) || bar.date.length < 10) continue;
    const key = monthKey(bar.date);
    const prior = folded.get(key);
    const volume = bar.volume != null && bar.volume > 0 ? (prior?.volume ?? 0) + bar.volume : prior?.volume ?? null;
    folded.set(key, { date: key, close: bar.close, volume });
  }
  return [...folded.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function spanYears(start: string, end: string): number {
  const opened = Date.parse(`${start}T00:00:00Z`);
  const closed = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(opened) || !Number.isFinite(closed)) return 0;
  return Math.max(0, (closed - opened) / 86_400_000 / 365.25);
}

function stdev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function clamp(value: number, low = -1, high = 1): number {
  return Math.max(low, Math.min(high, value));
}

function px(value: number): number {
  return Math.round((value + 1e-9) * 100) / 100;
}

function liquidityRatio(points: Array<{ volume: number | null }>): number | null {
  const volumes = points.map((point) => point.volume).filter((value): value is number => value != null && value > 0);
  if (volumes.length < 6) return null;
  const recent = volumes.slice(-3);
  const base = volumes.length >= 12 ? volumes.slice(-12) : volumes;
  const baseMean = base.reduce((sum, value) => sum + value, 0) / base.length;
  if (!(baseMean > 0)) return null;
  return recent.reduce((sum, value) => sum + value, 0) / recent.length / baseMean;
}

function volatilityRatio(closes: number[]): number {
  const returns = closes.slice(1).map((close, index) => (closes[index] > 0 ? close / closes[index] - 1 : 0)).filter((_, index) => closes[index] > 0);
  if (returns.length < 4) return 1;
  const full = stdev(returns);
  if (!(full > 0)) return 1;
  const window = returns.length >= 12 ? returns.slice(-12) : returns;
  return stdev(window) / full;
}

/** Same cycle, momentum, liquidity, extension, and volatility reading as the backend calculator. */
export function forecastFromHistory(bars: OhlcBar[], liveValue?: number | null): TasiForecast {
  const points = monthlyForecastPoints(bars);
  if (points.length < MIN_POINTS) return emptyForecast(points.length);
  const closes = points.map((point) => point.close);
  const live = liveValue != null && liveValue > 0 ? liveValue : null;
  const last = live ?? closes[closes.length - 1];
  const low = Math.min(...closes, last);
  const high = Math.max(...closes, last);
  const span = high - low;
  const position = span <= 0 ? 0.5 : (last - low) / span;
  const years = spanYears(points[0].date, points[points.length - 1].date);
  const coverage: ForecastCoverage = years >= DECADE_YEARS ? "decade" : "partial";
  const back = closes.length >= 7 ? closes[closes.length - 7] : closes[0];
  const momentum = back > 0 ? last / back - 1 : 0;
  const liquidity = liquidityRatio(points);
  const mean = closes.reduce((sum, value) => sum + value, 0) / closes.length;
  const deviation = stdev(closes);
  const extension = deviation <= 0 ? 0 : (last - mean) / deviation;
  const volatility = volatilityRatio(closes);
  const cycleScore = clamp((0.5 - position) / 0.5);
  const momentumScore = clamp(momentum / 0.12);
  const liquidityScore = liquidity == null ? 0 : clamp((liquidity - 1) / 0.35);
  const extensionScore = clamp(-extension / 1.5);
  const volatilityScore = clamp(1 - volatility);
  const score = 0.3 * cycleScore + 0.25 * momentumScore + 0.2 * liquidityScore + 0.15 * extensionScore + 0.1 * volatilityScore;
  const direction: ForecastDirection = score >= 0.18 ? "up" : score <= -0.18 ? "down" : "flat";
  const overextended = position >= 0.82 || extension >= 1.35;
  const liquidityWeak = liquidity != null && liquidity < 0.85;
  const pullbackPressure = momentum < -0.04 && position > 0.55;
  const stance: ForecastStance =
    overextended || pullbackPressure || direction === "down" || (liquidityWeak && momentum <= 0)
      ? "caution"
      : direction === "up" && coverage === "decade" && !liquidityWeak
        ? "opportunity"
        : "balance";
  const cautionLevel = overextended ? high : mean + deviation * 0.5;
  const upside = last + Math.max(0, (high - last) * 0.5);
  const support = Math.max(low, mean - deviation);
  return {
    direction,
    stance,
    coverage,
    years: Math.round(years * 100) / 100,
    points: points.length,
    position: Math.round(position * 10_000) / 10_000,
    momentum: Math.round(momentum * 10_000) / 10_000,
    liquidityRatio: liquidity == null ? null : Math.round(liquidity * 10_000) / 10_000,
    extension: Math.round(extension * 10_000) / 10_000,
    volatilityRatio: Math.round(volatility * 10_000) / 10_000,
    last: px(last),
    support: px(support),
    upside: px(Math.min(high, upside)),
    cautionLevel: px(overextended ? Math.min(high, Math.max(last, cautionLevel)) : cautionLevel),
    low: px(low),
    high: px(high),
  };
}

export function readForecastSnapshot(): ForecastSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(FORECAST_SNAPSHOT_KEY);
    if (!raw) return null;
    const body = JSON.parse(raw) as Partial<ForecastSnapshot>;
    const forecast = parseTasiForecast(body.forecast);
    if (!forecastIsPopulated(forecast) || typeof body.sessionDate !== "string" || typeof body.source !== "string") return null;
    return {
      forecast: { ...forecast, source: body.source, sessionDate: body.sessionDate, cached: true },
      sessionDate: body.sessionDate,
      source: body.source,
      savedAt: typeof body.savedAt === "string" ? body.savedAt : "",
    };
  } catch {
    return null;
  }
}

export function writeForecastSnapshot(forecast: TasiForecast, source: string, sessionDate = activeSessionDate()): void {
  if (typeof window === "undefined" || !forecastIsPopulated(forecast)) return;
  const snapshot: ForecastSnapshot = {
    forecast: { ...forecast, source, sessionDate, cached: false },
    sessionDate,
    source,
    savedAt: new Date().toISOString(),
  };
  try {
    window.localStorage.setItem(FORECAST_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    /* a private window still keeps the in-memory reading */
  }
}

async function readForecastResponse(response: Response): Promise<TasiForecast | null> {
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) return null;
  const forecast = parseTasiForecast(payload);
  return forecastIsPopulated(forecast) ? forecast : null;
}

export async function fetchTasiForecast(): Promise<TasiForecast> {
  try {
    const local = await fetch("/api/market/tasi-forecast", { cache: "no-store", credentials: "include" });
    const next = await readForecastResponse(local);
    if (next) {
      writeForecastSnapshot(next, next.source || "yahoo", next.sessionDate || activeSessionDate());
      return next;
    }
  } catch {
    /* the backend calculator remains the fallback */
  }
  try {
    const response = await apiFetch("/api/v1/tasi-forecast/", { timeoutMs: READ_TIMEOUT_MS });
    const next = await readForecastResponse(response);
    if (next) {
      writeForecastSnapshot(next, next.source || "backend", next.sessionDate || activeSessionDate());
      return next;
    }
  } catch {
    /* the last valid snapshot keeps the cards filled */
  }
  const snapshot = readForecastSnapshot();
  if (snapshot) return snapshot.forecast;
  throw new Error("تعذر جلب تنبؤات المؤشر");
}

/**
 * Display meter only. Extension and liquidity raise it. The 4-billion line is read, not redefined.
 * مرتفع is the only band that should show the reduce-size banner.
 */
export function cautionGauge(input: {
  extension: number | null;
  position: number | null;
  liquidityRatio: number | null;
  sessionLiquidity: number | null;
}): CautionGauge {
  const extensionScore = extensionPressure(input.extension, input.position);
  const liquidityScore = liquidityPressure(input.liquidityRatio, input.sessionLiquidity);
  const level = Math.round(Math.min(100, extensionScore + liquidityScore));
  const band: CautionBand = level >= 60 ? "high" : level >= 35 ? "mid" : "low";
  const reasons: string[] = [];
  if (extensionScore >= 20) reasons.push("تمدد سعري");
  if (belowLiquidityLine(input.sessionLiquidity)) reasons.push("سيولة دون 4 مليار");
  if (input.liquidityRatio != null && input.liquidityRatio < 0.85) reasons.push("ضعف تدفق السيولة");
  return { level, band, reasons };
}

function extensionPressure(extension: number | null, position: number | null): number {
  let score = 0;
  if (extension != null && extension > 0) score = Math.min(75, (extension / 1.35) * 70);
  if (position != null && position > 0.82) score = Math.max(score, ((position - 0.82) / 0.18) * 70);
  return score;
}

function liquidityPressure(ratio: number | null, total: number | null): number {
  let score = 0;
  if (ratio != null && ratio < 1) score = Math.min(75, ((1 - ratio) / 0.5) * 75);
  if (belowLiquidityLine(total)) {
    const gap = (MARKET_LIQUIDITY_LINE - (total as number)) / MARKET_LIQUIDITY_LINE;
    score = Math.max(score, Math.min(80, gap * 80));
  }
  return score;
}

function belowLiquidityLine(total: number | null): boolean {
  return total != null && total > 0 && total < MARKET_LIQUIDITY_LINE;
}

function directionOf(value: unknown): ForecastDirection {
  if (value === "up" || value === "down" || value === "flat") return value;
  return "flat";
}

function stanceOf(value: unknown): ForecastStance {
  if (value === "opportunity" || value === "caution" || value === "balance") return value;
  return "balance";
}

function coverageOf(value: unknown): ForecastCoverage {
  if (value === "decade" || value === "partial" || value === "none") return value;
  return "none";
}

function unit(value: unknown): number | null {
  const number = toFiniteNumber(value);
  if (number == null || number < 0 || number > 1) return null;
  return number;
}

function positiveOrNull(value: unknown): number | null {
  const number = toFiniteNumber(value);
  if (number == null || !(number > 0)) return null;
  return number;
}

/**
 * Display reference only. A published swing level is the near-term mark when it
 * sits on the requested side of the last print. The decade upside and support
 * equations are not read and are not changed.
 */
export function nearCycleReference(
  level: number | null | undefined,
  last: number | null | undefined,
  side: "above" | "below",
): number | null {
  if (level == null || last == null || !(level > 0) || !(last > 0)) return null;
  if (side === "above") return level > last ? level : null;
  return level < last ? level : null;
}
