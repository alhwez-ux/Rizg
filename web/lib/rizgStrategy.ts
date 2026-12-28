import type { AmdRow } from "@/lib/amdRadar";
import type { BosRow } from "@/lib/bosQuality";
import { priceChasedEntry } from "@/lib/entryReadyGate";
import type { FvgRow } from "@/lib/fvgRadar";
import { companyIdentity } from "@/lib/listedCompanies";
import { isFundName } from "@/lib/purification";
import type { QuoteGate } from "@/lib/quoteGate";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

/** The published 52-week upward swing the strategy is calibrated on. */
export const RIZG_SWING_REFERENCE = {
  low: 1.62,
  high: 2.72,
  range: 1.1,
  movePct: 67.9,
  fib382: 2.3,
  fib500: 2.17,
  fib618: 2.04,
  ext1272: 3.02,
  ext1618: 3.4,
} as const;

export interface SwingFramework {
  low: number;
  high: number;
  range: number;
  movePct: number;
  fib382: number;
  fib500: number;
  fib618: number;
  ext1272: number;
  ext1618: number;
}

export interface LiquidityPrint {
  value: number | null;
  inflow: number | null;
  outflow: number | null;
}

export interface StrategyRow {
  symbol: string;
  name: string;
  price: number;
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  fib: "38.2%" | "50%" | "61.8%";
  confirm: string;
  liquidity: "strong" | "pending";
  note: string;
  quoteGate?: QuoteGate | null;
  stale?: boolean;
}

export interface StrategySources {
  bos: BosRow[];
  fvg: FvgRow[];
  amd: AmdRow[];
  liquidity?: ReadonlyMap<string, LiquidityPrint>;
  shariahFilter?: ShariahFilter;
  snapshotAsOf?: string | null;
}

/** Snapshot older than this is treated as hours-stale. */
export const STRATEGY_STALE_MS = 3 * 60 * 60 * 1000;

export function strategyCompanyName(symbol: string, name?: string | null): string {
  return companyIdentity(symbol, name).name;
}

export function strategySnapshotAgeMs(asOf: string | null | undefined, now = Date.now()): number | null {
  if (!asOf) return null;
  const at = Date.parse(asOf);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, now - at);
}

export function strategySnapshotStale(asOf: string | null | undefined, now = Date.now()): boolean {
  const age = strategySnapshotAgeMs(asOf, now);
  return age != null && age >= STRATEGY_STALE_MS;
}

export function strategyQuoteStale(gate: QuoteGate | null | undefined): boolean {
  if (!gate) return false;
  if (gate.alert_suppressed_reason === "FEED_STALE") return true;
  return gate.age_sec != null && gate.age_sec * 1000 >= STRATEGY_STALE_MS;
}

/** Same retracement and extension ratios as the 1.62 → 2.72 reference swing. */
export function swingFramework(low: number, high: number): SwingFramework | null {
  if (!(high > low) || !(low > 0)) return null;
  const range = high - low;
  return {
    low: round2(low),
    high: round2(high),
    range: round2(range),
    movePct: round2((range / low) * 100),
    fib382: round2(high - range * 0.382),
    fib500: round2(high - range * 0.5),
    fib618: round2(high - range * 0.618),
    ext1272: round2(high + range * 0.272),
    ext1618: round2(high + range * 0.618),
  };
}

/**
 * Keep a name when liquidity is missing or still participating.
 * A tape that only shows outflow, with no traded value and no inflow, stays out.
 */
export function liquidityKeeps(print: LiquidityPrint | undefined): boolean {
  if (!print) return true;
  const value = print.value;
  const inflow = print.inflow;
  const outflow = print.outflow;
  if (value == null && inflow == null && outflow == null) return true;
  if ((value ?? 0) > 0 || (inflow ?? 0) > 0) return true;
  if ((outflow ?? 0) > 0) return false;
  return true;
}

/** Paper buy price for an entry signal: the published سعر الدخول, not the last print. */
export function strategyEntryBuy(row: Pick<StrategyRow, "symbol" | "name" | "entry" | "target1" | "stop">): {
  symbol: string;
  name: string;
  price: number;
  targetPrice: number;
  stopPrice: number;
} | null {
  if (!(row.entry > 0)) return null;
  return {
    symbol: row.symbol,
    name: row.name,
    price: row.entry,
    targetPrice: row.target1,
    stopPrice: row.stop,
  };
}

export function strategyPriceTone(row: Pick<StrategyRow, "price" | "entry" | "target1">): "entry" | "sell" | null {
  if (!(row.price > 0) || !(row.entry > 0)) return null;
  if (row.target1 > 0 && row.price >= row.target1) return "sell";
  return row.price >= row.entry && !priceChasedEntry(row.price, row.entry) ? "entry" : null;
}

