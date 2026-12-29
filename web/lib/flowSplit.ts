import { apiFetch } from "@/lib/api";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import {
  canonicalCloseFields,
  quoteDisplayReady,
  type CanonicalQuote,
  type QuoteSessionStore,
} from "@/lib/quoteSession";
import { isBlockedSymbol, isDebtInstrument, isExchangeFund, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { isFundName } from "@/lib/purification";
import { activeSessionDate } from "@/lib/liquidityGuard";

export const FLOW_INFLOW_MIN = 1_000_000;
export const FLOW_RVOL_MIN = 1.5;
export const FLOW_BUY_SHARE_MIN = 0.55;

export type FlowSplitKind = "reactive" | "accumulation" | "outflow";

export interface FlowCandidate {
  symbol: string;
  name: string;
  netFlow?: number | null;
  inflow?: number | null;
  outflow?: number | null;
  rvol?: number | null;
  buyShare?: number | null;
  capturedBuy?: boolean;
  capturedSell?: boolean;
  expectedOpen?: number | null;
  prevClose?: number | null;
}

export interface TapeFlow {
  symbol: string;
  lastPrice: number | null;
  netFlow: number | null;
  quoteMode: string | null;
  sessionDate: string | null;
  staleTape: boolean;
}

export interface FlowSplitRow {
  symbol: string;
  name: string;
  price: number | null;
  changePct: number | null;
  open: number | null;
  high: number | null;
  netFlow: number | null;
  rvol: number | null;
  kind: FlowSplitKind;
  flippedOut: boolean;
  breakoutLevel: number | null;
  unsynced: boolean;
  outOfBand: boolean;
}

function finite(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function positive(value: unknown): number | null {
  const parsed = finite(value);
  return parsed != null && parsed > 0 ? parsed : null;
}

function pricesDisagree(left: number, right: number): boolean {
  const gap = Math.abs(left - right);
  return gap >= 0.015 || gap / Math.max(left, right) >= 0.004;
}

function tapeSessionDate(row: Record<string, unknown>): string | null {
  const raw = String(row.session_date ?? row.read_date ?? row.sessionDate ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

function tapeIsStale(quoteMode: string | null, sessionDate: string | null, now: Date = new Date()): boolean {
  if (quoteMode === "last_close") return true;
  const active = activeSessionDate(now);
  return Boolean(sessionDate && sessionDate < active);
}

function tapeSameSession(tape: TapeFlow | undefined, quote: CanonicalQuote | null | undefined): boolean {
  if (!tape || tape.staleTape) return false;
  if (tape.sessionDate && quote?.sessionDate && tape.sessionDate !== quote.sessionDate) return false;
  if (quote?.sessionDate && tape.sessionDate && tape.sessionDate < quote.sessionDate) return false;
  return true;
}

export function allowedFlowSymbol(symbol: string, name: string, filter: ShariahFilter): boolean {
  const ticker = symbol.trim().toUpperCase();
  if (!/^[1-8]\d{3}$/.test(ticker)) return false;
  if (isBlockedSymbol(ticker, null, name) || isDebtInstrument(ticker, name) || isExchangeFund(ticker, name) || isFundName(name)) {
    return false;
  }
  return passesShariahFilter(ticker, filter);
}

export function parseTapeFlow(payload: unknown): Map<string, TapeFlow> {
  const body = payload && typeof payload === "object" ? (payload as { data?: unknown }) : {};
  const rows = Array.isArray(body.data) ? body.data : [];
  const map = new Map<string, TapeFlow>();
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const symbol = String(row.symbol ?? "").trim().toUpperCase();
    if (!/^\d{4}$/.test(symbol)) continue;
    const quoteMode = String(row.quote_mode ?? "").trim() || null;
    const sessionDate = tapeSessionDate(row);
    map.set(symbol, {
      symbol,
      lastPrice: positive(row.last_price ?? row.price),
      netFlow: finite(row.net_flow),
      quoteMode,
      sessionDate,
      staleTape: tapeIsStale(quoteMode, sessionDate),
    });
  }
  return map;
}

export async function fetchTapeFlow(): Promise<Map<string, TapeFlow>> {
  try {
    const response = await apiFetch("/api/v1/tickchart/tape", { timeoutMs: 20_000 });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) return new Map();
    return parseTapeFlow(payload);
  } catch {
    return new Map();
  }
}

function elevatedInflow(candidate: FlowCandidate, netFlow: number | null): boolean {
  if (netFlow != null && netFlow >= FLOW_INFLOW_MIN) return true;
  if (candidate.inflow != null && candidate.inflow >= FLOW_INFLOW_MIN) return true;
  if (candidate.rvol != null && candidate.rvol >= FLOW_RVOL_MIN) return true;
  if (candidate.buyShare != null && candidate.buyShare >= FLOW_BUY_SHARE_MIN) return true;
  return Boolean(candidate.capturedBuy);
}

function outflowNow(candidate: FlowCandidate, netFlow: number | null): boolean {
  if (netFlow != null && netFlow < 0) return true;
  if (candidate.outflow != null && candidate.inflow != null && candidate.outflow > candidate.inflow && candidate.outflow > 0) {
    return true;
  }
  if (candidate.buyShare != null && candidate.buyShare < 0.45) return true;
  return Boolean(candidate.capturedSell) && !candidate.capturedBuy;
}

function holdingAboveOpen(price: number | null, open: number | null, changePct: number | null): boolean {
  if (price == null || open == null) return false;
  if (price < open) return false;
  return changePct == null || changePct >= 0;
}

function breakoutLevel(price: number | null, open: number | null, high: number | null, expectedOpen: number | null): number | null {
  if (price != null && open != null && price < open) return open;
  if (price != null && high != null && price < high) return high;
  return expectedOpen ?? open ?? high;
}

export function classifyFlowSplit(
  candidate: FlowCandidate,
  quote: CanonicalQuote | null | undefined,
  tape: TapeFlow | undefined,
  wasReactive: boolean,
): FlowSplitRow | null {
  const symbol = candidate.symbol.trim().toUpperCase();
  const name = displayCompanyTitle(symbol, candidate.name) || candidate.name || symbol;
  const ready = quoteDisplayReady(quote);
  const fields = canonicalCloseFields(ready ? quote : null);
  const price = fields.price ?? positive(candidate.expectedOpen);
  const open = fields.open ?? positive(candidate.prevClose);
  const high = ready && quote ? quote.high : null;
  const changePct = fields.changePct;
  const tapePrice = tape?.lastPrice ?? null;
  const sameSessionTape = tapeSameSession(tape, ready ? quote : null);
  const unsynced = Boolean(sameSessionTape && fields.price != null && tapePrice != null && pricesDisagree(fields.price, tapePrice));
  const netFlow = sameSessionTape && !unsynced && tape?.netFlow != null ? tape.netFlow : candidate.netFlow ?? null;
  const rvol = candidate.rvol ?? null;
  const flippedOut = wasReactive && outflowNow(candidate, netFlow);
  const inflow = elevatedInflow(candidate, netFlow);
  const aboveOpen = holdingAboveOpen(fields.price, fields.open, changePct);
  const preopenHold =
    !ready &&
    candidate.expectedOpen != null &&
    candidate.prevClose != null &&
    candidate.expectedOpen >= candidate.prevClose &&
    (candidate.buyShare == null || candidate.buyShare >= FLOW_BUY_SHARE_MIN);

  let kind: FlowSplitKind | null = null;
  if (flippedOut || (outflowNow(candidate, netFlow) && !inflow)) kind = "outflow";
  else if (inflow && !unsynced && !fields.outOfBand && (aboveOpen || preopenHold)) kind = "reactive";
  else if (inflow) kind = "accumulation";
  else if (outflowNow(candidate, netFlow)) kind = "outflow";
  if (!kind) return null;

  return {
    symbol,
    name,
    price,
    changePct,
    open,
    high,
    netFlow,
    rvol,
    kind: flippedOut ? "reactive" : kind,
    flippedOut,
    breakoutLevel: breakoutLevel(fields.price, fields.open, high, positive(candidate.expectedOpen)),
    unsynced,
    outOfBand: fields.outOfBand,
  };
}

export function buildFlowSplitRows(
  candidates: FlowCandidate[],
  session: QuoteSessionStore,
  tape: Map<string, TapeFlow>,
  filter: ShariahFilter,
  priorReactive: ReadonlySet<string>,
): FlowSplitRow[] {
  const seen = new Set<string>();
  const rows: FlowSplitRow[] = [];
  for (const candidate of candidates) {
    const symbol = candidate.symbol.trim().toUpperCase();
    if (!symbol || seen.has(symbol) || !allowedFlowSymbol(symbol, candidate.name, filter)) continue;
    seen.add(symbol);
    const row = classifyFlowSplit(
      { ...candidate, symbol },
      session.quoteMap.get(symbol),
      tape.get(symbol),
      priorReactive.has(symbol),
    );
    if (row) rows.push(row);
  }
  return rows.sort((left, right) => {
    const flow = Math.abs(right.netFlow ?? 0) - Math.abs(left.netFlow ?? 0);
    if (flow !== 0) return flow;
    return left.symbol.localeCompare(right.symbol, "en");
  });
}
