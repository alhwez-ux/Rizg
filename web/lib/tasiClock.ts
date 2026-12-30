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

/** Last Sunday–Thursday session whose close is final (15:30 Asia/Riyadh). */
export function latestCompletedSession(moment: Date = new Date()): string {
  const riyadh = nowRiyadh(moment);
  const weekday = riyadh.getUTCDay();
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  if (weekday !== 5 && weekday !== 6 && minutes >= 15 * 60 + 30) return riyadh.toISOString().slice(0, 10);
  const day = new Date(riyadh.getTime() - 86_400_000);
  while (day.getUTCDay() === 5 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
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

export type RecommendationWindowId = "postclose" | "preopen" | "launch" | "session";

export interface RecommendationWindow {
  id: RecommendationWindowId;
  label: "توصيات ما بعد الإغلاق" | "توصيات ما قبل الافتتاح" | "انطلاق التوصيات (نشط)" | "جلسة التداول";
  nextLabel: "ما قبل الافتتاح" | "الانطلاق" | "ما بعد الإغلاق";
  countdownKind: "next" | "ends";
  remainingMs: number;
}

function riyadhMinutes(moment: Date): { weekday: number; minutes: number; riyadh: Date } {
  const riyadh = nowRiyadh(moment);
  return {
    weekday: riyadh.getUTCDay(),
    minutes: riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes(),
    riyadh,
  };
}

function msUntilRiyadh(moment: Date, hour: number, minute: number, dayOffset = 0): number {
  const { riyadh } = riyadhMinutes(moment);
  const target = Date.UTC(riyadh.getUTCFullYear(), riyadh.getUTCMonth(), riyadh.getUTCDate() + dayOffset, hour, minute, 0, 0);
  return Math.max(0, target - riyadh.getTime());
}

function nextWeekdayOffset(weekday: number, minutes: number, targetMinutes: number): number {
  if (weekday === 5) return 2;
  if (weekday === 6) return 1;
  if (minutes >= targetMinutes) {
    if (weekday === 4) return 3;
    return 1;
  }
  return 0;
}

/** Recommendation windows in Asia/Riyadh, independent of the TASI auction clock. */
export function recommendationWindow(moment: Date = new Date()): RecommendationWindow {
  const { weekday, minutes } = riyadhMinutes(moment);
  const weekend = weekday === 5 || weekday === 6;
  if (weekend || minutes >= 15 * 60 + 30 || minutes < 9 * 60) {
    const dayOffset = weekend || minutes >= 15 * 60 + 30 ? nextWeekdayOffset(weekday, minutes, 9 * 60) : 0;
    return {
      id: "postclose",
      label: "توصيات ما بعد الإغلاق",
      nextLabel: "ما قبل الافتتاح",
      countdownKind: "next",
      remainingMs: msUntilRiyadh(moment, 9, 0, dayOffset),
    };
  }
  if (minutes < 9 * 60 + 30) {
    return {
      id: "preopen",
      label: "توصيات ما قبل الافتتاح",
      nextLabel: "الانطلاق",
      countdownKind: "next",
      remainingMs: msUntilRiyadh(moment, 9, 30),
    };
  }
  if (minutes < 10 * 60 + 15) {
    return {
      id: "launch",
      label: "انطلاق التوصيات (نشط)",
      nextLabel: "الانطلاق",
      countdownKind: "ends",
      remainingMs: msUntilRiyadh(moment, 10, 15),
    };
  }
  return {
    id: "session",
    label: "جلسة التداول",
    nextLabel: "ما بعد الإغلاق",
    countdownKind: "next",
    remainingMs: msUntilRiyadh(moment, 15, 30),
  };
}

export function formatRecommendationCountdown(remainingMs: number): string {
  const totalMin = Math.max(0, Math.ceil(remainingMs / 60_000));
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  if (hours > 0) return `${hours}س ${minutes}د`;
  return `${minutes}د`;
}

export function recommendationWindowLine(moment: Date = new Date()): string {
  const window = recommendationWindow(moment);
  const clock = formatRecommendationCountdown(window.remainingMs);
  if (window.countdownKind === "ends") return `${window.label} · ينتهي خلال ${clock}`;
  return `${window.label} · التالي ${window.nextLabel} خلال ${clock}`;
}

export function recommendationsNavLabel(moment: Date = new Date()): RecommendationWindow["label"] {
  return recommendationWindow(moment).label;
}
