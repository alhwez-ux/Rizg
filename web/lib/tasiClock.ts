/** TASI session clock (Asia/Riyadh). Matches backend `app.services.tasi_clock`. */

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

export type TasiPhase = "weekend" | "closed" | "preopen" | "open" | "auction";

const PHASE_LABEL: Record<TasiPhase, string> = {
  weekend: "عطلة تاسي",
  closed: "السوق مغلق",
  preopen: "تجهيز الافتتاح",
  open: "جلسة تداول",
  auction: "مزاد الإغلاق",
};

export function nowRiyadh(moment: Date = new Date()): Date {
  return new Date(moment.getTime() + RIYADH_OFFSET_MS);
}

export function tasiSessionPhase(moment: Date = new Date()): TasiPhase {
  const riyadh = nowRiyadh(moment);
  const weekday = riyadh.getUTCDay();
  if (weekday === 5 || weekday === 6) return "weekend";
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  if (minutes < 9 * 60 + 30) return "closed";
  if (minutes < 10 * 60) return "preopen";
  if (minutes <= 15 * 60) return "open";
  if (minutes < 15 * 60 + 30) return "auction";
  return "closed";
}

export function isTasiLiveSession(moment: Date = new Date()): boolean {
  return tasiSessionPhase(moment) === "open";
}

export function tasiPhaseLabel(phase: TasiPhase): string {
  return PHASE_LABEL[phase];
}

/** Header labels next to the TASI print. */
export function tasiHeaderPhaseLabel(moment: Date = new Date()): "تداول مستمر" | "مزاد الإغلاق" | "بعد الإغلاق" | "مغلق" | "مزاد الافتتاح" {
  const phase = tasiSessionPhase(moment);
  if (phase === "open") return "تداول مستمر";
  if (phase === "auction") return "مزاد الإغلاق";
  if (phase === "preopen") return "مزاد الافتتاح";
  if (phase === "weekend") return "مغلق";
  const riyadh = nowRiyadh(moment);
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  return minutes >= 15 * 60 + 30 ? "بعد الإغلاق" : "مغلق";
}

/** Freshness badge for the canonical 127.0.0.1:4000 feed. */
export function feedFreshnessBadge(live: boolean, moment: Date = new Date()): "محدّث" | "غير محدّث" | "مزاد · غير نهائي" | "إغلاق" {
  const phase = tasiSessionPhase(moment);
  if (phase === "auction") return "مزاد · غير نهائي";
  if (phase === "open" || phase === "preopen") return live ? "محدّث" : "غير محدّث";
  return "إغلاق";
}

export function formatRiyadhClock(moment: Date = new Date()): string {
  return moment.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function recommendationButtonLabel(live: boolean): "توصيات لحظية" | "توصيات الإغلاق" {
  return live ? "توصيات لحظية" : "توصيات الإغلاق";
}

/** Sidebar label for the close-recommendations slot.
 * Continuous trading opens 10:00 Asia/Riyadh, so the prior 30 minutes (09:30–10:00, the pre-open phase) use the pre-open label. */
/** True outside the session, including after the 15:30 close and before the next open. */
export function isPostCloseSession(moment: Date = new Date()): boolean {
  const phase = tasiSessionPhase(moment);
  return phase === "closed" || phase === "weekend";
}

/** The 09:30–10:00 Asia/Riyadh auction, when pre-open recommendations are the active book. */
export function isPreOpenSession(moment: Date = new Date()): boolean {
  return tasiSessionPhase(moment) === "preopen";
}

/** Pre-open, continuous trading, and the closing auction — the window that publishes انطلاقة لحظية. */
export function isSurgeSession(moment: Date = new Date()): boolean {
  const phase = tasiSessionPhase(moment);
  return phase === "preopen" || phase === "open" || phase === "auction";
}

export function recommendationsNavLabel(moment: Date = new Date()): "توصيات ما قبل الافتتاح" | "توصيات الاغلاق" {
  return tasiSessionPhase(moment) === "preopen" ? "توصيات ما قبل الافتتاح" : "توصيات الاغلاق";
}
