import type { ExpectedRatioRow } from "@/lib/expectedRatios";
import { isBlockedSymbol } from "@/lib/shariah";
import { tasiSessionPhase } from "@/lib/tasiClock";

/** Bump with the backend FORMULA_VERSION so a book scored by an older formula is never held. */
export const EXPECTED_FORMULA_VERSION = "inflow-v1";
const LEGACY_STORAGE_KEY = "rizg-expected-ratios-pin";
const STORAGE_KEY = `${LEGACY_STORAGE_KEY}:${EXPECTED_FORMULA_VERSION}`;
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

export interface ExpectedRatioPin {
  sessionDate: string;
  rows: ExpectedRatioRow[];
  verified: string[];
  formula?: string;
  /** Highest live print per symbol during the verification session. */
  peaks?: Record<string, number>;
}

export type VerificationStatus = "hit" | "up" | "watch" | "miss" | "pending";

export const VERIFICATION_LABEL: Record<VerificationStatus, string> = {
  hit: "تحقّق",
  up: "صاعد",
  watch: "مراقبة",
  miss: "لم يتحقّق / كسر الوقف",
  pending: "مراقبة",
};

export const VERIFICATION_RANK: Record<VerificationStatus, number> = { hit: 4, up: 3, watch: 2, pending: 1, miss: 0 };

const PARTIAL_PROGRESS = 0.5;

export interface ExpectedRatioBook {
  sessionDate: string;
  rows: ExpectedRatioRow[];
  formula?: string;
}

