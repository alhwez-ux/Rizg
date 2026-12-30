import { LIVE_FEED_UI_MAX_AGE_MS } from "./liveFeed";
import { nowRiyadh, tasiSessionPhase } from "./tasiClock";

/** TASI 1-minute prints older than this are not treated as a live feed. */
export const TASI_QUOTE_FRESH_MS = 3 * 60 * 1000;
/** Stock-book freshness window. Independent of the TASI index stamp. */
export const STOCKS_QUOTE_FRESH_MS = 90 * 1000;
export const TASI_OPENING_WINDOW_MS = 15 * 60 * 1000;
export const TASI_OPEN_POLL_MS = 3_000;
export const TASI_SESSION_POLL_MS = 8_000;
export const TASI_IDLE_POLL_MS = 20_000;
export const TASI_POLL_BACKOFF_CAP_MS = 30_000;

export type TasiQuoteKind = "live" | "close" | "cache";

export const TASI_QUOTE_LABEL: Record<TasiQuoteKind, "مباشر" | "إغلاق" | "كاش"> = {
  live: "مباشر",
  close: "إغلاق",
  cache: "كاش",
};

export function isTasiTradingHours(now: Date = new Date()): boolean {
  const phase = tasiSessionPhase(now);
  return phase === "preopen" || phase === "open" || phase === "auction";
}

/** Continuous trading 10:00–10:15 Asia/Riyadh, when the delayed index often still shows the prior close. */
export function isTasiOpeningWindow(now: Date = new Date()): boolean {
  if (tasiSessionPhase(now) !== "open") return false;
  const riyadh = nowRiyadh(now);
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  const open = 10 * 60;
  return minutes >= open && minutes < open + 15;
}

export function tasiQuoteAgeMs(marketTime: string | null | undefined, now: Date = new Date()): number | null {
  if (!marketTime) return null;
  const at = Date.parse(marketTime);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, now.getTime() - at);
}

export function tasiIndexPollMs(now: Date = new Date(), failures = 0): number {
  const base = isTasiOpeningWindow(now)
    ? TASI_OPEN_POLL_MS
    : isTasiTradingHours(now)
      ? TASI_SESSION_POLL_MS
      : TASI_IDLE_POLL_MS;
  if (!(failures > 0)) return base;
  return Math.min(TASI_POLL_BACKOFF_CAP_MS, base * 2 ** Math.min(failures, 4));
}

function riyadhDayKey(moment: Date): string {
  const riyadh = nowRiyadh(moment);
  const year = riyadh.getUTCFullYear();
  const month = String(riyadh.getUTCMonth() + 1).padStart(2, "0");
  const day = String(riyadh.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function quoteFromPriorSession(marketTime: string, now: Date): boolean {
  const at = new Date(marketTime);
  if (Number.isNaN(at.getTime())) return false;
  return riyadhDayKey(at) !== riyadhDayKey(now);
}

/**
 * مباشر only when the session is open and the TASI stamp is inside the freshness window.
 * A prior-session print is إغلاق. A same-day delayed or cached payload is كاش.
 */
export function classifyTasiQuoteSource(input: {
  marketTime?: string | null;
  value?: number | null;
  fromCache?: boolean;
  feed?: string | null;
  receivedAt?: string | null;
  now?: Date;
}): TasiQuoteKind {
  const now = input.now ?? new Date();
  const trading = isTasiTradingHours(now);
  const age = tasiQuoteAgeMs(input.marketTime, now);
  const fresh = age != null && age <= TASI_QUOTE_FRESH_MS;
  const hasValue = input.value != null && Number.isFinite(input.value);
  const bridgeAge = tasiQuoteAgeMs(input.receivedAt ?? input.marketTime, now);
  if (input.feed === "tickerchart-web" && hasValue && bridgeAge != null && bridgeAge <= LIVE_FEED_UI_MAX_AGE_MS) return "live";

  if (input.feed === "tickerchart-web" && trading && fresh && hasValue) return "live";
  if (!trading) return input.marketTime || hasValue ? "close" : "cache";
  if (input.marketTime && quoteFromPriorSession(input.marketTime, now)) return "close";
  if (input.fromCache || !fresh || !input.marketTime) return "cache";
  return "cache";
}

export function tasiQuoteIsLive(kind: TasiQuoteKind): boolean {
  return kind === "live";
}

/** Kind-only check. Trade alerts also require a fresh TickerChart Web feed. */
export function tasiAlertsAllowed(kind: TasiQuoteKind): boolean {
  return kind === "live";
}

export function stocksPayloadFresh(
  status: { quotes_fresh?: boolean | null; last_sync_at?: string | null } | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!status) return false;
  if (status.quotes_fresh === true) return true;
  if (status.quotes_fresh === false) return false;
  const stamp = status.last_sync_at ? Date.parse(status.last_sync_at) : Number.NaN;
  if (!Number.isFinite(stamp)) return false;
  return now.getTime() - stamp <= STOCKS_QUOTE_FRESH_MS;
}

export function formatTasiQuoteAge(ageMs: number | null): string {
  if (ageMs == null || !Number.isFinite(ageMs)) return "—";
  const seconds = Math.max(0, Math.round(ageMs / 1000));
  if (seconds < 60) return `${seconds} ث`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} د`;
  const hours = Math.round(minutes / 60);
  return `${hours} س`;
}

export function formatTasiQuoteStamp(marketTime: string | null | undefined): string {
  if (!marketTime) return "—";
  const moment = new Date(marketTime);
  if (Number.isNaN(moment.getTime())) return "—";
  return moment.toLocaleString("en-GB", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
}
