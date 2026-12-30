import { apiFetch, HEAVY_API_TIMEOUT_MS } from "@/lib/api";
import { isFundName } from "@/lib/purification";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, shariahStatus, type ShariahFilter } from "@/lib/shariah";

const READ_TIMEOUT_MS = HEAVY_API_TIMEOUT_MS;

const GUIDANCE = new Set(["دخول آمن", "دخول حذر", "مراقبة", "خروج حذر", "خروج كلي"]);

export const FAST_REBOUND_STRONG_SCORE = 70;

export type FastReboundReadiness = "waiting" | "stable" | "near" | "confirmed";
export type FastReboundFilter = "all" | "strong";
export type FastReboundGuidance = "دخول آمن" | "دخول حذر" | "مراقبة" | "خروج حذر" | "خروج كلي";

export interface FastReboundRow {
  symbol: string;
  name: string;
  sector: string;
  shariahStatus: "PURE" | "MIXED" | null;
  score: number;
  recovery: number;
  recoverySessions: number;
  rangePct: number;
  rangeLabel: string;
  readiness: FastReboundReadiness;
  readinessLabel: string;
  guidance: FastReboundGuidance | null;
  entry: number | null;
  stop: number | null;
  target: number | null;
  setupKey: string;
  lastPrice: number;
  sessionOpen: number | null;
}

export interface FastReboundResponse {
  success: boolean;
  hint: string;
  scannedAt: string;
  count: number;
  data: FastReboundRow[];
}

export interface FastReboundLevelLock {
  key: string;
  entry: number;
  stop: number | null;
  target: number | null;
  invalidated: boolean;
}

export async function fetchFastRebound(): Promise<FastReboundResponse> {
  const response = await apiFetch("/api/v1/fast-rebound/scan", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("تعذر جلب الارتداد السريع بعد التصحيح");
  return parseFastRebound(payload);
}

export function parseFastRebound(payload: unknown): FastReboundResponse {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is FastReboundRow => row != null) : [];
  return {
    success: body.success !== false,
    hint: String(body.hint ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    count: data.length,
    data,
  };
}

function parseRow(raw: unknown): FastReboundRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, null, name)) {
    return null;
  }
  const score = toFiniteNumber(row.score);
  const recovery = toFiniteNumber(row.recovery);
  const recoverySessions = toFiniteNumber(row.recovery_sessions);
  const rangePct = toFiniteNumber(row.range_pct);
  const lastPrice = toFiniteNumber(row.last_price);
  if (score == null || recovery == null || recoverySessions == null || rangePct == null || lastPrice == null) return null;
  const readiness = readinessOf(row.readiness);
  const status = row.shariah_status === "PURE" || row.shariah_status === "MIXED" ? row.shariah_status : null;
  const guidance = GUIDANCE.has(String(row.guidance ?? "")) ? (String(row.guidance) as FastReboundGuidance) : null;
  const entry = toFiniteNumber(row.entry);
  const stop = toFiniteNumber(row.stop);
  const target = toFiniteNumber(row.target);
  const inverted = entry != null && ((stop != null && !(stop < entry)) || (target != null && !(target > entry)));
  const levels = inverted ? { entry: null, stop: null, target: null } : { entry, stop, target };
  return {
    symbol,
    name,
    sector: String(row.sector ?? ""),
    shariahStatus: status,
    score,
    recovery,
    recoverySessions,
    rangePct,
    rangeLabel: String(row.range_label ?? ""),
    readiness,
    readinessLabel: String(row.readiness_label ?? ""),
    guidance: guidance ?? derivedGuidance(readiness, levels, lastPrice),
    ...levels,
    setupKey: String(row.setup_key ?? `${symbol}:none`),
    lastPrice,
    sessionOpen: toFiniteNumber(row.session_open),
  };
}

/** Fallback when the backend sends none. Volatile names top out at a cautious entry, never a safe one. */
export function derivedGuidance(
  readiness: FastReboundReadiness,
  levels: { entry: number | null; stop: number | null; target: number | null },
  price: number,
): FastReboundGuidance {
  if (levels.stop != null && price <= levels.stop) return "خروج حذر";
  if (levels.target != null && price >= levels.target) return "خروج حذر";
  if (readiness === "confirmed" && levels.entry != null) return "دخول حذر";
  return "مراقبة";
}

function readinessOf(value: unknown): FastReboundReadiness {
  if (value === "stable" || value === "near" || value === "confirmed" || value === "waiting") return value;
  return "waiting";
}

