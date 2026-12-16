import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

/** Published total-liquidity line. Above it the tape is إيجابي, below it سلبي. */
export const MARKET_LIQUIDITY_LINE = 4_000_000_000;

export interface LiquidityPrint {
  symbol: string;
  name: string;
  value: number | null;
}

export function parseMarketLiquidity(payload: unknown): LiquidityPrint[] {
  const body = payload && typeof payload === "object" ? (payload as { data?: unknown }) : {};
  const data = Array.isArray(body.data) ? body.data : Array.isArray(payload) ? payload : [];
  const prints: LiquidityPrint[] = [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const symbol = String(raw.symbol ?? "").trim().toUpperCase();
    if (!/^\d{4}$/.test(symbol)) continue;
    prints.push({
      symbol,
      name: String(raw.name ?? raw.symbol_name ?? ""),
      value: finite(raw.value_traded ?? raw.value),
    });
  }
  return prints;
}

/** One print per symbol. Prohibited, unlisted, funds, and debt stay out. */
export function sumMarketLiquidity(rows: LiquidityPrint[], filter: ShariahFilter): number {
  const seen = new Set<string>();
  let total = 0;
  for (const row of rows) {
    const symbol = row.symbol.trim().toUpperCase();
    if (seen.has(symbol) || !allowed(symbol, row.name, filter)) continue;
    if (row.value == null || !(row.value > 0)) continue;
    seen.add(symbol);
    total += row.value;
  }
  return Math.round(total * 100) / 100;
}

export function marketLiquidityLabel(total: number): "إيجابي" | "سلبي" | "" {
  if (!(total > 0) || !Number.isFinite(total)) return "";
  if (total > MARKET_LIQUIDITY_LINE) return "إيجابي";
  if (total < MARKET_LIQUIDITY_LINE) return "سلبي";
  return "";
}

function allowed(symbol: string, name: string, filter: ShariahFilter): boolean {
  if (!passesShariahFilter(symbol, filter)) return false;
  if (isUnlistedSymbol(symbol) || isBlockedSymbol(symbol, null, name) || isDebtInstrument(symbol, name) || isFundName(name)) return false;
  return true;
}

function finite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
