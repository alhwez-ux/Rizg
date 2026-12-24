import { liveFeedTurnoverSar } from "@/lib/alertGate";
import { formatCompact } from "@/lib/liquidity";
import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

/** Published total-liquidity line. Above it the tape is إيجابي, below it سلبي. */
export const MARKET_LIQUIDITY_LINE = 4_000_000_000;

export interface LiquidityPrint {
  symbol: string;
  name: string;
  value: number | null;
}

function readPrints(source: unknown[]): LiquidityPrint[] {
  const prints: LiquidityPrint[] = [];
  for (const item of source) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const symbol = String(raw.symbol ?? "").trim().toUpperCase();
    if (!/^\d{4}$/.test(symbol)) continue;
    const session = finite(raw.session_liquidity);
    prints.push({
      symbol,
      name: String(raw.name ?? raw.symbol_name ?? ""),
      value: session != null && session > 0 ? session : finite(raw.value_traded ?? raw.value),
    });
  }
  return prints;
}

export function parseMarketLiquidity(payload: unknown): LiquidityPrint[] {
  const body = payload && typeof payload === "object" ? (payload as { data?: unknown; liquidity?: unknown }) : {};
  const data = Array.isArray(body.data) ? body.data : Array.isArray(payload) ? payload : [];
  const liquidity = Array.isArray(body.liquidity) ? body.liquidity : [];
  const merged = new Map<string, LiquidityPrint>();
  for (const row of readPrints(data)) {
    if (!merged.has(row.symbol)) merged.set(row.symbol, row);
  }
  for (const row of readPrints(liquidity)) {
    const prior = merged.get(row.symbol);
    if (!prior) {
      merged.set(row.symbol, row);
      continue;
    }
    const priorValue = prior.value != null && prior.value > 0 ? prior.value : 0;
    const nextValue = row.value != null && row.value > 0 ? row.value : 0;
    if (nextValue > priorValue) {
      merged.set(row.symbol, { symbol: row.symbol, name: prior.name || row.name, value: nextValue });
    }
  }
  return [...merged.values()];
}

/** Number and unit stay apart so Arabic reads «626.77 مليون ريال», not a reversed mix. */
export function formatLiquidityAmount(total: number): { amount: string; unit: string } | null {
  if (!(total > 0) || !Number.isFinite(total)) return null;
  if (total >= 1_000_000_000) return { amount: formatCompact(total / 1_000_000_000), unit: "مليار ريال" };
  if (total >= 1_000_000) return { amount: formatCompact(total / 1_000_000), unit: "مليون ريال" };
  return { amount: formatCompact(total), unit: "ريال" };
}

/** Stock-sum fallback. Unlisted names, funds, and debt stay out. Prohibited equities stay in because the 4-billion line is the published session. */
export function sumFullSessionLiquidity(rows: LiquidityPrint[]): number {
  const seen = new Set<string>();
  let total = 0;
  for (const row of rows) {
    const symbol = row.symbol.trim().toUpperCase();
    if (seen.has(symbol) || isUnlistedSymbol(symbol) || isDebtInstrument(symbol, row.name) || isFundName(row.name)) continue;
    if (row.value == null || !(row.value > 0)) continue;
    seen.add(symbol);
    total += row.value;
  }
  return Math.round(total * 100) / 100;
}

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

/** The market summary publishes session turnover on `value`. Share volume is a different field. */
export function turnoverFromMarketSummary(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const value = finite((payload as { value?: unknown }).value);
  if (value == null || value < 1_000_000) return null;
  return value;
}

/** Published قيمة التداول for the whole session. A missing print falls back to the stock sum. */
export function publishedSessionTurnover(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const value = finite((payload as { session_turnover?: unknown }).session_turnover);
  if (value == null || !(value > 0)) return null;
  return value;
}

export function displaySessionLiquidity(payload: unknown): number {
  const published = publishedSessionTurnover(payload);
  if (published != null) return published;
  return sumFullSessionLiquidity(parseMarketLiquidity(payload));
}

/** Prefer the published session value. The stock sum is only the fallback when that print is missing. */
export async function loadDisplayedLiquidity(marketPayload: unknown): Promise<number> {
  if (typeof fetch === "function") {
    try {
      const bridge = await fetch("/api/live-feed", { cache: "no-store", credentials: "include" });
      if (bridge.ok) {
        const live = liveFeedTurnoverSar((await bridge.json().catch(() => null)) as Parameters<typeof liveFeedTurnoverSar>[0]);
        if (live != null) return live;
      }
    } catch {
      /* the published session print remains the fallback */
    }
  }
  const published = publishedSessionTurnover(marketPayload);
  if (published != null) return published;
  if (typeof fetch === "function") {
    try {
      const response = await fetch("/api/session-turnover");
      if (response.ok) {
        const body = (await response.json()) as unknown;
        const value = publishedSessionTurnover(body);
        if (value != null) return value;
      }
    } catch {
      /* keep the stock-sum fallback */
    }
  }
  return displaySessionLiquidity(marketPayload ?? {});
}

/**
 * The line is a full-session total. With `now` inside the session (10:00–15:10 Riyadh, Sun–Thu)
 * a running total is judged against the elapsed share of the line.
 */
export function marketLiquidityLabel(total: number, now?: Date): "إيجابي" | "سلبي" | "" {
  if (!(total > 0) || !Number.isFinite(total)) return "";
  const line = MARKET_LIQUIDITY_LINE * (now ? sessionFraction(now) : 1);
  if (total > line) return "إيجابي";
  if (total < line) return "سلبي";
  return "";
}

export function sessionFraction(now: Date): number {
  const riyadh = new Date(now.getTime() + 3 * 3_600_000);
  const weekday = riyadh.getUTCDay();
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  if (weekday === 5 || weekday === 6 || minutes < 600 || minutes >= 910) return 1;
  return Math.min(1, Math.max(0.05, (minutes - 600) / 310));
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
