/** Fixed alert clock: 24-hour HH:mm and the Gregorian day in Asia/Riyadh, Latin digits. */

const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;

const MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
] as const;

export function formatAlertStamp(at: string | Date): string {
  const date = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  const shifted = new Date(date.getTime() + RIYADH_OFFSET_MS);
  const hour = String(shifted.getUTCHours()).padStart(2, "0");
  const minute = String(shifted.getUTCMinutes()).padStart(2, "0");
  const day = String(shifted.getUTCDate());
  const month = MONTHS[shifted.getUTCMonth()] ?? "";
  const year = String(shifted.getUTCFullYear());
  return `${hour}:${minute} · ${day} ${month} ${year}`;
}

const firstSeenAt = new Map<string, string>();

export function rememberAlertAt(id: string, at: string | undefined, now: () => Date = () => new Date()): string {
  const key = id.trim();
  const incoming = validIso(at);
  if (incoming) {
    firstSeenAt.set(key, incoming);
    return incoming;
  }
  const kept = key ? firstSeenAt.get(key) : undefined;
  if (kept) return kept;
  const stamped = now().toISOString();
  if (key) firstSeenAt.set(key, stamped);
  return stamped;
}

function validIso(at: string | undefined): string | null {
  const text = String(at || "").trim();
  if (!text) return null;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return text;
}

/** Text shown on an alert row: the fixed clock and date, then the original message. */
export function alertMessageLine(time: string, message: string): string {
  const stamp = time.trim();
  const body = message.trim();
  if (!stamp) return body;
  if (!body) return stamp;
  if (body.includes(stamp)) return body;
  return `\u2066${stamp}\u2069 — ${body}`;
}
