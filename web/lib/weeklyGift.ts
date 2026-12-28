import { apiFetch } from "@/lib/api";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 12_000;

export interface WeeklyGiftCheck {
  id: string;
  label: string;
  met: boolean;
  text: string;
  tooltip: string;
}

export interface WeeklyGiftPick {
  symbol: string;
  name: string;
  closePrice: number;
  breakoutPrice: number;
  target1: number;
  target2: number;
  target3: number;
  stopLoss: number;
  accumulation: string;
  rebound: string;
  breakout: string;
  accumulationMet: boolean;
  reboundMet: boolean;
  breakoutMet: boolean;
  qualified: boolean;
  consensusMet: number;
  consensusTotal: number;
  consensusLabel: string;
  checks: WeeklyGiftCheck[];
  ichimokuSource: string;
  rsi: number | null;
  shariahStatus: string | null;
  shariahLabel: string;
}

export interface WeeklyGiftResponse {
  success: boolean;
  active: boolean;
  sessionPhase: string;
  sessionLabel: string;
  sessionDate: string;
  nextSessionDate: string;
  hint: string;
  message: string;
  disclaimer: string;
  scannedAt: string;
  consensusMin: number;
  consensusTotal: number;
  picks: WeeklyGiftPick[];
  pick: WeeklyGiftPick | null;
  watch: WeeklyGiftPick | null;
}

export function parseWeeklyGift(payload: unknown): WeeklyGiftResponse {
  const body = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const listed = Array.isArray(body.picks) ? body.picks : body.pick ? [body.pick] : [];
  const picks: WeeklyGiftPick[] = [];
  const seen = new Set<string>();
  for (const raw of listed) {
    const pick = parsePick(raw);
    if (!pick || seen.has(pick.symbol)) continue;
    seen.add(pick.symbol);
    picks.push(pick);
  }
  const watch = parsePick(body.watch);
  const ordered = orderWeeklyGiftPicks(picks);
  return {
    success: body.success !== false,
    active: body.active !== false,
    sessionPhase: String(body.session_phase ?? ""),
    sessionLabel: String(body.session_label ?? ""),
    sessionDate: String(body.session_date ?? "").slice(0, 10),
    nextSessionDate: String(body.next_session_date ?? "").slice(0, 10),
    hint: String(body.hint ?? ""),
    message: String(body.message ?? ""),
    disclaimer: String(body.disclaimer ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    consensusMin: Number.isFinite(Number(body.consensus_min)) ? Number(body.consensus_min) : 4,
    consensusTotal: Number.isFinite(Number(body.consensus_total)) ? Number(body.consensus_total) : 6,
    picks: ordered,
    pick: ordered[0] ?? null,
    watch: ordered.length ? null : watch,
  };
}

/** Stable board order: consensus first, then ticker. Live quotes never reshuffle this. */
export function orderWeeklyGiftPicks(picks: WeeklyGiftPick[]): WeeklyGiftPick[] {
  return [...picks].sort(
    (left, right) =>
      right.consensusMet - left.consensusMet ||
      left.symbol.localeCompare(right.symbol),
  );
}

export async function fetchWeeklyGift(pureOnly = false): Promise<WeeklyGiftResponse | null> {
  const query = pureOnly ? "?pure_only=true" : "";
  const response = await apiFetch(`/api/v1/opportunities/weekly-gift${query}`, {
    timeoutMs: READ_TIMEOUT_MS,
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error("تعذر جلب هدية منصة رزق");
  }
  return parseWeeklyGift(payload);
}

function pillarMet(value: unknown, text: string): boolean {
  if (typeof value === "boolean") return value;
  return text.length > 0 && !text.includes("لم يتحقق");
}

function parsePick(raw: unknown): WeeklyGiftPick | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? "").trim();
  const closePrice = toFiniteNumber(row.close_price);
  const breakoutPrice = toFiniteNumber(row.breakout_price);
  const target1 = toFiniteNumber(row.target_1);
  const target2 = toFiniteNumber(row.target_2);
  const target3 = toFiniteNumber(row.target_3);
  const stopLoss = toFiniteNumber(row.stop_loss);
  if (!/^\d{4}$/.test(symbol) || !name || name === symbol) return null;
  if (isBlockedSymbol(symbol, row.shariah_status == null ? null : String(row.shariah_status), name)) return null;
  if (
    closePrice == null ||
    breakoutPrice == null ||
    target1 == null ||
    target2 == null ||
    target3 == null ||
    stopLoss == null
  ) {
    return null;
  }
  if (!(stopLoss < closePrice && closePrice < target1 && target1 < target2 && target2 < target3)) return null;
  if (target3 > closePrice * 1.12) return null;
  if (closePrice - stopLoss > closePrice * 0.08) return null;
  const accumulation = String(row.accumulation ?? "");
  const rebound = String(row.rebound ?? "");
  const breakout = String(row.breakout ?? "");
  const accumulationMet = pillarMet(row.accumulation_met, accumulation);
  const reboundMet = pillarMet(row.rebound_met, rebound);
  const breakoutMet = pillarMet(row.breakout_met, breakout);
  const checks = parseChecks(row.checks, {
    accumulation,
    rebound,
    breakout,
    accumulationMet,
    reboundMet,
    breakoutMet,
  });
  const consensusTotal = checks.length || 6;
  const consensusMet = checks.filter((item) => item.met).length;
  const floor = 4;
  return {
    symbol,
    name,
    closePrice,
    breakoutPrice,
    target1,
    target2,
    target3,
    stopLoss,
    accumulation,
    rebound,
    breakout,
    accumulationMet,
    reboundMet,
    breakoutMet,
    qualified: typeof row.qualified === "boolean" ? row.qualified : consensusMet >= floor,
    consensusMet: Number.isFinite(Number(row.consensus_met)) ? Number(row.consensus_met) : consensusMet,
    consensusTotal: Number.isFinite(Number(row.consensus_total)) ? Number(row.consensus_total) : consensusTotal,
    consensusLabel: String(row.consensus_label ?? `${consensusMet}/${consensusTotal}`),
    checks,
    ichimokuSource: String(row.ichimoku_source ?? ""),
    rsi: toFiniteNumber(row.rsi),
    shariahStatus: row.shariah_status == null ? null : String(row.shariah_status),
    shariahLabel: String(row.shariah_label ?? ""),
  };
}

function parseChecks(
  raw: unknown,
  fallback: {
    accumulation: string;
    rebound: string;
    breakout: string;
    accumulationMet: boolean;
    reboundMet: boolean;
    breakoutMet: boolean;
  },
): WeeklyGiftCheck[] {
  if (Array.isArray(raw) && raw.length) {
    const checks: WeeklyGiftCheck[] = [];
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const id = String(row.id ?? "").trim();
      const label = String(row.label ?? id).trim();
      if (!id || !label) continue;
      checks.push({
        id,
        label,
        met: row.met === true,
        text: String(row.text ?? ""),
        tooltip: String(row.tooltip ?? ""),
      });
    }
    if (checks.length) return checks;
  }
  return [
    { id: "accumulation", label: "تجميع", met: fallback.accumulationMet, text: fallback.accumulation, tooltip: "" },
    { id: "structure", label: "ارتداد من القاع", met: fallback.reboundMet, text: fallback.rebound, tooltip: "" },
    { id: "breakout", label: "اختراق المقاومة", met: fallback.breakoutMet, text: fallback.breakout, tooltip: "" },
  ];
}
