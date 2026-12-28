import {
  GATE_ESTIMATE,
  evaluateReadyGate,
  livePriceAtEntry,
  priceChasedEntry,
  readyGateReason,
  type ReadyGateBook,
} from "@/lib/entryReadyGate";
import { TASI_MARKET } from "@/lib/marketData";
import type { RankingRow } from "@/lib/rankingMatrix";
import { planSwing, strategyCompanyName, type LiquidityPrint, type StrategyRow } from "@/lib/rizgStrategy";
import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter } from "@/lib/shariah";

export type EarningsFilter = "all" | "ready" | "near";
export type EntryPhase = "ready" | "near" | "other";

/** A print still under the entry, and within this share of it, is approaching. */
export const NEAR_ENTRY = 0.05;

export interface EarningsPrint {
  symbol: string;
  name: string;
  profitGrowth: number | null;
  netIncome: number | null;
  dividendYield: number | null;
  roe: number | null;
  category: string;
  price: number | null;
  high: number | null;
  low: number | null;
}

export interface EarningsRow extends StrategyRow {
  phase: EntryPhase;
  gateReason: string;
}

export function entryPhase(row: Pick<StrategyRow, "price" | "entry" | "stop" | "target1">): EntryPhase {
  if (!(row.price > 0) || !(row.entry > 0)) return "other";
  if (row.target1 > 0 && row.price >= row.target1) return "other";
  if (row.price >= row.entry) return priceChasedEntry(row.price, row.entry) ? "other" : "ready";
  if (!(row.price > row.stop)) return "other";
  if ((row.entry - row.price) / row.entry <= NEAR_ENTRY) return "near";
  return "other";
}

export function matchesEntryFilter(phase: EntryPhase, filter: EarningsFilter): boolean {
  if (filter === "all") return true;
  return phase === filter;
}

/** Display label only. The phase bands and the swing prices stay as published. */
export function entryStatusLabel(
  row: Pick<StrategyRow, "price" | "entry" | "stop" | "target1"> & { phase: EntryPhase },
): string {
  if (row.phase === "ready") return "جاهزة للدخول";
  if (row.stop > 0 && row.price <= row.stop) return "تحت الوقف";
  if (row.target1 > 0 && row.price >= row.target1) return "تحقق الهدف";
  if (priceChasedEntry(row.price, row.entry)) return "ابتعد عن الدخول · لا مطاردة";
  if (row.entry > 0 && row.price < row.entry && !livePriceAtEntry(row.price, row.entry) && row.price > row.stop) {
    return "دون الدخول · بانتظار الثبات";
  }
  if (row.phase === "near") return "قريبة من الدخول";
  return "";
}

/** Notable profit growth, a strong published category, or a dividend with positive equity return. */
export function notableEarnings(row: Pick<EarningsPrint, "profitGrowth" | "netIncome" | "dividendYield" | "roe" | "category">): boolean {
  const income = finite(row.netIncome);
  if (income != null && income <= 0) return false;
  const growth = finite(row.profitGrowth);
  const gift = finite(row.dividendYield);
  const roe = finite(row.roe);
  const category = row.category ?? "";
  const fortress = category.includes("قلاع") || category.includes("واعدة");
  if (growth != null && growth >= 8) return true;
  if (fortress && (growth == null || growth > 0)) return true;
  if (growth != null && growth > 0 && (roe == null || roe > 0)) return true;
  if (gift != null && gift >= 2 && roe != null && roe > 0 && (growth == null || growth > 0)) return true;
  return false;
}

export function mergeEarningsPrints(ranks: RankingRow[]): EarningsPrint[] {
  const snapshot = new Map(TASI_MARKET.map((row) => [row.symbol, row]));
  const seen = new Set<string>();
  const prints: EarningsPrint[] = [];
  for (const rank of ranks) {
    const symbol = rank.symbol.trim().toUpperCase();
    if (!symbol || seen.has(symbol)) continue;
    seen.add(symbol);
    const prior = snapshot.get(symbol);
    prints.push({
      symbol,
      name: strategyCompanyName(symbol, rank.name || prior?.name || symbol),
      profitGrowth: firstNumber(rank.profit_growth, prior?.profit_growth),
      netIncome: firstNumber(rank.net_income, prior?.net_income),
      dividendYield: firstNumber(rank.dividend_yield, prior?.dividend_yield),
      roe: firstNumber(rank.roe, prior?.roe),
      category: rank.category || "",
      price: firstNumber(rank.last_price, prior?.close),
      // The snapshot range belongs to the snapshot close; never pair it with a newer price.
      high: finite(rank.last_price) == null ? prior?.high ?? null : null,
      low: finite(rank.last_price) == null ? prior?.low ?? null : null,
    });
  }
  for (const prior of TASI_MARKET) {
    if (seen.has(prior.symbol)) continue;
    prints.push({
      symbol: prior.symbol,
      name: strategyCompanyName(prior.symbol, prior.name),
      profitGrowth: prior.profit_growth,
      netIncome: prior.net_income,
      dividendYield: prior.dividend_yield,
      roe: prior.roe,
      category: "",
      price: prior.close,
      high: prior.high,
      low: prior.low,
    });
  }
  return prints;
}

