import { apiFetch, HEAVY_API_TIMEOUT_MS } from "@/lib/api";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = HEAVY_API_TIMEOUT_MS;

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
  rangeScore?: number | null;
  volumeScore?: number | null;
  waveScore?: number | null;
  execScore?: number | null;
  rangeWeight?: number;
  volumeWeight?: number;
  waveWeight?: number;
  execWeight?: number;
  rewardRatio?: number | null;
  changePct?: number | null;
  netInflow?: number | null;
  inflowRank?: number | null;
  ema10?: number | null;
  ema20?: number | null;
  emaAligned?: boolean;
  extended?: boolean;
  shariahStatus: string | null;
}

export type ScalpSortMode = "score" | "inflow";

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

export function scalpInflowRank(row: IntradayScalpRow): number {
  if (row.inflowRank != null && Number.isFinite(row.inflowRank)) return row.inflowRank;
  const inflow = Math.max(0, row.netInflow ?? 0);
  const inflowScore = inflow <= 0 ? 0 : Math.min(100, Math.log10(inflow + 1) * 12.5);
  const trend = row.emaAligned ? 100 : 35;
  const volume = Math.min(100, Math.max(0, row.rvol) * 40);
  return inflowScore * 0.5 + volume * 0.2 + trend * 0.2 + Math.min(100, Math.max(0, row.rvol) / 2.2 * 100) * 0.1;
}

export function scalpIsExtended(row: IntradayScalpRow): boolean {
  if (row.extended) return true;
  if (row.stage === "stretched") return true;
  if (row.changePct != null && row.changePct >= 3.5) return true;
  const rr = scalpRewardRatio(row.entry, row.target, row.stop, row.rewardRatio);
  if (rr != null && rr < 1.2) return true;
  if (row.ema10 != null && row.ema10 > 0 && (row.lastPrice - row.ema10) / row.ema10 >= 0.05) return true;
  if (row.ema20 != null && row.ema20 > 0 && (row.lastPrice - row.ema20) / row.ema20 >= 0.08) return true;
  return false;
}

export function orderScalpRows(rows: readonly IntradayScalpRow[], mode: ScalpSortMode): IntradayScalpRow[] {
  if (mode === "score") {
    return [...rows].sort((left, right) => right.score - left.score || (right.histVolPct ?? -1) - (left.histVolPct ?? -1) || left.symbol.localeCompare(right.symbol));
  }
  return [...rows].sort(
    (left, right) =>
      scalpInflowRank(right) - scalpInflowRank(left) ||
      (right.netInflow ?? -1) - (left.netInflow ?? -1) ||
      right.rvol - left.rvol ||
      Number(right.emaAligned) - Number(left.emaAligned) ||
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
    const price = quote != null && Number.isFinite(quote) && quote > 0 ? quote : livePrices ? Number.NaN : row.lastPrice;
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
    rangeScore: toFiniteNumber(row.range_score),
    volumeScore: toFiniteNumber(row.volume_score),
    waveScore: toFiniteNumber(row.wave_score),
    execScore: toFiniteNumber(row.exec_score),
    rangeWeight: toFiniteNumber(row.range_weight) ?? 0.35,
    volumeWeight: toFiniteNumber(row.volume_weight) ?? 0.3,
    waveWeight: toFiniteNumber(row.wave_weight) ?? 0.2,
    execWeight: toFiniteNumber(row.exec_weight) ?? 0.15,
    rewardRatio: scalpRewardRatio(entry, target, stop, toFiniteNumber(row.reward_ratio)),
    changePct: toFiniteNumber(row.change_pct),
    netInflow: toFiniteNumber(row.net_inflow),
    inflowRank: toFiniteNumber(row.inflow_rank),
    ema10: toFiniteNumber(row.ema10),
    ema20: toFiniteNumber(row.ema20),
    emaAligned: row.ema_aligned === true,
    extended: row.extended === true,
    shariahStatus: status,
  };
}

export function scalpRewardRatio(entry: number, target: number, stop: number, published?: number | null): number | null {
  if (published != null && Number.isFinite(published) && published > 0) return Math.round(published * 100) / 100;
  const risk = entry - stop;
  if (!(risk > 0) || !(target > entry)) return null;
  return Math.round(((target - entry) / risk) * 100) / 100;
}

export function scalpScoreTooltip(row: IntradayScalpRow): string {
  const waveWeight = row.waveWeight ?? 0.2;
  const volumeWeight = row.volumeWeight ?? 0.3;
  const execWeight = row.execWeight ?? 0.15;
  const rangeWeight = row.rangeWeight ?? 0.35;
  const momentum = Math.round(waveWeight * 100);
  const liquidity = Math.round((volumeWeight + execWeight) * 100);
  const range = Math.round(rangeWeight * 100);
  const liveRr = scalpRewardRatio(row.entry, row.target, row.stop);
  const rr = liveRr != null ? liveRr.toFixed(2) : row.rewardRatio != null ? row.rewardRatio.toFixed(2) : "—";
  const rvol = Number.isFinite(row.rvol) ? `${row.rvol.toFixed(2)}×` : "—";
  const wave = Number.isFinite(row.waveCount) ? String(row.waveCount) : "—";
  const span = Number.isFinite(row.rangePct) ? `${row.rangePct.toFixed(2)}%` : "—";
  const momentumPart = row.waveScore != null ? ` · ${Math.round(row.waveScore)}` : "";
  const liquidityScore =
    row.volumeScore != null && row.execScore != null && volumeWeight + execWeight > 0
      ? Math.round((row.volumeScore * volumeWeight + row.execScore * execWeight) / (volumeWeight + execWeight))
      : row.volumeScore != null
        ? Math.round(row.volumeScore)
        : null;
  const liquidityPart = liquidityScore != null ? ` · ${liquidityScore}` : "";
  const rangePart = row.rangeScore != null ? ` · ${Math.round(row.rangeScore)}` : "";
  return `الزخم ${momentum}٪${momentumPart} · موجات ${wave} · RVOL/السيولة ${liquidity}٪${liquidityPart} · ${rvol} · التذبذب/المدى ${range}٪${rangePart} · ${span} · R:R ${rr}`;
}

function stageLabel(stage: IntradayScalpRow["stage"]): string {
  if (stage === "active") return "موجات نشطة";
  if (stage === "stretched") return "تمدد مرتفع / حذر";
  return "بداية الموجات";
}
