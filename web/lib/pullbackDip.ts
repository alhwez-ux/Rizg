import { apiFetch } from "@/lib/api";
import { isFundName } from "@/lib/purification";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 20_000;

export type PullbackStatus = "entry" | "near";
export type PullbackKind = "support" | "sweep" | "fvg" | "bos";
export type PullbackTone = "entry" | "sell";

export interface PullbackRow {
  symbol: string;
  name: string;
  sector: string;
  status: PullbackStatus;
  kind: PullbackKind;
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  lastPrice: number;
}

export interface PullbackDipResponse {
  success: boolean;
  hint: string;
  scannedAt: string;
  count: number;
  data: PullbackRow[];
}

export async function fetchPullbackDip(): Promise<PullbackDipResponse> {
  const response = await apiFetch("/api/v1/pullback-dip/scan", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("تعذر جلب اقتناص الهبوط");
  return parsePullbackDip(payload);
}

export function parsePullbackDip(payload: unknown): PullbackDipResponse {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is PullbackRow => row != null) : [];
  return {
    success: body.success !== false,
    hint: String(body.hint ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    count: data.length,
    data,
  };
}

function parseRow(raw: unknown): PullbackRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, null, name)) {
    return null;
  }
  const entry = toFiniteNumber(row.entry);
  const stop = toFiniteNumber(row.stop);
  const target1 = toFiniteNumber(row.target1);
  const target2 = toFiniteNumber(row.target2);
  const lastPrice = toFiniteNumber(row.last_price);
  if (entry == null || stop == null || target1 == null || target2 == null || lastPrice == null) return null;
  if (!(stop < entry && entry < target1 && target1 < target2)) return null;
  const kind = kindOf(row.kind);
  if (!kind) return null;
  return {
    symbol,
    name,
    sector: String(row.sector ?? ""),
    status: row.status === "near" ? "near" : "entry",
    kind,
    entry,
    stop,
    target1,
    target2,
    lastPrice,
  };
}

function kindOf(value: unknown): PullbackKind | null {
  if (value === "support" || value === "sweep" || value === "fvg" || value === "bos") return value;
  return null;
}

/** Display reading. هدف 1 is the sell signal and it covers the entry color. */
export function pullbackPriceTone(row: Pick<PullbackRow, "lastPrice" | "entry" | "target1">): PullbackTone | null {
  const price = row.lastPrice;
  if (!(price > 0) || !(row.entry > 0)) return null;
  if (row.target1 > 0 && price >= row.target1) return "sell";
  if (price >= row.entry) return "entry";
  return null;
}

/** Display-only timing. Same price comparison as the cell color; it does not move entry, stop, or targets. */
export type PullbackReadiness = "confirmed" | "waiting" | "target";

export function pullbackReadiness(row: Pick<PullbackRow, "lastPrice" | "entry" | "target1">): PullbackReadiness {
  const tone = pullbackPriceTone(row);
  if (tone === "sell") return "target";
  if (tone === "entry") return "confirmed";
  return "waiting";
}