export function buildEarningsDiscovery(
  plans: StrategyRow[],
  prints: EarningsPrint[],
  liquidity?: ReadonlyMap<string, LiquidityPrint>,
  gates?: ReadyGateBook,
): EarningsRow[] {
  const bySymbol = new Map(plans.map((row) => [row.symbol, row]));
  const rows: EarningsRow[] = [];
  for (const print of prints) {
    if (!notableEarnings(print) || !allowed(print.symbol, print.name)) continue;
    const existing = bySymbol.get(print.symbol);
    const plan = existing ?? swingFromPrint(print, liquidity);
    if (!plan) continue;
    const gate = evaluateReadyGate(plan, gates, liquidity);
    const priced = { ...plan, price: gate.livePrice };
    const band = entryPhase(priced);
    const phase = confirmedPhase(priced, band, gate);
    rows.push({
      ...priced,
      phase,
      gateReason:
        phase === "ready"
          ? gate.estimate
            ? GATE_ESTIMATE
            : ""
          : readyGateReason(gate.estimate ? [...gate.reasons, GATE_ESTIMATE] : gate.reasons),
      note: earningsNote(print, priced),
    });
  }
  return rows;
}

function confirmedPhase(
  row: Pick<StrategyRow, "price" | "entry" | "target1">,
  band: EntryPhase,
  gate: { ok: boolean; invalidated: boolean },
): EntryPhase {
  if (gate.invalidated) return "other";
  if (row.target1 > 0 && row.price >= row.target1) return "other";
  if (livePriceAtEntry(row.price, row.entry)) return gate.ok ? "ready" : "other";
  return band;
}

function swingFromPrint(print: EarningsPrint, liquidity: ReadonlyMap<string, LiquidityPrint> | undefined): StrategyRow | null {
  const low = print.low;
  const high = print.high;
  const price = print.price;
  if (low == null || high == null || price == null) return null;
  if (!(high > low) || !(low > 0) || (high - low) / low < 0.01) return null;
  const tape = liquidity?.get(print.symbol);
  if (tape && ((tape.value ?? 0) <= 0 && (tape.inflow ?? 0) <= 0 && (tape.outflow ?? 0) > 0)) return null;
  return planSwing(print.symbol, strategyCompanyName(print.symbol, print.name), price, low, high, "أرباح وامتداد");
}

function earningsNote(print: EarningsPrint, plan: StrategyRow): string {
  const bits: string[] = [];
  if (print.profitGrowth != null && Number.isFinite(print.profitGrowth)) bits.push(`نمو ${print.profitGrowth.toFixed(1)}%`);
  if (print.dividendYield != null && print.dividendYield > 0) bits.push(`عطاء ${print.dividendYield.toFixed(1)}%`);
  if (!bits.length && print.category) bits.push(print.category.replace(/[🏰📈⚖️⚠️]/gu, "").trim());
  bits.push(plan.confirm);
  return bits.join(" · ");
}

function allowed(symbol: string, name: string): boolean {
  const resolved = strategyCompanyName(symbol, name);
  if (isUnlistedSymbol(symbol) || isBlockedSymbol(symbol, null, resolved) || isDebtInstrument(symbol, resolved) || isFundName(resolved)) {
    return false;
  }
  if (!passesShariahFilter(symbol, "all")) return false;
  return /^[1-8]\d{3}$/.test(symbol);
}

function finite(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

function firstNumber(primary: number | null | undefined, fallback: number | null | undefined): number | null {
  return finite(primary) ?? finite(fallback);
}
