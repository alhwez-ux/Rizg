import { apiFetch } from "@/lib/api";
import { isFundName } from "@/lib/purification";
import { parseQuoteGate, type QuoteGate } from "@/lib/quoteGate";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 20_000;

export type AmdStatus = "entry" | "watch";
export type AmdTargetKind = "range" | "liquidity" | "rr" | "";

export interface AmdRow {
  symbol: string;
  name: string;
  sector: string;
  status: AmdStatus;
  rangeLow: number;
  rangeHigh: number;
  sweep: number;
  bms: number;
  fvgLow: number;
  fvgHigh: number;
  entry: number | null;
  stop: number | null;
  target: number | null;
  targetKind: AmdTargetKind;
  rr: number | null;
  lastPrice: number;
  quoteGate?: QuoteGate | null;
}

export interface AmdRadarResponse {
  success: boolean;
  hint: string;
  scannedAt: string;
  count: number;
  data: AmdRow[];
}

export interface AmdTargetNotice {
  achieved: boolean;
  stopHit: boolean;
  remaining: number;
  remainingPct: number;
}

export async function fetchAmdRadar(): Promise<AmdRadarResponse> {
  const response = await apiFetch("/api/v1/amd-radar/scan", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("تعذر جلب نموذج AMD");
  return parseAmdRadar(payload);
}

export function parseAmdRadar(payload: unknown): AmdRadarResponse {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is AmdRow => row != null) : [];
  return {
    success: body.success !== false,
    hint: String(body.hint ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    count: data.length,
    data,
  };
}

/** Display-only read of the price already on the card. Does not recompute the AMD levels. */
export function amdTargetNotice(row: Pick<AmdRow, "lastPrice" | "target" | "stop">): AmdTargetNotice | null {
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

function parseRow(raw: unknown): AmdRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, null, name)) {
    return null;
  }
  const rangeLow = toFiniteNumber(row.range_low);
  const rangeHigh = toFiniteNumber(row.range_high);
  const sweep = toFiniteNumber(row.sweep);
  const bms = toFiniteNumber(row.bms);
  const fvgLow = toFiniteNumber(row.fvg_low);
  const fvgHigh = toFiniteNumber(row.fvg_high);
  const lastPrice = toFiniteNumber(row.last_price);
  if (
    rangeLow == null ||
    rangeHigh == null ||
    sweep == null ||
    bms == null ||
    fvgLow == null ||
    fvgHigh == null ||
    lastPrice == null ||
    rangeHigh <= rangeLow ||
    fvgHigh <= fvgLow
  ) {
    return null;
  }
  const status: AmdStatus = row.status === "entry" ? "entry" : "watch";
  const entry = toFiniteNumber(row.entry);
  const stop = toFiniteNumber(row.stop);
  if (status === "entry" && (entry == null || stop == null || stop >= entry)) return null;
  const kind = row.target_kind;
  const targetKind: AmdTargetKind = kind === "range" || kind === "liquidity" || kind === "rr" ? kind : "";
  const rr = toFiniteNumber(row.rr);
  return {
    symbol,
    name,
    sector: String(row.sector ?? ""),
    status,
    rangeLow,
    rangeHigh,
    sweep,
    bms,
    fvgLow,
    fvgHigh,
    entry: status === "entry" ? entry : null,
    stop,
    target: toFiniteNumber(row.target),
    targetKind,
    rr: rr != null && rr > 0 ? rr : null,
    lastPrice,
    quoteGate: parseQuoteGate(row.quote_gate),
  };
}