function parseIsoDate(iso: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

function formatUtcDate(ms: number): string {
  const dt = new Date(ms);
  const month = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const day = String(dt.getUTCDate()).padStart(2, "0");
  return `${dt.getUTCFullYear()}-${month}-${day}`;
}

/** The next Sunday–Thursday session after the captured close. */
export function nextTradingDate(iso: string): string | null {
  const parsed = parseIsoDate(iso);
  if (!parsed) return null;
  let cursor = Date.UTC(parsed.y, parsed.m - 1, parsed.d);
  for (let step = 0; step < 8; step += 1) {
    cursor += 86_400_000;
    const weekday = new Date(cursor).getUTCDay();
    if (weekday !== 5 && weekday !== 6) return formatUtcDate(cursor);
  }
  return null;
}

/** 15:30 Asia/Riyadh on a calendar date, as a UTC epoch. The post-close capture still waits for this close. */
export function riyadhCloseMs(iso: string): number | null {
  const parsed = parseIsoDate(iso);
  if (!parsed) return null;
  return Date.UTC(parsed.y, parsed.m - 1, parsed.d, 12, 30, 0);
}

/** 10:00 Asia/Riyadh on a calendar date. */
export function riyadhOpenMs(iso: string): number | null {
  const parsed = parseIsoDate(iso);
  if (!parsed) return null;
  return Date.UTC(parsed.y, parsed.m - 1, parsed.d, 7, 0, 0);
}

/** 15:00 Asia/Riyadh on a calendar date, when the locked expected-ratio book stops tracking. */
export function riyadhSessionEndMs(iso: string): number | null {
  const parsed = parseIsoDate(iso);
  if (!parsed) return null;
  return Date.UTC(parsed.y, parsed.m - 1, parsed.d, 12, 0, 0);
}

/** The pinned book stays locked from 10:00 until 15:00 Asia/Riyadh on the next trading day. */
export function pinHoldUntilMs(sessionDate: string): number | null {
  const next = nextTradingDate(sessionDate);
  if (!next) return null;
  return riyadhSessionEndMs(next);
}

/** True from 10:00 until 15:00 Asia/Riyadh on the next trading day. Pre-open may still refresh. */
export function pinStillHeld(sessionDate: string, now: Date): boolean {
  const next = nextTradingDate(sessionDate);
  if (!next) return false;
  const open = riyadhOpenMs(next);
  const end = riyadhSessionEndMs(next);
  if (open == null || end == null) return false;
  const stamp = now.getTime();
  return stamp >= open && stamp < end;
}

export function sessionHasClosed(sessionDate: string, now: Date): boolean {
  const close = riyadhCloseMs(sessionDate);
  if (close == null) return false;
  return now.getTime() >= close;
}

function riyadhDate(now: Date): string {
  return formatUtcDate(now.getTime() + RIYADH_OFFSET_MS);
}

/** Live check on the next session, from 10:00 until 15:00 Asia/Riyadh. */
export function verificationWindowOpen(sessionDate: string, now: Date): boolean {
  return pinStillHeld(sessionDate, now);
}

/** The locked session has reached 15:00; statuses are final from that instant. */
export function verificationFinal(sessionDate: string, now: Date): boolean {
  const until = pinHoldUntilMs(sessionDate);
  return until != null && now.getTime() >= until;
}

export function expectedBookRefreshOpen(now: Date): boolean {
  const phase = tasiSessionPhase(now);
  return phase === "closed" || phase === "weekend" || phase === "preopen";
}

/** Share of the way from the reference close to the nearest hurdle (breakout or low end of the ratio). */
export function ratioProgress(row: ExpectedRatioRow, price: number | null | undefined): number | null {
  if (price == null || !(price > 0) || !(row.closePrice > 0)) return null;
  const trigger = Number(row.triggerPrice);
  const ratioPrice = row.closePrice * (1 + row.expectedLow / 100);
  const hurdles = [trigger, ratioPrice].filter((value) => Number.isFinite(value) && value > row.closePrice);
  if (!hurdles.length) return null;
  const hurdle = Math.min(...hurdles);
  return (price - row.closePrice) / (hurdle - row.closePrice);
}

export function verificationStatus(
  row: ExpectedRatioRow,
  peak: number | null | undefined,
  opts: { started: boolean; final: boolean; hit?: boolean; last?: number | null },
): VerificationStatus {
  if (opts.hit || ratioAchieved(row, peak)) return "hit";
  const last = opts.last ?? peak;
  if (last != null && last > 0 && last + 1e-9 < row.closePrice) return "miss";
  if (!opts.started && !opts.final) return "watch";
  if ((last != null && last > row.closePrice) || (peak != null && peak > row.closePrice)) return "up";
  return opts.final ? "miss" : "watch";
}

function cleanRows(rows: ExpectedRatioRow[]): ExpectedRatioRow[] {
  const seen = new Set<string>();
  const kept: ExpectedRatioRow[] = [];
  for (const row of rows) {
    const symbol = String(row.symbol ?? "").trim().toUpperCase();
    const name = String(row.name ?? symbol);
    if (!/^\d{4}$/.test(symbol) || seen.has(symbol)) continue;
    if (isBlockedSymbol(symbol, row.shariahStatus, name)) continue;
    if (!(row.closePrice > 0) || !String(row.triggerPrice ?? "").trim()) continue;
    if (!(row.expectedLow === row.expectedLow) || !(row.expectedHigh === row.expectedHigh)) continue;
    seen.add(symbol);
    kept.push({ ...row, symbol, name });
  }
  return kept;
}

/**
 * Keep the post-close book until 15:00 on the next trading day.
 * A newer closed session replaces it only after that hour, once its own capture is in.
 */
export function adoptExpectedPin(
  current: ExpectedRatioPin | null,
  incoming: ExpectedRatioBook | null,
  now: Date,
): ExpectedRatioPin | null {
  const formula = incoming?.formula || undefined;
  const sessionDate = String(incoming?.sessionDate ?? "").slice(0, 10);
  const held = current != null && formula != null && current.formula !== formula ? null : current;
  if (held && pinStillHeld(held.sessionDate, now)) return held;
  const rows = incoming ? cleanRows(incoming.rows) : [];
  const phase = tasiSessionPhase(now);
  const refreshOpen = expectedBookRefreshOpen(now);
  const seedLiveBook = !held && (phase === "open" || phase === "auction");
  if (rows.length && (refreshOpen || seedLiveBook) && (sessionHasClosed(sessionDate, now) || phase === "preopen" || seedLiveBook)) {
    const same = held && held.sessionDate === sessionDate ? held : null;
    const peaks = Object.fromEntries(Object.entries(same?.peaks ?? {}).filter(([symbol]) => rows.some((row) => row.symbol === symbol)));
    return {
      sessionDate,
      rows,
      verified: (same?.verified ?? []).filter((symbol) => rows.some((row) => row.symbol === symbol)),
      formula,
      peaks,
    };
  }
  return held;
}

/** The forecast is achieved once price reaches the breakout or the low end of the expected ratio. */
export function ratioAchieved(row: ExpectedRatioRow, price: number | null | undefined): boolean {
  if (price == null || !(price > 0) || !(row.closePrice > 0)) return false;
  const trigger = Number(row.triggerPrice);
  const ratioPrice = row.closePrice * (1 + row.expectedLow / 100);
  const hurdles = [trigger, ratioPrice].filter((value) => Number.isFinite(value) && value > row.closePrice);
  if (!hurdles.length) return false;
  return price + 1e-9 >= Math.min(...hurdles);
}

function finitePrice(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : Number.NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** Live session prints only. A last-close quote cannot confirm the next day. */
export function verificationPrices(payload: unknown): Map<string, number> {
  const map = new Map<string, number>();
  const body = payload && typeof payload === "object" ? (payload as { data?: unknown }) : {};
  const data = Array.isArray(body.data) ? body.data : Array.isArray(payload) ? payload : [];
  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    const symbol = String(raw.symbol ?? "").trim().toUpperCase();
    if (!/^\d{4}$/.test(symbol)) continue;
    const mode = raw.quote_mode == null ? "" : String(raw.quote_mode);
    const live = raw.live === true || raw.live_quote === true || mode === "live";
    if (mode && !live) continue;
    const last = finitePrice(raw.last_price ?? raw.price);
    const high = live ? finitePrice(raw.session_high ?? raw.high) : null;
    const price = Math.max(last ?? 0, high ?? 0);
    if (price > 0) map.set(symbol, price);
  }
  return map;
}

export function withVerification(pin: ExpectedRatioPin, prices: Map<string, number>, now: Date): ExpectedRatioPin {
  if (!verificationWindowOpen(pin.sessionDate, now)) return pin;
  const peaks = { ...(pin.peaks ?? {}) };
  let raised = false;
  for (const row of pin.rows) {
    const price = prices.get(row.symbol);
    if (price != null && price > (peaks[row.symbol] ?? 0)) {
      peaks[row.symbol] = price;
      raised = true;
    }
  }
  const extra = pin.rows
    .filter((row) => !pin.verified.includes(row.symbol) && ratioAchieved(row, peaks[row.symbol]))
    .map((row) => row.symbol);
  if (!extra.length && !raised) return pin;
  return { ...pin, verified: [...pin.verified, ...extra], peaks };
}

function storedRow(value: unknown): ExpectedRatioRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as ExpectedRatioRow;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  if (!/^\d{4}$/.test(symbol) || isBlockedSymbol(symbol, row.shariahStatus, name)) return null;
  if (!(typeof row.closePrice === "number" && row.closePrice > 0)) return null;
  if (!String(row.triggerPrice ?? "").trim()) return null;
  if (typeof row.expectedLow !== "number" || typeof row.expectedHigh !== "number") return null;
  return { ...row, symbol, name };
}

