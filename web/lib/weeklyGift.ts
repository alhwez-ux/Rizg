import { apiFetch } from "@/lib/api";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = 12_000;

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
  shariahStatus: string | null;
  shariahLabel: string;
}

export interface WeeklyGiftResponse {
  success: boolean;
  active: boolean;
  sessionPhase: string;
  sessionLabel: string;
  sessionDate: string;
  hint: string;
  message: string;
  disclaimer: string;
  scannedAt: string;
  pick: WeeklyGiftPick | null;
}

export function parseWeeklyGift(payload: unknown): WeeklyGiftResponse {
  const body = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  return {
    success: body.success !== false,
    active: body.active !== false,
    sessionPhase: String(body.session_phase ?? ""),
    sessionLabel: String(body.session_label ?? ""),
    sessionDate: String(body.session_date ?? "").slice(0, 10),
    hint: String(body.hint ?? ""),
    message: String(body.message ?? ""),
    disclaimer: String(body.disclaimer ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    pick: parsePick(body.pick),
  };
}

export async function fetchWeeklyGift(pureOnly = false): Promise<WeeklyGiftResponse | null> {
  const query = pureOnly ? "?pure_only=true" : "";
  const response = await apiFetch(`/api/v1/opportunities/weekly-gift${query}`, {
    timeoutMs: READ_TIMEOUT_MS,
  });
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error("تعذر جلب هدية رزق");
  }
  return parseWeeklyGift(payload);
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
  return {
    symbol,
    name,
    closePrice,
    breakoutPrice,
    target1,
    target2,
    target3,
    stopLoss,
    accumulation: String(row.accumulation ?? ""),
    rebound: String(row.rebound ?? ""),
    breakout: String(row.breakout ?? ""),
    shariahStatus: row.shariah_status == null ? null : String(row.shariah_status),
    shariahLabel: String(row.shariah_label ?? ""),
  };
}
