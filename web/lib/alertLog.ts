import type { MarketAlert } from "@/lib/notifications";
import { riyadhSessionDay } from "@/lib/surgeSession";

const LOG_KEY = "rizg-alert-log";
const DELETED_KEY = "rizg-deleted-alerts";
const TODAY_KEY = "rizg-today-alerts";
export const TODAY_ALERTS_EVENT = "rizg-today-alerts";

export function mergeAlerts(stored: MarketAlert[], incoming: MarketAlert[], deleted: Set<string>): MarketAlert[] {
  const byId = new Map<string, MarketAlert>();
  for (const item of stored) {
    if (!item?.id || deleted.has(item.id)) continue;
    byId.set(item.id, item);
  }
  for (const item of incoming) {
    if (!item?.id || deleted.has(item.id)) continue;
    const prior = byId.get(item.id);
    byId.set(item.id, prior ? { ...item, at: prior.at, time: prior.time } : item);
  }
  return [...byId.values()].sort((left, right) => (left.at < right.at ? 1 : left.at > right.at ? -1 : left.id.localeCompare(right.id)));
}

function readDeleted(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = JSON.parse(window.localStorage.getItem(DELETED_KEY) || "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.map((item) => String(item)) : []);
  } catch {
    return new Set();
  }
}

function writeDeleted(ids: Set<string>): void {
  try {
    window.localStorage.setItem(DELETED_KEY, JSON.stringify([...ids]));
  } catch {
    /* the visible list still drops the alert for this visit */
  }
}

export function readAlertLog(): MarketAlert[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(LOG_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is MarketAlert => Boolean(item && typeof item === "object" && typeof (item as MarketAlert).id === "string"));
  } catch {
    return [];
  }
}

function writeAlertLog(alerts: MarketAlert[]): void {
  try {
    window.localStorage.setItem(LOG_KEY, JSON.stringify(alerts));
  } catch {
    /* the in-memory log still shows until the next reload */
  }
}

export function keepSessionAlerts(alerts: MarketAlert[], now = new Date()): MarketAlert[] {
  const day = riyadhSessionDay(now);
  return alerts.filter((item) => {
    const stamp = new Date(item.at);
    return !Number.isNaN(stamp.getTime()) && riyadhSessionDay(stamp) === day;
  });
}

function validAlerts(value: unknown): MarketAlert[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is MarketAlert => Boolean(item && typeof item === "object" && typeof (item as MarketAlert).id === "string"));
}

/** The today screen keeps every alert still shown in the instant log, plus any already saved today. */
export function shownAlertsForSession(saved: MarketAlert[], shown: MarketAlert[]): MarketAlert[] {
  return mergeAlerts(saved, shown, new Set());
}

export function readTodayAlerts(now = new Date()): MarketAlert[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(TODAY_KEY) || "null") as { day?: unknown; alerts?: unknown } | null;
    if (!raw || raw.day !== riyadhSessionDay(now)) return [];
    return validAlerts(raw.alerts);
  } catch {
    return [];
  }
}

export function rememberTodayAlerts(incoming: MarketAlert[], now = new Date()): MarketAlert[] {
  const kept = shownAlertsForSession(readTodayAlerts(now), incoming);
  const previous = readTodayAlerts(now);
  const changed = previous.length !== kept.length || previous.some((item, index) => item.id !== kept[index]?.id || item.message !== kept[index]?.message);
  if (changed) {
    try {
      window.localStorage.setItem(TODAY_KEY, JSON.stringify({ day: riyadhSessionDay(now), alerts: kept }));
    } catch {
      /* the open page still shows the alerts gathered this visit */
    }
  }
  if (changed && typeof window !== "undefined") window.dispatchEvent(new CustomEvent(TODAY_ALERTS_EVENT));
  return kept;
}

export function mergeAlertLog(incoming: MarketAlert[]): MarketAlert[] {
  const merged = mergeAlerts(readAlertLog(), incoming, readDeleted());
  writeAlertLog(merged);
  rememberTodayAlerts(merged);
  return merged;
}

export function deleteAlertLog(ids: string[]): MarketAlert[] {
  const deleted = readDeleted();
  ids.forEach((id) => deleted.add(id));
  writeDeleted(deleted);
  const remaining = readAlertLog().filter((item) => !deleted.has(item.id));
  writeAlertLog(remaining);
  return remaining;
}
