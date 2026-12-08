import { apiFetch } from "@/lib/api";
import { toFiniteNumber } from "@/lib/screener";
import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument } from "@/lib/shariah";

const READ_TIMEOUT_MS = 12_000;

export interface OpeningBreakoutRow {
  symbol: string;
  name: string;
  triggerPrice: string;
  lastPrice: number | null;
  status: string;
  detail: string;
  openingRvol: number | null;
  volumeLabel: string;
  liquidityLabel: string;
  confidence: number;
  shariahStatus: string | null;
  shariahLabel: string;
}

export interface OpeningBreakoutResponse {
  success: boolean;
  active: boolean;
  sessionPhase: string;
  sessionLabel: string;
  sessionDate: string;
  windowLabel: string;
  minOpeningRvol: number;
  count: number;
  confirmed: number;
  hint: string;
  disclaimer: string;
  data: OpeningBreakoutRow[];
}

export function parseOpeningBreakout(payload: unknown): OpeningBreakoutResponse {
  const body = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const data = Array.isArray(body.data)
    ? body.data.map(parseRow).filter((row): row is OpeningBreakoutRow => row != null)
    : [];
  return {
    success: body.success !== false,
    active: body.active === true,
    sessionPhase: String(body.session_phase ?? ""),
    sessionLabel: String(body.session_label ?? ""),
    sessionDate: String(body.session_date ?? ""),
    windowLabel: String(body.window_label ?? "09:30–10:00"),
    minOpeningRvol: toFiniteNumber(body.min_opening_rvol) ?? 1.8,
    count: data.length,
    confirmed: data.filter((row) => row.status === "اختراق مؤكد").length,
    hint: String(body.hint ?? ""),
    disclaimer: String(body.disclaimer ?? ""),
    data,
  };
}

export async function fetchOpeningBreakout(pureOnly = false): Promise<OpeningBreakoutResponse | null> {
  const query = pureOnly ? "?pure_only=true" : "";
  const response = await apiFetch(`/api/v1/opportunities/opening-breakout${query}`, {
    timeoutMs: READ_TIMEOUT_MS,
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error("تعذر قراءة تنبيه الافتتاح");
  }
  return parseOpeningBreakout(payload);
}

const WAITING_STATUS = "بانتظار التسعير";

export type OpeningLastKind = "live" | "pending" | "reference";

/** How to caption the number. A waiting row never presents a stale print as the current price. */
export function openingLastKind(status: string, lastPrice: number | null): OpeningLastKind {
  const priced = lastPrice != null && Number.isFinite(lastPrice) && lastPrice > 0;
  if (status === WAITING_STATUS) return priced ? "reference" : "pending";
  return priced ? "live" : "pending";
}

export function openingTriggerText(triggerPrice: string): string {
  const text = triggerPrice.trim();
  return /^\d+(?:\.\d+)?$/.test(text) ? text : "";
}

export function openingMeasureText(label: string, unmeasured: string): string {
  const text = label.trim();
  if (!text || text.includes("غير مقاس")) return unmeasured;
  return text;
}

function parseRow(raw: unknown): OpeningBreakoutRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const trigger = String(row.trigger_price ?? "").trim();
  const status = String(row.status ?? "").trim();
  const name = String(row.name ?? symbol);
  if (!/^\d{4}$/.test(symbol) || isBlockedSymbol(symbol, row.shariah_status == null ? null : String(row.shariah_status), name)) return null;
  if (isFundName(name) || isDebtInstrument(symbol, name)) return null;
  if (!trigger || !status) return null;
  return {
    symbol,
    name,
    triggerPrice: trigger,
    lastPrice: toFiniteNumber(row.last_price),
    status,
    detail: String(row.detail ?? ""),
    openingRvol: toFiniteNumber(row.opening_rvol),
    volumeLabel: String(row.volume_label ?? ""),
    liquidityLabel: String(row.liquidity_label ?? ""),
    confidence: toFiniteNumber(row.confidence) ?? 0,
    shariahStatus: row.shariah_status ? String(row.shariah_status) : null,
    shariahLabel: String(row.shariah_label ?? ""),
  };
}
