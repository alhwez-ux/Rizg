import { nowRiyadh } from "@/lib/tasiClock";

export type LiquiditySource = "bridge" | "published" | "session-turnover" | "stock-sum";

export const LIQUIDITY_SOURCE_LABEL: Record<LiquiditySource, string> = {
  bridge: "TickerChart مباشر",
  published: "قيمة التداول المنشورة",
  "session-turnover": "قيمة تداول الجلسة",
  "stock-sum": "مجموع الأسهم",
};

const SOURCE_RANK: Record<LiquiditySource, number> = {
  bridge: 3,
  published: 2,
  "session-turnover": 2,
  "stock-sum": 1,
};

/** Whole-market session turnover never prints outside this band in SAR. */
export const LIQUIDITY_MIN_SAR = 1_000_000;
export const LIQUIDITY_MAX_SAR = 30_000_000_000;
/** A total this many times the summed stock prints is a unit or source mix-up. */
export const STOCK_SUM_RATIO_MAX = 4;
export const STOCK_SUM_MIN_SAR = 200_000_000;
/** Same-session jumps beyond these stay pending until repeated. */
export const JUMP_RATIO_UP = 3;
export const JUMP_MIN_SAR = 1_000_000_000;
export const DROP_RATIO = 0.5;
export const CONFIRM_HITS = 3;
const PENDING_BAND = 0.02;

export interface LiquidityCandidate {
  value: number;
  source: LiquiditySource;
  /** ISO time the source printed the value, when it says. */
  at: string | null;
  /** Riyadh session date (YYYY-MM-DD) the value belongs to, when the source says. */
  sessionDate: string | null;
  stockSum: number | null;
}

export interface VerifiedLiquidity {
  value: number;
  source: LiquiditySource;
  at: string;
  sessionDate: string;
}

export interface LiquidityRejection {
  value: number;
  source: LiquiditySource;
  reason: string;
  at: string;
}

export interface LiquidityGuardState {
  verified: VerifiedLiquidity | null;
  pending: { value: number; hits: number } | null;
  rejected: LiquidityRejection | null;
}

export const EMPTY_LIQUIDITY_GUARD: LiquidityGuardState = { verified: null, pending: null, rejected: null };

function isoDay(riyadh: Date): string {
  return riyadh.toISOString().slice(0, 10);
}

/** The session a total belongs to: today from the 10:00 open, otherwise the last Sunday–Thursday session. */
export function activeSessionDate(now: Date = new Date()): string {
  const riyadh = nowRiyadh(now);
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  const weekday = riyadh.getUTCDay();
  if (weekday !== 5 && weekday !== 6 && minutes >= 600) return isoDay(riyadh);
  const day = new Date(riyadh.getTime() - 86_400_000);
  while (day.getUTCDay() === 5 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() - 1);
  return isoDay(day);
}

export function riyadhDateOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isFinite(at) ? isoDay(nowRiyadh(new Date(at))) : null;
}

function reject(state: LiquidityGuardState, candidate: LiquidityCandidate, reason: string, now: Date, pending = state.pending): LiquidityGuardState {
  return {
    verified: state.verified,
    pending,
    rejected: { value: candidate.value, source: candidate.source, reason, at: now.toISOString() },
  };
}

/** Admit a total only for the active session, from a source no weaker than the verified one, and within sane bounds. */
export function admitLiquidity(
  prior: LiquidityGuardState,
  candidate: LiquidityCandidate | null,
  now: Date = new Date(),
): LiquidityGuardState {
  const session = activeSessionDate(now);
  const state: LiquidityGuardState =
    prior.verified && prior.verified.sessionDate !== session ? EMPTY_LIQUIDITY_GUARD : prior;
  if (!candidate || !Number.isFinite(candidate.value)) return state;
  const { value } = candidate;
  if (value < LIQUIDITY_MIN_SAR || value > LIQUIDITY_MAX_SAR) return reject(state, candidate, "خارج نطاق سيولة تاسي", now);
  if (candidate.sessionDate && candidate.sessionDate !== session) return reject(state, candidate, "قراءة من جلسة أخرى", now);
  if (
    candidate.source !== "stock-sum" &&
    candidate.stockSum != null &&
    candidate.stockSum >= STOCK_SUM_MIN_SAR &&
    value > candidate.stockSum * STOCK_SUM_RATIO_MAX
  ) {
    return reject(state, candidate, "لا يطابق مجموع تداول الأسهم", now);
  }
  const verified = state.verified;
  if (verified && SOURCE_RANK[candidate.source] < SOURCE_RANK[verified.source]) {
    return reject(state, candidate, "مصدر احتياطي لا يتجاوز قراءة موثقة", now, null);
  }
  if (verified) {
    const ratio = value / verified.value;
    const jump = (ratio > JUMP_RATIO_UP && value - verified.value > JUMP_MIN_SAR) || ratio < DROP_RATIO;
    if (jump) {
      const same = state.pending && Math.abs(state.pending.value - value) <= state.pending.value * PENDING_BAND;
      const hits = same && state.pending ? state.pending.hits + 1 : 1;
      if (hits < CONFIRM_HITS) return reject(state, candidate, "قفزة غير مؤكدة", now, { value, hits });
    }
  }
  return {
    verified: { value, source: candidate.source, at: candidate.at ?? now.toISOString(), sessionDate: session },
    pending: null,
    rejected: null,
  };
}

let shared: LiquidityGuardState = EMPTY_LIQUIDITY_GUARD;

/** One guard for every liquidity reader on the page, so a spike rejected in one is not shown by another. */
export function admitSharedLiquidity(candidate: LiquidityCandidate | null, now: Date = new Date()): LiquidityGuardState {
  shared = admitLiquidity(shared, candidate, now);
  return shared;
}

export function liquidityTooltip(state: LiquidityGuardState): string {
  const parts: string[] = [];
  if (state.verified) {
    const time = new Date(state.verified.at).toLocaleTimeString("en-GB", {
      timeZone: "Asia/Riyadh",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    parts.push(`المصدر: ${LIQUIDITY_SOURCE_LABEL[state.verified.source]} · ${time} · جلسة ${state.verified.sessionDate}`);
  } else {
    parts.push("لا توجد قراءة موثقة لهذه الجلسة");
  }
  if (state.rejected) {
    parts.push(`تم تجاهل ${(state.rejected.value / 1_000_000_000).toFixed(2)} مليار (${LIQUIDITY_SOURCE_LABEL[state.rejected.source]}): ${state.rejected.reason}`);
  }
  return parts.join("\n");
}
