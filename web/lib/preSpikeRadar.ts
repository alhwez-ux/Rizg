import { apiFetch } from "@/lib/api";
import { isFundName } from "@/lib/purification";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 20_000;

export type PreSpikeStatus = "PRE_SPIKE_READY" | "WATCH" | "TRAP_WARNING" | "BLOCKED_BASIS";

export interface PreSpikeEntryZone {
  from: number;
  to: number;
}

export interface PreSpikeChecks {
  antiBreakdown: boolean;
  closeLocation: boolean;
  preSpikeBand: boolean;
  quietVolumeSurge: boolean | null;
  squeeze: boolean | null;
}

export interface PreSpikeRow {
  symbol: string;
  name: string;
  sector: string;
  status: PreSpikeStatus;
  score: number;
  scoreMax: number;
  isBullTrap: boolean;
  lastPrice: number | null;
  changePct: number | null;
  closeLocation: number | null;
  volumeRatio20d: number | null;
  stopLoss: number | null;
  entryZone: PreSpikeEntryZone | null;
  invalidation: number | null;
  hardStop: number | null;
  checks: PreSpikeChecks | null;
  reason: string;
}

export interface PreSpikeStatusCounts {
  PRE_SPIKE_READY: number;
  WATCH: number;
  TRAP_WARNING: number;
  BLOCKED_BASIS: number;
}

export interface PreSpikeRadarResponse {
  success: boolean;
  hint: string;
  scannedAt: string;
  sessionDate: string;
  dataAsOf: string;
  count: number;
  statusCounts: PreSpikeStatusCounts;
  data: PreSpikeRow[];
}

const STATUSES = new Set<PreSpikeStatus>(["PRE_SPIKE_READY", "WATCH", "TRAP_WARNING", "BLOCKED_BASIS"]);

export function preSpikeLevelsMasked(status: PreSpikeStatus): boolean {
  return status === "BLOCKED_BASIS" || status === "TRAP_WARNING";
}

export function maskPreSpikeLevels<T extends Pick<PreSpikeRow, "status" | "stopLoss" | "entryZone" | "invalidation" | "hardStop">>(
  row: T,
): T {
  if (!preSpikeLevelsMasked(row.status)) return row;
  return {
    ...row,
    stopLoss: null,
    entryZone: null,
    invalidation: null,
    hardStop: null,
  };
}

export function preSpikeActionEnabled(row: Pick<PreSpikeRow, "status" | "stopLoss" | "entryZone">): boolean {
  if (preSpikeLevelsMasked(row.status)) return false;
  return row.status === "PRE_SPIKE_READY" && row.entryZone != null && row.stopLoss != null;
}

type RiskPctRow = {
  status?: string | null;
  entry?: number | null;
  entry_zone?: unknown;
  entryZone?: PreSpikeEntryZone | null;
  stop_loss?: number | null;
  stopLoss?: number | null;
};

/** Low bound of a single entry or an entry zone. */
export function preSpikeEntryPrice(row: RiskPctRow): number | null {
  const single = toFiniteNumber(row.entry) ?? toFiniteNumber(row.entry_zone);
  if (single != null) return single;
  const zone = row.entryZone ?? parseEntryZone(row.entry_zone);
  if (!zone) return null;
  return Math.min(zone.from, zone.to);
}

export function computeMaskedRiskPct(row: RiskPctRow): number | null {
  const status = String(row.status ?? "").trim().toUpperCase();
  if (status === "TRAP_WARNING" || status === "BLOCKED_BASIS") return null;
  const entry = preSpikeEntryPrice(row);
  const stop = toFiniteNumber(row.stopLoss ?? row.stop_loss);
  if (entry == null || stop == null || !(entry > 0) || !(stop > 0) || stop >= entry) return null;
  return ((entry - stop) / entry) * 100;
}

