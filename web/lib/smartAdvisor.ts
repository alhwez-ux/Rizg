import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { isValidLongPlan } from "@/lib/tradeGeometry";

export type AdvisorHorizon = "intraday" | "short";
export type SellMode = "partial" | "full";

/** A retreat of this fraction below the level is required before the cue can sound again. */
export const ADVISOR_ALERT_BAND = 0.0035;
export const MAX_ADVISOR_POSITIONS = 5;
export const MIN_PROFIT_PERCENT = 0.2;
export const MAX_PROFIT_PERCENT = 30;

export interface AdvisorCandidate {
  symbol: string;
  name: string;
  sector: string;
  score: number;
  buy: number;
  target: number;
  stop: number;
  status?: string | null;
}

export interface AdvisorPosition {
  symbol: string;
  name: string;
  sector: string;
  score: number;
  buy: number;
  target: number;
  stop: number;
  qty: number;
  slice: number;
  suggestedPercent: number;
}

export interface AdvisorPlan {
  positions: AdvisorPosition[];
  eligible: number;
  unallocated: number;
  reason: "ok" | "capital" | "none" | "small";
}

export interface TargetLatch {
  seen: boolean;
  armed: boolean;
}

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function cents(value: number, mode: "up" | "down"): number {
  const scaled = Number((value * 100).toFixed(6));
  const rounded = mode === "up" ? Math.ceil(scaled - 1e-9) : Math.floor(scaled + 1e-9);
  return rounded / 100;
}

/** Reward floor used by the advisor's short reading before a target is published. */
export const ADVISOR_MIN_REWARD = 1.5;

/**
 * First target and stop for one long entry.
 * This is the advisor geometry when Rizg has not published a plan:
 * span defaults to 1.2% of entry, the target is at least 1.5× that risk
 * (and inside the 1.5%–3% band), and the stop sits one span under entry.
 */
export function advisorTradeLevels(entry: number): { target: number; stop: number } | null {
  if (!Number.isFinite(entry) || entry <= 0) return null;
  const price = round2(entry);
  if (!(price > 0)) return null;
  const span = price * 0.012;
  const volatility = span / price;
  const targetPct =
    volatility <= 0.01 ? 0.015 : volatility >= 0.03 ? 0.03 : 0.015 + (volatility - 0.01) * 0.75;
  let target = price + Math.max(span * 1.5, price * targetPct);
  let stop = price - Math.max(span, price * 0.008);
  if (!(stop > 0)) stop = price * 0.98;
  if (stop >= price) stop = price * 0.985;
  if (target <= price) target = price * (1 + targetPct);
  const risk = price - stop;
  if (risk > 0) {
    const needed = price + ADVISOR_MIN_REWARD * risk;
    if (target < needed) target = Math.min(needed, Math.max(target, price * 1.08));
  }
  if (target <= price) target = price * 1.015;
  if (!(target > price && price > stop && stop > 0)) {
    target = price * 1.02;
    stop = price * 0.985;
  }
  let targetPrice = cents(target, "up");
  let stopPrice = cents(stop, "down");
  if (!(stopPrice > 0) || stopPrice >= price) stopPrice = cents(price - 0.01, "down");
  if (targetPrice <= price) targetPrice = cents(price + 0.01, "up");
  const roundedRisk = price - stopPrice;
  if (roundedRisk > 0 && targetPrice < price + ADVISOR_MIN_REWARD * roundedRisk) {
    const needed = price + ADVISOR_MIN_REWARD * roundedRisk;
    const lifted = Math.min(needed, Math.max(target, price * 1.08));
    targetPrice = cents(lifted, "up");
  }
  if (!(targetPrice > price && price > stopPrice && stopPrice > 0)) return null;
  return { target: round2(targetPrice), stop: round2(stopPrice) };
}

function latinNumber(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(/[٬,\s]/g, "")
    .replace("٫", ".")
    .replace("%", "");
}

function sectorKey(sector: string): string {
  const text = sector.trim().replace(/\s+/g, " ");
  return text || "غير محدد";
}

export function readCapital(raw: string): number | null {
  const text = latinNumber(raw.trim());
  if (!text) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0) return null;
  return round2(Math.min(value, 100_000_000));
}

export function customProfitPercent(raw: string): number | null {
  const text = latinNumber(raw.trim());
  if (!text) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < MIN_PROFIT_PERCENT || value > MAX_PROFIT_PERCENT) return null;
  return Math.round(value * 100) / 100;
}

export function advisorEligible(
  candidate: Pick<AdvisorCandidate, "symbol" | "name" | "sector" | "status">,
  filter: ShariahFilter,
): boolean {
  const symbol = candidate.symbol.trim().toUpperCase();
  const name = candidate.name ?? "";
  if (!/^\d{4}$/.test(symbol)) return false;
  if (isFundName(name)) return false;
  if (isBlockedSymbol(symbol, candidate.status, name)) return false;
  if (isDebtInstrument(symbol, name, candidate.sector)) return false;
  if (!passesShariahFilter(symbol, filter)) return false;
  return true;
}

