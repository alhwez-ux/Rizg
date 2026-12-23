import { tasiSessionPhase } from "@/lib/tasiClock";
import { isTasiTradingHours } from "@/lib/tasiQuoteSource";

type TitledAlert = { title: string };

export const CLOSE_RECOMMENDATION_MARK = "توصية إغلاق";
export const INTRADAY_PRECLOSE_TITLE = "تنبيه لحظي · قبل الإغلاق";
export const STALE_ALERT_TAG = "غير محدّث";
export const CLOSE_SECTION_LOCK_NOTICE = "بانتظار إغلاق الجلسة";
export const CLOSE_SECTION_HISTORICAL_LABEL = "مرجع تاريخي — إغلاق الجلسة السابقة";

export function isCloseRecommendationLabel(title: string | null | undefined): boolean {
  return String(title || "").includes(CLOSE_RECOMMENDATION_MARK);
}

/** Continuous trading (`جلسة تداول`) until 15:00 Asia/Riyadh. Auction starts after that. */
export function isActiveTradingSession(now: Date = new Date()): boolean {
  return tasiSessionPhase(now) === "open";
}

/** `مزاد الإغلاق` (15:00–15:30). Auction prints are never the final close. */
export function isClosingAuction(now: Date = new Date()): boolean {
  return tasiSessionPhase(now) === "auction";
}

/** Close-recommendation publication stays locked through `جلسة تداول` and `مزاد الإغلاق` until the official close. */
export function closeSectionLocked(now: Date = new Date()): boolean {
  return isActiveTradingSession(now) || isClosingAuction(now);
}

export function sessionAlertTitle(title: string, now: Date = new Date()): string {
  if (!isCloseRecommendationLabel(title)) return title;
  if (!closeSectionLocked(now)) return title;
  return INTRADAY_PRECLOSE_TITLE;
}

export function tagStaleAlertTitle(title: string): string {
  if (title.includes(STALE_ALERT_TAG)) return title;
  return `${title} · ${STALE_ALERT_TAG}`;
}

export function quotesAllowAlertDispatch(input: {
  quotesFresh: boolean;
  tasiStale?: boolean;
  now?: Date;
}): boolean {
  const now = input.now ?? new Date();
  if (!isTasiTradingHours(now)) return true;
  if (input.tasiStale) return false;
  return input.quotesFresh;
}

/** Popup / system notice. Close-recommendation labels stay blocked in `جلسة تداول`. */
export function canDispatchAlertNotice(input: {
  title?: string | null;
  quotesFresh: boolean;
  tasiStale?: boolean;
  now?: Date;
}): boolean {
  const now = input.now ?? new Date();
  if (closeSectionLocked(now) && isCloseRecommendationLabel(input.title)) return false;
  return quotesAllowAlertDispatch({ quotesFresh: input.quotesFresh, tasiStale: input.tasiStale, now });
}

export function prepareSessionAlert<T extends TitledAlert>(
  alert: T,
  input: { quotesFresh: boolean; tasiStale?: boolean; now?: Date },
): T {
  const now = input.now ?? new Date();
  let title = sessionAlertTitle(alert.title, now);
  const stale = isTasiTradingHours(now) && (!input.quotesFresh || Boolean(input.tasiStale));
  if (stale) title = tagStaleAlertTitle(title);
  return title === alert.title ? alert : { ...alert, title };
}

export function prepareSessionAlerts<T extends TitledAlert>(
  alerts: T[],
  input: { quotesFresh: boolean; tasiStale?: boolean; now?: Date },
): T[] {
  return alerts.map((alert) => prepareSessionAlert(alert, input));
}
