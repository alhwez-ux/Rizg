import { apiFetch } from "@/lib/api";
import { isFundName } from "@/lib/purification";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 20_000;

export type HuntStatus = "entry" | "watch";
export type HuntTargetKind = "structure" | "liquidity" | "rr" | "";

export interface HuntRow {
  symbol: string;
  name: string;
  sector: string;
  status: HuntStatus;
  support: number;
  sweep: number;
  structure: number;
  entry: number | null;
  stop: number | null;
  target: number | null;
  targetKind: HuntTargetKind;
  targetHit: boolean;
  stopHit: boolean;
  safeEntry: boolean;
  lastPrice: number;
}

export interface LiquidityHuntResponse {
  success: boolean;
  hint: string;
  scannedAt: string;
  count: number;
  data: HuntRow[];
}

export async function fetchLiquidityHunt(): Promise<LiquidityHuntResponse> {
  const response = await apiFetch("/api/v1/liquidity-hunt/scan", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("تعذر جلب صيد السيولة");
  return parseLiquidityHunt(payload);
}

export function parseLiquidityHunt(payload: unknown): LiquidityHuntResponse {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is HuntRow => row != null) : [];
  return {
    success: body.success !== false,
    hint: String(body.hint ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    count: data.length,
    data,
  };
}

function parseRow(raw: unknown): HuntRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, null, name)) {
    return null;
  }
  const support = toFiniteNumber(row.support);
  const sweep = toFiniteNumber(row.sweep);
  const structure = toFiniteNumber(row.structure);
  const lastPrice = toFiniteNumber(row.last_price);
  if (support == null || sweep == null || structure == null || lastPrice == null) return null;
  if (!(sweep < support && structure > support)) return null;
  const status: HuntStatus = row.status === "entry" ? "entry" : "watch";
  const entry = toFiniteNumber(row.entry);
  const stop = toFiniteNumber(row.stop);
  if (status === "entry" && (entry == null || stop == null || stop >= entry)) return null;
  const kind = row.target_kind;
  const targetKind: HuntTargetKind = kind === "structure" || kind === "liquidity" || kind === "rr" ? kind : "";
  return {
    symbol,
    name,
    sector: String(row.sector ?? ""),
    status,
    support,
    sweep,
    structure,
    entry: status === "entry" ? entry : null,
    stop,
    target: toFiniteNumber(row.target),
    targetKind,
    targetHit: row.target_hit === true,
    stopHit: row.stop_hit === true,
    safeEntry: row.safe_entry === true && status === "entry",
    lastPrice,
  };
}

export interface HuntTargetNotice {
  achieved: boolean;
  stopHit: boolean;
  remaining: number;
  remainingPct: number;
}

/** Display-only read of the price already on the card. Does not recompute the hunt. */
export function huntTargetNotice(row: Pick<HuntRow, "lastPrice" | "target" | "stop">): HuntTargetNotice | null {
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
