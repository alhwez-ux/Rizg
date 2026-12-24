import { isPostCloseSession } from "@/lib/tasiClock";

/** One saved list per section, session day, and Shariah filter. */

type PinRecord<T> = { day: string; filter: string; rows: T[] };

const memory = new Map<string, PinRecord<unknown>>();

/** Last Tadawul session in Riyadh: before 09:30 belongs to the previous day, and Fri/Sat roll back to Thursday. */
export function closedSessionDay(now = new Date()): string {
  const riyadh = new Date(now.getTime() + 3 * 3_600_000);
  let day = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes() < 570 ? new Date(riyadh.getTime() - 86_400_000) : riyadh;
  const weekday = day.getUTCDay();
  if (weekday === 5 || weekday === 6) day = new Date(day.getTime() - (weekday - 4) * 86_400_000);
  return day.toISOString().slice(0, 10);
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

const CLOSE_PRICE_FIELDS = ["close_price", "last_price", "change_percent", "entry_price", "target_price", "stop_loss"] as const;

/** Keep the pinned names, and copy a corrected close onto the same symbol. */
function refreshClosePrices<T extends { symbol: string }>(
  section: string,
  day: string,
  filter: string,
  saved: T[],
  incoming: T[],
): T[] {
  if (incoming.length === 0) return saved;
  const bySymbol = new Map(incoming.map((row) => [row.symbol.trim().toUpperCase(), row]));
  let changed = false;
  const next = saved.map((row) => {
    const fresh = bySymbol.get(row.symbol.trim().toUpperCase());
    if (!fresh) return row;
    const current = row as T & Record<string, unknown>;
    const update = fresh as T & Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    let rowChanged = false;
    for (const field of CLOSE_PRICE_FIELDS) {
      if (update[field] === undefined || update[field] === current[field]) continue;
      patch[field] = update[field];
      rowChanged = true;
    }
    const merged = { ...current, ...patch };
    if (!rowChanged) return row;
    changed = true;
    return merged as T;
  });
  if (!changed) return saved;
  memory.set(pinId(section, filter), { day, filter, rows: next });
  writeStored(section, day, filter, next);
  return next;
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
  if (saved) {
    if (section === "close-recommendations") return refreshClosePrices(section, options.day, filter, saved, incoming);
    return saved;
  }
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
