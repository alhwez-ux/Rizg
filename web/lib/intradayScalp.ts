import { apiFetch } from "@/lib/api";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 20_000;

export interface IntradayScalpRow {
  symbol: string;
  name: string;
  sector: string;
  lastPrice: number;
  score: number;
  rangePct: number;
  rvol: number;
  waveCount: number;
  upWaves: number;
  downWaves: number;
  stage: "early" | "active" | "stretched";
  stageLabel: string;
  entry: number;
  target: number;
  stop: number;
  /** Median daily high-low range % over prior sessions; excludes today's ticks. */
  histVolPct?: number | null;
  histSessions?: number;
  shariahStatus: string | null;
}

export interface IntradayScalpResponse {
  success: boolean;
  sessionPhase: string;
  sessionLabel: string;
  source: string;
  count: number;
  hint: string;
  scannedAt: string;
  data: IntradayScalpRow[];
}

export async function fetchIntradayScalps(): Promise<IntradayScalpResponse> {
  const response = await apiFetch("/api/v1/opportunities/intraday-scalps", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error("تعذر جلب أسهم المضاربة");
  }
  return parseIntradayScalps(payload);
}

export function parseIntradayScalps(payload: unknown): IntradayScalpResponse {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = orderScalpByRange(
    Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is IntradayScalpRow => row != null) : [],
  );
  return {
    success: body.success !== false,
    sessionPhase: String(body.session_phase ?? ""),
    sessionLabel: String(body.session_label ?? ""),
    source: String(body.source ?? "TickChart"),
    count: data.length,
    hint: String(body.hint ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    data,
  };
}

export interface ScalpLevelLock {
  key: string;
  entry: number;
  target: number;
  stop: number;
  /** The locked plan was stopped out. The next distinct server plan may replace it once. */
  invalidated: boolean;
}

export function scalpSetupKey(row: Pick<IntradayScalpRow, "symbol" | "waveCount" | "upWaves" | "downWaves" | "stage">): string {
  return [row.symbol, row.waveCount, row.upWaves, row.downWaves, row.stage].join(":");
}

/** Higher prior-session volatility first; rows without history go last. Live range and score only break ties. */
export function orderScalpByRange(rows: readonly IntradayScalpRow[]): IntradayScalpRow[] {
  return [...rows].sort(
    (left, right) =>
      (right.histVolPct ?? -1) - (left.histVolPct ?? -1) ||
      right.rangePct - left.rangePct ||
      right.score - left.score ||
      left.symbol.localeCompare(right.symbol),
  );
}

/**
 * Keep the entry, target, and stop from the moment a wave is locked.
 * A later tick or the same wave's refreshed plan does not move them.
 * A stop-out accepts the next distinct plan once. A new wave locks that plan.
 */
export function holdScalpLevels(
  previous: ReadonlyMap<string, ScalpLevelLock>,
  rows: readonly IntradayScalpRow[],
  livePrices?: ReadonlyMap<string, number>,
): { rows: IntradayScalpRow[]; locks: Map<string, ScalpLevelLock> } {
  const locks = new Map<string, ScalpLevelLock>();
  const held = rows.map((row) => {
    const key = scalpSetupKey(row);
    const prior = previous.get(row.symbol);
    const quote = livePrices?.get(row.symbol);
    const price = quote != null && Number.isFinite(quote) && quote > 0 ? quote : row.lastPrice;
    const lock = nextScalpLock(prior, row, key, price);
    locks.set(row.symbol, lock);
    return { ...row, lastPrice: price, entry: lock.entry, target: lock.target, stop: lock.stop };
  });
  return { rows: orderScalpByRange(held), locks };
}

export function scalpPriceTone(row: Pick<IntradayScalpRow, "lastPrice" | "entry" | "target">): "entry" | "sell" | null {
  if (!(row.lastPrice > 0) || !(row.entry > 0)) return null;
  if (row.target > 0 && row.lastPrice >= row.target) return "sell";
  if (row.lastPrice >= row.entry) return "entry";
  return null;
}

function nextScalpLock(prior: ScalpLevelLock | undefined, row: IntradayScalpRow, key: string, price: number): ScalpLevelLock {
  if (prior == null || prior.key !== key) {
    return { key, entry: row.entry, target: row.target, stop: row.stop, invalidated: false };
  }
  if (!prior.invalidated && price <= prior.stop) return { ...prior, invalidated: true };
  if (prior.invalidated && scalpLevelsDiffer(prior, row)) {
    return { key, entry: row.entry, target: row.target, stop: row.stop, invalidated: false };
  }
  return prior;
}

function scalpLevelsDiffer(lock: ScalpLevelLock, row: IntradayScalpRow): boolean {
  return Math.abs(lock.entry - row.entry) >= 0.009 || Math.abs(lock.target - row.target) >= 0.009 || Math.abs(lock.stop - row.stop) >= 0.009;
}

export function alignScalpRow(row: IntradayScalpRow, livePrice: number | null | undefined): IntradayScalpRow {
  const live = livePrice != null && Number.isFinite(livePrice) && livePrice > 0 ? livePrice : null;
  if (live == null || !Number.isFinite(row.entry) || row.entry <= 0) return row;
  if (Number.isFinite(row.stop) && row.stop > 0 && live <= row.stop) return { ...row, lastPrice: live };
  const shift = live - row.entry;
  const entry = live;
  const target = row.target + shift;
  const stop = row.stop + shift;
  if (!(target > entry && entry > stop && stop > 0)) return { ...row, lastPrice: live, entry: live };
  return { ...row, lastPrice: live, entry, target, stop };
}

function parseRow(raw: unknown): IntradayScalpRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const entry = toFiniteNumber(row.entry ?? row.last_price);
  const target = toFiniteNumber(row.target);
  const stop = toFiniteNumber(row.stop);
  const score = toFiniteNumber(row.score);
  const status = row.shariah_status == null ? null : String(row.shariah_status);
  if (!/^\d{4}$/.test(symbol) || isBlockedSymbol(symbol, status)) return null;
  if (entry == null || target == null || stop == null || score == null) return null;
  if (!(target > entry && entry > stop && stop > 0)) return null;
  const stage = row.stage === "active" || row.stage === "stretched" ? row.stage : "early";
  return {
    symbol,
    name: String(row.name ?? symbol),
    sector: String(row.sector ?? ""),
    lastPrice: toFiniteNumber(row.last_price) ?? entry,
    score: Math.round(score),
    rangePct: toFiniteNumber(row.range_pct) ?? 0,
    rvol: toFiniteNumber(row.rvol) ?? 0,
    waveCount: Math.max(0, Math.round(toFiniteNumber(row.wave_count) ?? 0)),
    upWaves: Math.max(0, Math.round(toFiniteNumber(row.up_waves) ?? 0)),
    downWaves: Math.max(0, Math.round(toFiniteNumber(row.down_waves) ?? 0)),
    stage,
    stageLabel: String(row.stage_label ?? stageLabel(stage)),
    entry,
    target,
    stop,
    histVolPct: (toFiniteNumber(row.hist_vol_pct) ?? 0) > 0 ? toFiniteNumber(row.hist_vol_pct) : null,
    histSessions: Math.max(0, Math.round(toFiniteNumber(row.hist_sessions) ?? 0)),
    shariahStatus: status,
  };
}

function stageLabel(stage: IntradayScalpRow["stage"]): string {
  if (stage === "active") return "موجات نشطة";
  if (stage === "stretched") return "تمدد مرتفع / حذر";
  return "بداية الموجات";
}