export function readExpectedPin(): ExpectedRatioPin | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const body = JSON.parse(raw) as { sessionDate?: unknown; rows?: unknown; verified?: unknown; formula?: unknown; peaks?: unknown };
    const sessionDate = String(body.sessionDate ?? "").slice(0, 10);
    if (!parseIsoDate(sessionDate) || !Array.isArray(body.rows)) return null;
    const rows = body.rows.map(storedRow).filter((row): row is ExpectedRatioRow => row != null);
    if (!rows.length) return null;
    const verified = Array.isArray(body.verified)
      ? body.verified.map((item) => String(item).trim().toUpperCase()).filter((symbol) => rows.some((row) => row.symbol === symbol))
      : [];
    const peaks: Record<string, number> = {};
    if (body.peaks && typeof body.peaks === "object") {
      for (const [symbol, value] of Object.entries(body.peaks as Record<string, unknown>)) {
        if (typeof value === "number" && Number.isFinite(value) && value > 0 && rows.some((row) => row.symbol === symbol)) peaks[symbol] = value;
      }
    }
    return { sessionDate, rows, verified, formula: typeof body.formula === "string" && body.formula ? body.formula : undefined, peaks };
  } catch {
    return null;
  }
}

export function writeExpectedPin(pin: ExpectedRatioPin | null): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    if (!pin || !pin.rows.length) window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pin));
  } catch {
    /* private mode keeps the book for this view only */
  }
}
