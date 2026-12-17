import { isPostCloseSession } from "@/lib/tasiClock";

/** One saved list per section, session day, and Shariah filter. */

type PinRecord<T> = { day: string; filter: string; rows: T[] };

const memory = new Map<string, PinRecord<unknown>>();

export function closedSessionDay(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(now);
}

export function resetClosedPins(): void {
  memory.clear();
}

function pinId(section: string, filter: string): string {
  return `${section}:${filter}`;
}

function storageKey(section: string, day: string, filter: string): string {
  return `rizg-closed-pin:${section}:${day}:${filter}`;
}

function readStored<T>(section: string, day: string, filter: string): T[] | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey(section, day, filter));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { rows?: unknown };
    if (!Array.isArray(parsed.rows) || parsed.rows.length === 0) return null;
    return parsed.rows as T[];
  } catch {
    return null;
  }
}

function writeStored<T>(section: string, day: string, filter: string, rows: T[]): void {
  if (typeof window === "undefined") return;
  try {
    if (rows.length === 0) {
      window.sessionStorage.removeItem(storageKey(section, day, filter));
      return;
    }
    window.sessionStorage.setItem(storageKey(section, day, filter), JSON.stringify({ rows }));
  } catch {
    /* a full store still leaves the in-memory pin */
  }
}

function clearStored(section: string, day: string, filter: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(storageKey(section, day, filter));
  } catch {
    /* ignore */
  }
}

function savedRows<T extends { symbol: string }>(section: string, day: string, filter: string): T[] | null {
  const current = memory.get(pinId(section, filter)) as PinRecord<T> | undefined;
  if (current && current.day === day && current.filter === filter && current.rows.length > 0) return current.rows;
  const stored = readStored<T>(section, day, filter);
  if (!stored) return null;
  memory.set(pinId(section, filter), { day, filter, rows: stored });
  return stored;
}

/**
 * While the market is closed, keep the saved row membership.
 * A forced scan replaces it. A filter or session-day change starts a new pin.
 * An empty tick does not erase a list that is already saved.
 */
export function holdClosedRows<T extends { symbol: string }>(
  section: string,
  incoming: T[],
  options: { closed: boolean; day: string; filter?: string; force?: boolean },
): T[] {
  const filter = options.filter ?? "";
  const id = pinId(section, filter);
  if (!options.closed) {
    memory.delete(id);
    clearStored(section, options.day, filter);
    return incoming;
  }
  if (options.force) {
    memory.set(id, { day: options.day, filter, rows: incoming });
    writeStored(section, options.day, filter, incoming);
    return incoming;
  }
  const saved = savedRows<T>(section, options.day, filter);
  if (saved) return saved;
  if (incoming.length === 0) return incoming;
  memory.set(id, { day: options.day, filter, rows: incoming });
  writeStored(section, options.day, filter, incoming);
  return incoming;
}

export function hasClosedPin(section: string, day: string, filter = ""): boolean {
  return savedRows(section, day, filter) != null;
}

export function stabilizeClosedPayload<T extends { symbol: string }, P extends { data: T[]; count?: number }>(
  section: string,
  payload: P,
  force = false,
  now = new Date(),
): P {
  const data = holdClosedRows(section, payload.data ?? [], {
    closed: isPostCloseSession(now),
    day: closedSessionDay(now),
    force,
  });
  if (data === payload.data) return payload;
  return { ...payload, data, count: data.length };
}
