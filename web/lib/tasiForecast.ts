import { apiFetch } from "@/lib/api";
import { MARKET_LIQUIDITY_LINE } from "@/lib/marketLiquidity";
import { toFiniteNumber } from "@/lib/screener";

const READ_TIMEOUT_MS = 20_000;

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
}

export interface CautionGauge {
  level: number;
  band: CautionBand;
  reasons: string[];
}

export async function fetchTasiForecast(): Promise<TasiForecast> {
  const response = await apiFetch("/api/v1/tasi-forecast/", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("تعذر جلب تنبؤات المؤشر");
  return parseTasiForecast(payload);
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
    liquidityRatio: positiveOrNull(body.liquidity_ratio),
    extension: toFiniteNumber(body.extension),
    volatilityRatio: positiveOrNull(body.volatility_ratio),
    last: positiveOrNull(body.last),
    support: positiveOrNull(body.support),
    upside: positiveOrNull(body.upside),
    cautionLevel: positiveOrNull(body.caution_level),
    low: positiveOrNull(body.low),
    high: positiveOrNull(body.high),
  };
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
