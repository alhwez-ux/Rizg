import { apiFetch } from "@/lib/api";
import { isFundName } from "@/lib/purification";
import { parseQuoteGate, type QuoteGate } from "@/lib/quoteGate";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 20_000;

export type FvgStatus = "entry" | "watch";
export type FvgTargetKind = "prior_high" | "pool" | "session" | "";

export interface FvgRow {
  symbol: string;
  name: string;
  sector: string;
  status: FvgStatus;
  fvgLow: number;
  fvgHigh: number;
  entry: number | null;
  stop: number | null;
  target: number | null;
  targetKind: FvgTargetKind;
  lastPrice: number;
  quoteGate?: QuoteGate | null;
}

export interface FvgRadarResponse {
  success: boolean;
  hint: string;
  scannedAt: string;
  count: number;
  data: FvgRow[];
}

export async function fetchFvgRadar(): Promise<FvgRadarResponse> {
  const response = await apiFetch("/api/v1/fvg-radar/scan", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("تعذر جلب رادار FVG والسيولة");
  return parseFvgRadar(payload);
}

export function parseFvgRadar(payload: unknown): FvgRadarResponse {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is FvgRow => row != null) : [];
  return {
    success: body.success !== false,
    hint: String(body.hint ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    count: data.length,
    data,
  };
}

function parseRow(raw: unknown): FvgRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, null, name)) {
    return null;
  }
  const fvgLow = toFiniteNumber(row.fvg_low);
  const fvgHigh = toFiniteNumber(row.fvg_high);
  const lastPrice = toFiniteNumber(row.last_price);
  if (fvgLow == null || fvgHigh == null || lastPrice == null || fvgHigh <= fvgLow) return null;
  const status: FvgStatus = row.status === "entry" ? "entry" : "watch";
  const entry = toFiniteNumber(row.entry);
  const stop = toFiniteNumber(row.stop);
  if (status === "entry" && (entry == null || stop == null || stop >= entry)) return null;
  return {
    symbol,
    name,
    sector: String(row.sector ?? ""),
    status,
    fvgLow,
    fvgHigh,
    entry: status === "entry" ? entry : null,
    stop: status === "entry" ? stop : null,
    target: toFiniteNumber(row.target),
    targetKind: targetKind(row.target_kind),
    lastPrice,
    quoteGate: parseQuoteGate(row.quote_gate),
  };
}

function targetKind(value: unknown): FvgTargetKind {
  if (value === "prior_high" || value === "pool" || value === "session") return value;
  return "";
}

export interface FvgTargetNotice {
  achieved: boolean;
  stopHit: boolean;
  remaining: number;
  remainingPct: number;
}

/** Display-only read of the price already on the card. Does not recompute target or stop. */
export function fvgTargetNotice(row: Pick<FvgRow, "lastPrice" | "target" | "stop">): FvgTargetNotice | null {
  const target = row.target;
  const price = row.lastPrice;
  if (target == null || !(target > 0) || !(price > 0)) return null;
  const achieved = price >= target;
  const remaining = achieved ? 0 : target - price;
  return {
    achieved,
    stopHit: !achieved && row.stop != null && price <= row.stop,
    remaining,
    remainingPct: achieved ? 0 : (remaining / price) * 100,
  };
}
