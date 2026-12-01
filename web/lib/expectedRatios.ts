import { apiFetch } from "@/lib/api";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 12_000;

export interface ExpectedRatioRow {
  symbol: string;
  name: string;
  confidence: number;
  expectedLow: number;
  expectedHigh: number;
  expectedLabel: string;
  triggerPrice: string;
  reason: string;
  closePrice: number;
  sessionDate: string;
  shariahStatus: string | null;
  shariahLabel: string;
}

export interface ExpectedRatiosResponse {
  success: boolean;
  sessionPhase: string;
  sessionLabel: string;
  sessionDate: string;
  source: string;
  count: number;
  minConfidence: number;
  hint: string;
  disclaimer: string;
  scannedAt: string;
  data: ExpectedRatioRow[];
}

export function parseExpectedRatios(payload: unknown): ExpectedRatiosResponse {
  const body = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const data = Array.isArray(body.data)
    ? body.data.map(parseRow).filter((row): row is ExpectedRatioRow => row != null)
    : [];
  data.sort((left, right) => right.confidence - left.confidence || right.expectedHigh - left.expectedHigh || left.symbol.localeCompare(right.symbol));
  return {
    success: body.success !== false,
    sessionPhase: String(body.session_phase ?? ""),
    sessionLabel: String(body.session_label ?? ""),
    sessionDate: String(body.session_date ?? ""),
    source: String(body.source ?? ""),
    count: data.length,
    minConfidence: toFiniteNumber(body.min_confidence) ?? 75,
    hint: String(body.hint ?? ""),
    disclaimer: String(body.disclaimer ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    data,
  };
}

export async function fetchExpectedRatios(pureOnly = false): Promise<ExpectedRatiosResponse | null> {
  const query = pureOnly ? "?pure_only=true" : "";
  const response = await apiFetch(`/api/v1/opportunities/expected-ratios${query}`, {
    timeoutMs: READ_TIMEOUT_MS,
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error("تعذر جلب النسب المتوقعة");
  }
  return parseExpectedRatios(payload);
}

function parseRow(raw: unknown): ExpectedRatioRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const confidence = toFiniteNumber(row.confidence);
  const expectedLow = toFiniteNumber(row.expected_low);
  const expectedHigh = toFiniteNumber(row.expected_high);
  const closePrice = toFiniteNumber(row.close_price);
  const trigger = String(row.trigger_price ?? "").trim();
  if (!/^\d{4}$/.test(symbol) || isBlockedSymbol(symbol, row.shariah_status == null ? null : String(row.shariah_status))) return null;
  if (confidence == null || confidence < 75) return null;
  if (expectedLow == null || expectedHigh == null || expectedHigh < expectedLow || expectedHigh > 9.5) return null;
  if (closePrice == null || !trigger) return null;
  const label = String(row.expected_label ?? "").trim() || `+${expectedLow.toFixed(1)}% إلى +${expectedHigh.toFixed(1)}%`;
  return {
    symbol,
    name: String(row.name ?? symbol),
    confidence: Math.round(confidence),
    expectedLow,
    expectedHigh,
    expectedLabel: label,
    triggerPrice: trigger,
    reason: String(row.reason ?? ""),
    closePrice,
    sessionDate: String(row.session_date ?? "").slice(0, 10),
    shariahStatus: row.shariah_status ? String(row.shariah_status) : null,
    shariahLabel: String(row.shariah_label ?? ""),
  };
}