export function formatRiskPct(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}%`;
}

export function riskPctTone(value: number | null): "tight" | "moderate" | "wide" | null {
  if (value == null || !Number.isFinite(value)) return null;
  if (value <= 3) return "tight";
  if (value <= 7) return "moderate";
  return "wide";
}

export async function fetchPreSpikeRadar(): Promise<PreSpikeRadarResponse> {
  const response = await apiFetch("/api/v1/pre-spike-radar/scan", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("تعذر جلب رادار التجميع الاستباقي");
  const parsed = parsePreSpikeRadar(payload);
  if (!parsed.success || !parsed.scannedAt) throw new Error("تعذر جلب رادار التجميع الاستباقي");
  return parsed;
}

function emptyCounts(): PreSpikeStatusCounts {
  return { PRE_SPIKE_READY: 0, WATCH: 0, TRAP_WARNING: 0, BLOCKED_BASIS: 0 };
}

function parseStatusCounts(raw: unknown, data: PreSpikeRow[]): PreSpikeStatusCounts {
  const counts = emptyCounts();
  if (raw && typeof raw === "object") {
    const body = raw as Record<string, unknown>;
    for (const status of STATUSES) {
      const value = toFiniteNumber(body[status]);
      if (value != null) counts[status] = Math.max(0, Math.round(value));
    }
    if (Object.values(counts).some((value) => value > 0)) return counts;
  }
  for (const row of data) counts[row.status] += 1;
  return counts;
}

export function parsePreSpikeRadar(payload: unknown): PreSpikeRadarResponse {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is PreSpikeRow => row != null) : [];
  const statusCounts = parseStatusCounts(body.status_counts, data);
  const counted = Object.values(statusCounts).reduce((sum, value) => sum + value, 0);
  return {
    success: body.success !== false,
    hint: String(body.hint ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    sessionDate: String(body.session_date ?? "").slice(0, 10),
    dataAsOf: String(body.data_as_of ?? "").slice(0, 10),
    count: counted || data.length,
    statusCounts,
    data,
  };
}

function parseRow(raw: unknown): PreSpikeRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, null, name)) {
    return null;
  }
  const status = parseStatus(row.status);
  if (!status) return null;
  const score = clampScore(toFiniteNumber(row.score));
  const checks = parseChecks(row.checks);
  const parsed: PreSpikeRow = {
    symbol,
    name,
    sector: String(row.sector ?? ""),
    status,
    score,
    scoreMax: 5,
    isBullTrap: row.is_bull_trap === true || status === "TRAP_WARNING",
    lastPrice: toFiniteNumber(row.last_price),
    changePct: toFiniteNumber(row.change_pct),
    closeLocation: toFiniteNumber(row.close_location),
    volumeRatio20d: toFiniteNumber(row.volume_ratio_20d),
    stopLoss: toFiniteNumber(row.stop_loss),
    entryZone: parseEntryZone(row.entry_zone),
    invalidation: toFiniteNumber(row.invalidation),
    hardStop: toFiniteNumber(row.hard_stop),
    checks,
    reason: "",
  };
  const masked = maskPreSpikeLevels(parsed);
  const note = String(row.note ?? row.reason ?? "").trim();
  return { ...masked, reason: note || preSpikeReason(masked) };
}

function parseStatus(value: unknown): PreSpikeStatus | null {
  const status = String(value ?? "").trim().toUpperCase() as PreSpikeStatus;
  return STATUSES.has(status) ? status : null;
}

function clampScore(value: number | null): number {
  if (value == null) return 0;
  return Math.max(0, Math.min(5, Math.round(value)));
}

function parseEntryZone(value: unknown): PreSpikeEntryZone | null {
  if (!value || typeof value !== "object") return null;
  const zone = value as Record<string, unknown>;
  const from = toFiniteNumber(zone.from ?? zone.low);
  const to = toFiniteNumber(zone.to ?? zone.high);
  if (from == null || to == null || !(from > 0) || !(to > 0)) return null;
  return { from, to };
}

function parseChecks(value: unknown): PreSpikeChecks | null {
  if (!value || typeof value !== "object") return null;
  const checks = value as Record<string, unknown>;
  return {
    antiBreakdown: checks.anti_breakdown === true,
    closeLocation: checks.close_location === true,
    preSpikeBand: checks.pre_spike_band === true,
    quietVolumeSurge: checks.quiet_volume_surge == null ? null : checks.quiet_volume_surge === true,
    squeeze: checks.squeeze == null ? null : checks.squeeze === true,
  };
}

export function preSpikeReason(row: Pick<PreSpikeRow, "status" | "score" | "checks" | "isBullTrap">): string {
  if (row.status === "BLOCKED_BASIS") return "السعر الحي لا يطابق أساس السجل الحالي";
  if (row.status === "TRAP_WARNING" || row.isBullTrap) return "ارتفاع قريب من الحد ثم إغلاق متراجع";
  const checks = row.checks;
  if (!checks) return row.status === "PRE_SPIKE_READY" ? "تجميع هادئ مكتمل الشروط" : "شروط التجميع غير مكتملة";
  const missed: string[] = [];
  if (!checks.antiBreakdown) missed.push("كسر القاع");
  if (!checks.closeLocation) missed.push("إغلاق ضعيف");
  if (!checks.preSpikeBand) missed.push("خارج نطاق ما قبل الانفجار");
  if (checks.quietVolumeSurge === false) missed.push("الحجم غير هادئ");
  if (checks.squeeze === false) missed.push("المدى غير مضغوط");
  if (row.status === "PRE_SPIKE_READY") {
    return missed.length === 0 ? "قاع ثابت وإغلاق قوي ومدى ضيق" : `مكتمل تقريباً · ينقص ${missed.join("، ")}`;
  }
  return missed.length > 0 ? `ترقب · ينقص ${missed.join("، ")}` : "ترقب اكتمال شروط التجميع";
}
