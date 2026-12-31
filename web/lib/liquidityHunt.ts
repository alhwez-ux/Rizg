import { apiFetch } from "@/lib/api";
import { isFundName } from "@/lib/purification";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";
import { moneyRound, tickSize } from "@/lib/tradeTargets";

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
  /** Watch rows: the close that confirms the break, one tick above the structure high. Display only. */
  trigger?: number | null;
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
    trigger: status === "entry" ? null : breakTrigger(structure),
    stop,
    target: toFiniteNumber(row.target),
    targetKind,
    targetHit: row.target_hit === true,
    stopHit: row.stop_hit === true,
    safeEntry: row.safe_entry === true && status === "entry",
    lastPrice,
  };
}

function breakTrigger(structure: number): number | null {
  if (!(structure > 0)) return null;
  return Number((moneyRound(structure, "up") + tickSize(structure)).toFixed(2));
}

export interface HuntTargetNotice {
  achieved: boolean;
  stopHit: boolean;
  remaining: number;
  remainingPct: number;
  atEntry: boolean;
  tight: boolean;
}

const ENTRY_TOUCH = 0.002;
const TIGHT_REWARD_R = 0.1;

const HUNT_ALIGN_RATIO = 1.15;
const HUNT_BASIS_RATIO = 1.25;

export type HuntNoticeRow = Pick<HuntRow, "lastPrice" | "target" | "stop"> & {
  entry?: number | null;
  /** Scan print before the card overlays the live TickerChart quote. */
  scanPrice?: number | null;
  support?: number | null;
  sweep?: number | null;
  structure?: number | null;
  targetHit?: boolean;
};

function huntRatioAligned(left: number, right: number, limit: number): boolean {
  if (!(left > 0) || !(right > 0)) return false;
  const ratio = left / right;
  return ratio >= 1 / limit && ratio <= limit;
}

/** Live overlay may paint a hit only when it still sits on the scan basis. */
export function huntNoticeBasisOk(row: HuntNoticeRow): boolean {
  const price = row.lastPrice;
  if (!(price > 0)) return false;
  const scan = row.scanPrice != null && row.scanPrice > 0 ? row.scanPrice : price;
  if (!huntRatioAligned(price, scan, HUNT_ALIGN_RATIO)) return false;
  if (row.target != null && row.target > 0 && price / row.target >= HUNT_BASIS_RATIO) return false;
  if (row.target != null && row.target > 0 && row.target / price >= HUNT_BASIS_RATIO) return false;
  return true;
}

/** Display-only read of the price already on the card. Does not recompute the hunt. */
export function huntTargetNotice(row: HuntNoticeRow): HuntTargetNotice | null {
  const target = row.target;
  const price = row.lastPrice;
  if (target == null || !(target > 0) || !(price > 0)) return null;
  const scan = row.scanPrice != null && row.scanPrice > 0 ? row.scanPrice : price;
  const basisOk = huntNoticeBasisOk(row);
  const scanHit = row.targetHit === true || scan >= target;
  const achieved = basisOk && price >= target && scanHit;
  const remaining = achieved ? 0 : Math.max(target - price, 0);
  const entry = row.entry;
  return {
    achieved,
    stopHit: basisOk && !achieved && row.stop != null && price <= row.stop && (row.scanPrice == null || scan <= row.stop),
    remaining,
    remainingPct: achieved ? 0 : (remaining / price) * 100,
    atEntry: basisOk && priceTouchesEntry(price, entry),
    tight: !achieved && targetDistanceIsTight(target, entry, row.stop),
  };
}

export function huntPriceTone(
  row: Pick<HuntRow, "lastPrice" | "target" | "stop" | "entry"> & { scanPrice?: number | null; targetHit?: boolean },
): "entry" | "sell" | null {
  const price = row.lastPrice;
  if (!(price > 0)) return null;
  const notice = huntTargetNotice(row);
  if (notice?.achieved) return "sell";
  if (row.stop != null && price <= row.stop) return null;
  if (row.entry != null && (price >= row.entry || priceTouchesEntry(price, row.entry))) return "entry";
  return null;
}

function priceTouchesEntry(price: number, entry: number | null | undefined): boolean {
  if (entry == null || !(entry > 0) || !(price > 0)) return false;
  return Math.abs(price - entry) / entry <= ENTRY_TOUCH;
}

function targetDistanceIsTight(target: number, entry: number | null | undefined, stop: number | null): boolean {
  const anchor = entry != null && entry > 0 ? entry : null;
  if (anchor == null || !(target > anchor)) return false;
  const reward = target - anchor;
  const risk = stop != null ? anchor - stop : 0;
  if (risk > 0 && reward < risk * TIGHT_REWARD_R) return true;
  return reward / anchor < 0.005;
}