export function buildStrategyRows(sources: StrategySources): StrategyRow[] {
  const fvg = new Map(sources.fvg.map((row) => [row.symbol, row]));
  const amd = new Map(sources.amd.map((row) => [row.symbol, row]));
  const used = new Set<string>();
  const rows: StrategyRow[] = [];
  const filter = sources.shariahFilter ?? "all";
  const snapshotStale = strategySnapshotStale(sources.snapshotAsOf);

  for (const row of sources.bos) {
    if (row.direction !== "bullish" || !allowed(row.symbol, row.name, filter)) continue;
    const frame = swingFramework(row.sweep, Math.max(row.bos, row.bosClose));
    const built = frame
      ? planRow(row.symbol, row.name, row.lastPrice, frame, row.sweep, confirmLabel(true, fvg.has(row.symbol), false), row.quoteGate, snapshotStale)
      : null;
    if (!built || !acceptLiquidity(sources.liquidity, row.symbol, built)) continue;
    rows.push(built);
    used.add(row.symbol);
  }

  for (const row of sources.amd) {
    if (used.has(row.symbol) || !allowed(row.symbol, row.name, filter)) continue;
    const low = Math.min(row.rangeLow, row.sweep);
    const frame = swingFramework(low, row.rangeHigh);
    const built = frame ? planRow(row.symbol, row.name, row.lastPrice, frame, row.sweep, "سحب + AMD", row.quoteGate, snapshotStale) : null;
    if (!built || !acceptLiquidity(sources.liquidity, row.symbol, built)) continue;
    rows.push(built);
    used.add(row.symbol);
  }

  for (const row of sources.fvg) {
    if (used.has(row.symbol) || !allowed(row.symbol, row.name, filter)) continue;
    const low = row.stop != null && row.stop < row.fvgLow ? row.stop : row.fvgLow;
    const high = Math.max(row.fvgHigh, row.target ?? 0, row.lastPrice);
    const frame = swingFramework(low, high);
    const built = frame ? planRow(row.symbol, row.name, row.lastPrice, frame, low, "FVG", row.quoteGate, snapshotStale) : null;
    if (!built || !acceptLiquidity(sources.liquidity, row.symbol, built)) continue;
    rows.push(built);
  }

  return rows;
}

export function parseLiquidityBook(payload: unknown): Map<string, LiquidityPrint> {
  const book = new Map<string, LiquidityPrint>();
  const body = payload && typeof payload === "object" ? (payload as { data?: unknown }) : {};
  const data = Array.isArray(body.data) ? body.data : Array.isArray(payload) ? payload : [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const symbol = String(raw.symbol ?? "").trim().toUpperCase();
    if (!/^\d{4}$/.test(symbol)) continue;
    book.set(symbol, {
      value: finiteOrNull(raw.value_traded ?? raw.value),
      inflow: finiteOrNull(raw.inflow),
      outflow: finiteOrNull(raw.outflow),
    });
  }
  return book;
}

function acceptLiquidity(book: StrategySources["liquidity"], symbol: string, row: StrategyRow): boolean {
  const print = book?.get(symbol);
  if (!liquidityKeeps(print)) return false;
  row.liquidity = print && ((print.value ?? 0) > 0 || (print.inflow ?? 0) > 0) ? "strong" : "pending";
  row.note = strategyNote(row);
  return true;
}

/** Display plan for one measured swing. The retracement ratios stay the reference ones. */
export function planSwing(
  symbol: string,
  name: string,
  price: number,
  low: number,
  high: number,
  confirm: string,
): StrategyRow | null {
  const frame = swingFramework(low, high);
  if (!frame) return null;
  return planRow(symbol, name, price, frame, low, confirm);
}

function planRow(
  symbol: string,
  name: string,
  price: number,
  frame: SwingFramework,
  sweep: number,
  confirm: string,
  quoteGate?: QuoteGate | null,
  snapshotStale = false,
): StrategyRow | null {
  if (!(price > 0)) return null;
  const fibs: { fib: StrategyRow["fib"]; price: number }[] = [
    { fib: "38.2%", price: frame.fib382 },
    { fib: "50%", price: frame.fib500 },
    { fib: "61.8%", price: frame.fib618 },
  ];
  let chosen = fibs[0];
  if (!chosen) return null;
  for (const level of fibs) {
    if (Math.abs(level.price - price) < Math.abs(chosen.price - price)) chosen = level;
  }
  const stop = round2(Math.min(frame.low, sweep));
  if (!(chosen.price > stop) || !(frame.ext1272 > chosen.price) || !(frame.ext1618 > frame.ext1272)) return null;
  const stale = snapshotStale || strategyQuoteStale(quoteGate);
  const row: StrategyRow = {
    symbol,
    name: strategyCompanyName(symbol, name),
    price,
    entry: chosen.price,
    stop,
    target1: frame.ext1272,
    target2: frame.ext1618,
    fib: chosen.fib,
    confirm,
    liquidity: "pending",
    note: "",
    quoteGate: quoteGate ?? null,
    stale,
  };
  row.note = strategyNote(row);
  return row;
}

function strategyNote(row: StrategyRow): string {
  const state =
    row.price >= row.target2 ? "تحقق الهدف 2" : row.price >= row.target1 ? "تحقق الهدف 1" : row.price <= row.stop ? "تحت الوقف" : row.fib;
  const flow = row.liquidity === "strong" ? "سيولة قوية" : "بانتظار السيولة";
  const stale = row.stale ? " · لقطة قديمة" : "";
  return `${state} · ${row.confirm} · ${flow}${stale}`;
}

function confirmLabel(bos: boolean, fvg: boolean, amd: boolean): string {
  if (bos && fvg) return "سحب + BOS + FVG";
  if (bos) return "سحب + BOS";
  if (amd) return "سحب + AMD";
  return "FVG";
}

function allowed(symbol: string, name: string, filter: ShariahFilter = "all"): boolean {
  const resolved = strategyCompanyName(symbol, name);
  if (isUnlistedSymbol(symbol) || isBlockedSymbol(symbol, null, resolved) || isDebtInstrument(symbol, resolved) || isFundName(resolved)) {
    return false;
  }
  if (!passesShariahFilter(symbol, filter)) return false;
  return /^[1-8]\d{3}$/.test(symbol);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function finiteOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
