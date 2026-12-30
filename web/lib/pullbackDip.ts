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

export interface SnatchQuoteState {
  unsynced?: boolean;
}

function snatchLevelsValid(row: Pick<PullbackRow, "entry" | "stop" | "target1" | "target2">): boolean {
  return (
    row.entry > 0 &&
    row.stop > 0 &&
    row.target1 > 0 &&
    row.target2 > 0 &&
    row.stop < row.entry &&
    row.entry < row.target1 &&
    row.target1 < row.target2
  );
}

/** Confirmed rebound at entry, with a valid stop/target ladder and a synchronized quote. */
export function isSnatchQualified(row: PullbackRow, quote?: SnatchQuoteState | null): boolean {
  if (quote?.unsynced) return false;
  if (!Number.isFinite(row.lastPrice) || !(row.lastPrice > 0)) return false;
  if (!snatchLevelsValid(row)) return false;
  if (row.lastPrice <= row.stop) return false;
  return pullbackReadiness(row) === "confirmed";
}

/** Replace the scanned quote with the shared session price. Entry, stop, and targets stay. */
export function applyPullbackLivePrice(row: PullbackRow, quote: number | null | undefined): PullbackRow {
  if (quote == null || !Number.isFinite(quote) || quote <= 0) return { ...row, lastPrice: Number.NaN };
  if (quote === row.lastPrice) return row;
  return { ...row, lastPrice: quote };
}

export interface PullbackLevelLock {
  key: string;
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  invalidated: boolean;
}

/** Same symbol and setup type. A live close is not part of the identity. */
export function pullbackSetupKey(row: Pick<PullbackRow, "symbol" | "kind">): string {
  return `${row.symbol}:${row.kind}`;
}

/**
 * Pin entry, stop, and both targets after the setup is first seen.
 * A later scan whose close moved does not move them.
 * A stop-out accepts the next distinct plan. A new setup type locks that plan.
 */
export function holdPullbackLevels(
  previous: ReadonlyMap<string, PullbackLevelLock>,
  rows: readonly PullbackRow[],
): { rows: PullbackRow[]; locks: Map<string, PullbackLevelLock> } {
  const locks = new Map<string, PullbackLevelLock>();
  const held = rows.map((row) => {
    const key = pullbackSetupKey(row);
    const lock = nextPullbackLock(previous.get(row.symbol), row, key, row.lastPrice);
    locks.set(row.symbol, lock);
    if (lock.entry === row.entry && lock.stop === row.stop && lock.target1 === row.target1 && lock.target2 === row.target2) {
      return row;
    }
    return { ...row, entry: lock.entry, stop: lock.stop, target1: lock.target1, target2: lock.target2 };
  });
  return { rows: held, locks };
}

function nextPullbackLock(
  prior: PullbackLevelLock | undefined,
  row: PullbackRow,
  key: string,
  price: number,
): PullbackLevelLock {
  if (prior == null || prior.key !== key) return freshPullbackLock(row, key);
  if (!prior.invalidated && price <= prior.stop) return { ...prior, invalidated: true };
  if (prior.invalidated && pullbackLevelsDiffer(prior, row)) return freshPullbackLock(row, key);
  return prior;
}

function freshPullbackLock(row: PullbackRow, key: string): PullbackLevelLock {
  return {
    key,
    entry: row.entry,
    stop: row.stop,
    target1: row.target1,
    target2: row.target2,
    invalidated: false,
  };
}

function pullbackLevelsDiffer(lock: PullbackLevelLock, row: PullbackRow): boolean {
  return (
    Math.abs(lock.entry - row.entry) >= 0.009 ||
    Math.abs(lock.stop - row.stop) >= 0.009 ||
    Math.abs(lock.target1 - row.target1) >= 0.009 ||
    Math.abs(lock.target2 - row.target2) >= 0.009
  );
}
