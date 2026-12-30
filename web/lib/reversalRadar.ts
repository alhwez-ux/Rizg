import { apiFetch } from "@/lib/api";
import { isFundName } from "@/lib/purification";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 90_000;

export interface ReversalFrameDiag {
  evaluated: number;
  missingBars: number;
  failedSma200: number;
  failedBandOrRsi: number;
  failedFlow: number;
  missingSeries: number;
  shown: number;
}

export type ReversalTimeframe = "daily" | "4h";
export type LiquidityMark = "confirmed" | "thin" | "anomalous" | "absent";

export interface ReversalCheck {
  id: string;
  label: string;
  met: boolean;
}

export interface ReversalRow {
  symbol: string;
  name: string;
  sector: string;
  timeframe: ReversalTimeframe;
  lastPrice: number;
  ema200: number;
  rsi: number;
  lower: number;
  middle: number;
  upper: number;
  entryReady: boolean;
  exitReady: boolean;
  partialReady: boolean;
  stop: number | null;
  breakeven: number | null;
  stopHit: boolean;
  liquidity: LiquidityMark;
  entryChecks: ReversalCheck[];
  exitChecks: ReversalCheck[];
  partialLabel: string;
}

export interface ReversalRadarResponse {
  success: boolean;
  hint: string;
  scannedAt: string;
  count: number;
  data: ReversalRow[];
  diagnostics: { daily: ReversalFrameDiag; "4h": ReversalFrameDiag } | null;
}

function emptyFrameDiag(): ReversalFrameDiag {
  return { evaluated: 0, missingBars: 0, failedSma200: 0, failedBandOrRsi: 0, failedFlow: 0, missingSeries: 0, shown: 0 };
}

function parseFrameDiag(value: unknown): ReversalFrameDiag {
  const row = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const read = (key: string) => {
    const parsed = Number(row[key]);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    evaluated: read("evaluated"),
    missingBars: read("missingBars"),
    failedSma200: read("failedSma200"),
    failedBandOrRsi: read("failedBandOrRsi"),
    failedFlow: read("failedFlow"),
    missingSeries: read("missingSeries"),
    shown: read("shown"),
  };
}

export function reversalEmptyDetail(diagnostics: ReversalRadarResponse["diagnostics"], frame: ReversalTimeframe): string {
  const diag = diagnostics?.[frame] ?? emptyFrameDiag();
  if (frame === "4h" && diag.missingSeries > 0 && diag.evaluated === 0) {
    return `سلسلة 4 ساعات غير محمّلة أو فارغة لـ ${diag.missingSeries} سهماً، لذلك لم يُحسب متوسط 200. evaluated ${diag.evaluated} · missingSeries ${diag.missingSeries}.`;
  }
  if (diag.missingBars > 0 && diag.evaluated === 0) {
    return `شموع غير كافية لمتوسط 200. evaluated ${diag.evaluated} · missingBars ${diag.missingBars} · failedSma200 ${diag.failedSma200}.`;
  }
  if (diag.evaluated > 0 && diag.shown === 0) {
    return `التقاء الشروط صارم: قُيّم ${diag.evaluated} سهماً دون صف ظاهر. failedBandOrRsi ${diag.failedBandOrRsi} · failedFlow ${diag.failedFlow}.`;
  }
  return `التشخيص: evaluated ${diag.evaluated} · missingBars ${diag.missingBars} · failedSma200 ${diag.failedSma200} · failedBandOrRsi ${diag.failedBandOrRsi} · failedFlow ${diag.failedFlow}.`;
}

export async function fetchReversalRadar(): Promise<ReversalRadarResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
  try {
    const local = await fetch("/api/reversal-radar/scan", { cache: "no-store", credentials: "include", signal: controller.signal });
    const localPayload = await local.json().catch(() => null);
    if (local.ok && localPayload) {
      const parsed = parseReversalRadar(localPayload);
      const evaluated = (parsed.diagnostics?.daily.evaluated ?? 0) + (parsed.diagnostics?.["4h"].evaluated ?? 0);
      if (parsed.data.length > 0 || evaluated > 0) return parsed;
    }
  } catch {
    /* Fall through to the backend scan when the local series route is unavailable. */
  } finally {
    clearTimeout(timer);
  }
  const response = await apiFetch("/api/v1/reversal-radar/scan", { timeoutMs: READ_TIMEOUT_MS });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error("تعذر جلب رادار الانعكاس");
  return parseReversalRadar(payload);
}

export function parseReversalRadar(payload: unknown): ReversalRadarResponse {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = Array.isArray(body.data) ? body.data.map(parseRow).filter((row): row is ReversalRow => row != null) : [];
  const rawDiag = body.diagnostics && typeof body.diagnostics === "object" ? (body.diagnostics as Record<string, unknown>) : null;
  return {
    success: body.success !== false,
    hint: String(body.hint ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    count: data.length,
    data,
    diagnostics: rawDiag ? { daily: parseFrameDiag(rawDiag.daily), "4h": parseFrameDiag(rawDiag["4h"]) } : null,
  };
}

function parseRow(raw: unknown): ReversalRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, null, name)) {
    return null;
  }
  const lastPrice = toFiniteNumber(row.last_price);
  const ema200 = toFiniteNumber(row.ema200);
  const rsi = toFiniteNumber(row.rsi);
  if (lastPrice == null || ema200 == null || rsi == null) return null;
  const timeframe: ReversalTimeframe = row.timeframe === "4h" ? "4h" : "daily";
  const liquidity = liquidityMark(row.liquidity);
  return {
    symbol,
    name,
    sector: String(row.sector ?? ""),
    timeframe,
    lastPrice,
    ema200,
    rsi,
    lower: toFiniteNumber(row.lower) ?? 0,
    middle: toFiniteNumber(row.middle) ?? 0,
    upper: toFiniteNumber(row.upper) ?? 0,
    entryReady: row.entry_ready === true,
    exitReady: row.exit_ready === true,
    partialReady: row.partial_ready === true,
    stop: toFiniteNumber(row.stop),
    breakeven: toFiniteNumber(row.breakeven),
    stopHit: row.stop_hit === true,
    liquidity,
    entryChecks: parseChecks(row.entry_checks),
    exitChecks: parseChecks(row.exit_checks),
    partialLabel: String(row.partial_label ?? ""),
  };
}

function parseChecks(value: unknown): ReversalCheck[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const label = String(row.label ?? "").trim();
      if (!label) return null;
      return { id: String(row.id ?? label), label, met: row.met === true };
    })
    .filter((item): item is ReversalCheck => item != null);
}

export function reversalIsComplete(row: ReversalRow): boolean {
  return row.entryReady || row.exitReady;
}

export function reversalProgress(row: ReversalRow): { met: number; total: number } {
  const checks = [...row.entryChecks, ...row.exitChecks];
  return { met: checks.filter((check) => check.met).length, total: checks.length };
}

export function reversalPriceTone(row: ReversalRow): "entry" | "sell" | null {
  if (!(row.lastPrice > 0)) return null;
  if (row.exitReady) return "sell";
  if (row.entryReady) return "entry";
  return null;
}

function liquidityMark(value: unknown): LiquidityMark {
  if (value === "confirmed" || value === "thin" || value === "anomalous" || value === "absent") return value;
  return "absent";
}