export function isStrongFastRebound(row: Pick<FastReboundRow, "score" | "readiness">): boolean {
  return row.score >= FAST_REBOUND_STRONG_SCORE && row.readiness !== "waiting";
}

export function visibleFastReboundRows(
  rows: readonly FastReboundRow[],
  mode: FastReboundFilter,
  shariah: ShariahFilter,
): FastReboundRow[] {
  return rows.filter((row) => passesShariahFilter(row.symbol, shariah) && (mode === "all" || isStrongFastRebound(row)));
}

export function fastReboundClassLabel(symbol: string, status: FastReboundRow["shariahStatus"]): string {
  const live = shariahStatus(symbol) ?? status;
  if (live === "PURE") return "نقية";
  if (live === "MIXED") return "مختلطة";
  return "—";
}

/** Display reading. The sell side is the published target, and it covers the entry color. */
export function fastReboundPriceTone(row: Pick<FastReboundRow, "lastPrice" | "entry" | "target">): "entry" | "sell" | null {
  const price = row.lastPrice;
  if (!(price > 0)) return null;
  if (row.target != null && row.target > 0 && price >= row.target) return "sell";
  if (row.entry != null && row.entry > 0 && price >= row.entry) return "entry";
  return null;
}

/** Close versus the session open already on the row. Used only when entry and sell are not coloring the cell. */
export function fastReboundOhlcTone(row: Pick<FastReboundRow, "lastPrice" | "sessionOpen">): "up" | "down" | null {
  if (row.sessionOpen == null || !(row.sessionOpen > 0) || !(row.lastPrice > 0)) return null;
  if (row.lastPrice > row.sessionOpen) return "up";
  if (row.lastPrice < row.sessionOpen) return "down";
  return null;
}

export function applyFastReboundLivePrice(row: FastReboundRow, quote: number | null | undefined): FastReboundRow {
  if (quote == null || !Number.isFinite(quote) || quote <= 0) return { ...row, lastPrice: Number.NaN };
  if (quote === row.lastPrice) return row;
  return { ...row, lastPrice: quote };
}

export function holdFastReboundLevels(
  previous: ReadonlyMap<string, FastReboundLevelLock>,
  rows: readonly FastReboundRow[],
): { rows: FastReboundRow[]; locks: Map<string, FastReboundLevelLock> } {
  const locks = new Map<string, FastReboundLevelLock>();
  const held = rows.map((row) => {
    const lock = nextLock(previous.get(row.symbol), row, row.lastPrice);
    if (lock == null) return row;
    locks.set(row.symbol, lock);
    if (lock.entry === row.entry && lock.stop === row.stop && lock.target === row.target) return row;
    return { ...row, entry: lock.entry, stop: lock.stop, target: lock.target };
  });
  return { rows: held, locks };
}

function nextLock(prior: FastReboundLevelLock | undefined, row: FastReboundRow, price: number): FastReboundLevelLock | null {
  if (row.entry == null) {
    if (prior == null || prior.key !== row.setupKey) return null;
    if (!prior.invalidated && prior.stop != null && price <= prior.stop) return { ...prior, invalidated: true };
    return prior;
  }
  if (prior == null || prior.key !== row.setupKey) return freshLock(row);
  if (!prior.invalidated && prior.stop != null && price <= prior.stop) return { ...prior, invalidated: true };
  if (prior.invalidated && levelsDiffer(prior, row)) return freshLock(row);
  return prior;
}

function freshLock(row: FastReboundRow): FastReboundLevelLock {
  return {
    key: row.setupKey,
    entry: row.entry ?? 0,
    stop: row.stop,
    target: row.target,
    invalidated: false,
  };
}

function levelsDiffer(lock: FastReboundLevelLock, row: FastReboundRow): boolean {
  if (row.entry == null) return false;
  return (
    Math.abs(lock.entry - row.entry) >= 0.009 ||
    !sameLevel(lock.stop, row.stop) ||
    !sameLevel(lock.target, row.target)
  );
}

function sameLevel(left: number | null, right: number | null): boolean {
  if (left == null || right == null) return left == null && right == null;
  return Math.abs(left - right) < 0.009;
}

export function fastReboundSessionsLabel(sessions: number): string {
  const count = Math.max(1, Math.round(sessions));
  if (count <= 1) return "جلسة";
  if (count === 2) return "جلستان";
  return `${count} جلسات`;
}
