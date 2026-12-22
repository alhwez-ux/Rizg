import { apiFetch } from "@/lib/api";
import { isFundName } from "@/lib/purification";
import { parseQuoteGate, type QuoteGate } from "@/lib/quoteGate";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 20_000;

export type BosDirection = "bullish" | "bearish";

export interface BosRow {
  symbol: string;
  name: string;
  sector: string;
  direction: BosDirection;
  inducement: number;
  sweep: number;
  bos: number;
  bosClose: number;
  lastPrice: number;
  quoteGate?: QuoteGate | null;
}

export interface BosQualityResponse {
  success: boolean;
  hint: string;
  scannedAt: string;
  count: number;
  data: BosRow[];
}

export async function fetchBosQuality(): Promise<BosQualityResponse> {
  const response = await apiFetch("/api/v1/bos-quality/scan", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("تعذر جلب تأكيد BOS");
  return parseBosQuality(payload);
}

export function parseBosQuality(payload: unknown): BosQualityResponse {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is BosRow => row != null) : [];
  return {
    success: body.success !== false,
    hint: String(body.hint ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    count: data.length,
    data,
  };
}

function parseRow(raw: unknown): BosRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, null, name)) {
    return null;
  }
  const inducement = toFiniteNumber(row.inducement);
  const sweep = toFiniteNumber(row.sweep);
  const bos = toFiniteNumber(row.bos);
  const bosClose = toFiniteNumber(row.bos_close);
  const lastPrice = toFiniteNumber(row.last_price);
  const direction: BosDirection | null = row.direction === "bullish" || row.direction === "bearish" ? row.direction : null;
  if (inducement == null || sweep == null || bos == null || bosClose == null || lastPrice == null || direction == null) return null;
  if (direction === "bullish" && !(sweep < inducement && bosClose > bos)) return null;
  if (direction === "bearish" && !(sweep > inducement && bosClose < bos)) return null;
  return {
    symbol,
    name,
    sector: String(row.sector ?? ""),
    direction,
    inducement,
    sweep,
    bos,
    bosClose,
    lastPrice,
    quoteGate: parseQuoteGate(row.quote_gate),
  };
}