export function suggestedProfitPercent(buy: number, target: number): number {
  if (!(buy > 0) || !(target > buy)) return 0;
  return Math.round(((target - buy) / buy) * 10000) / 100;
}

/** The published target when the trader keeps Rizg's percent; otherwise buy × (1 + custom%). */
export function sellPrice(buy: number, target: number, customPercent: number | null): number {
  if (customPercent == null) return round2(target);
  const next = round2(buy * (1 + customPercent / 100));
  return next > buy ? next : round2(target);
}

export function alertLevels(buy: number, target: number, customPercent: number | null): number[] {
  const suggested = round2(target);
  const custom = sellPrice(buy, target, customPercent);
  if (suggested <= 0 || Math.abs(custom - suggested) / suggested < 0.001) return [suggested];
  return [suggested, custom].sort((left, right) => left - right);
}

export function sellQuantity(qty: number, mode: SellMode, partialQty: number | null): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  const whole = Math.floor(qty);
  if (mode === "full" || whole < 2) return whole;
  const requested = partialQty == null ? Math.floor(whole / 2) : Math.floor(partialQty);
  return Math.min(whole - 1, Math.max(1, requested));
}

export function observeTarget(
  previous: TargetLatch | undefined,
  price: number,
  level: number,
  band = ADVISOR_ALERT_BAND,
): TargetLatch & { fire: boolean } {
  if (!Number.isFinite(price) || !Number.isFinite(level) || level <= 0) {
    return { seen: previous?.seen ?? false, armed: previous?.armed ?? false, fire: false };
  }
  if (!previous?.seen) {
    return { seen: true, armed: price < level, fire: false };
  }
  if (previous.armed && price >= level) {
    return { seen: true, armed: false, fire: true };
  }
  if (!previous.armed && price <= level * (1 - band)) {
    return { seen: true, armed: true, fire: false };
  }
  return { seen: true, armed: previous.armed, fire: false };
}

function floorShares(slice: number, price: number): number {
  if (!(slice > 0) || !(price > 0)) return 0;
  return Math.floor((slice + 1e-6) / price);
}

function diversify(candidates: AdvisorCandidate[], filter: ShariahFilter): AdvisorCandidate[] {
  const best = new Map<string, AdvisorCandidate>();
  for (const candidate of candidates) {
    const symbol = candidate.symbol.trim().toUpperCase();
    const buy = candidate.buy;
    const target = candidate.target;
    const stop = candidate.stop;
    if (!advisorEligible({ ...candidate, symbol }, filter)) continue;
    if (!isValidLongPlan(buy, target, stop)) continue;
    const sector = sectorKey(candidate.sector);
    const current = best.get(sector);
    const reward = (target - buy) / buy;
    const currentReward = current ? (current.target - current.buy) / current.buy : -1;
    const score = Number.isFinite(candidate.score) ? candidate.score : 0;
    const currentScore = current && Number.isFinite(current.score) ? current.score : -1;
    const stronger =
      !current ||
      score > currentScore ||
      (score === currentScore && reward > currentReward) ||
      (score === currentScore && reward === currentReward && symbol.localeCompare(current.symbol) < 0);
    if (!stronger) continue;
    best.set(sector, {
      ...candidate,
      symbol,
      name: candidate.name.trim() || symbol,
      sector,
      score,
      buy,
      target,
      stop,
    });
  }
  return [...best.values()]
    .sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol))
    .slice(0, MAX_ADVISOR_POSITIONS);
}

export function buildAdvisorPlan(candidates: AdvisorCandidate[], capital: number | null, filter: ShariahFilter): AdvisorPlan {
  const pool = diversify(candidates, filter);
  if (pool.length === 0) return { positions: [], eligible: 0, unallocated: 0, reason: "none" };
  if (capital == null || !Number.isFinite(capital) || capital <= 0) {
    return { positions: [], eligible: pool.length, unallocated: 0, reason: "capital" };
  }
  let working = pool.slice();
  while (working.length > 0) {
    const slice = capital / working.length;
    const sized = working.map((item) => ({ item, qty: floorShares(slice, item.buy) }));
    if (sized.every((row) => row.qty >= 1)) {
      const positions = sized.map((row) => ({
        symbol: row.item.symbol,
        name: row.item.name,
        sector: row.item.sector,
        score: row.item.score,
        buy: row.item.buy,
        target: row.item.target,
        stop: row.item.stop,
        qty: row.qty,
        slice: round2(slice),
        suggestedPercent: suggestedProfitPercent(row.item.buy, row.item.target),
      }));
      const spent = positions.reduce((sum, row) => sum + row.qty * row.buy, 0);
      return { positions, eligible: pool.length, unallocated: round2(Math.max(0, capital - spent)), reason: "ok" };
    }
    const blocked = sized
      .filter((row) => row.qty < 1)
      .sort((left, right) => left.item.score - right.item.score || right.item.buy - left.item.buy);
    working = working.filter((item) => item.symbol !== blocked[0]?.item.symbol);
  }
  return { positions: [], eligible: pool.length, unallocated: round2(capital), reason: "small" };
}
