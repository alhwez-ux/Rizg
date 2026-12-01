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
  const data = Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is IntradayScalpRow => row != null) : [];
  data.sort((left, right) => right.score - left.score || right.rangePct - left.rangePct || left.symbol.localeCompare(right.symbol));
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

export function alignScalpRow(row: IntradayScalpRow, livePrice: number | null | undefined): IntradayScalpRow {
  const live = livePrice != null && Number.isFinite(livePrice) && livePrice > 0 ? livePrice : null;
  if (live == null || !Number.isFinite(row.entry) || row.entry <= 0) return row;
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
    shariahStatus: status,
  };
}

function stageLabel(stage: IntradayScalpRow["stage"]): string {
  if (stage === "active") return "موجات نشطة";
  if (stage === "stretched") return "تمدد مرتفع / حذر";
  return "بداية الموجات";
}
