import { apiFetch } from "@/lib/api";
import { DEFAULT_CAPITAL, PAPER_KEY, type ClosedTrade, type PaperBook, type PaperPosition } from "@/lib/paperPortfolio";

/**
 * Raw book sync across browsers/devices. Only trade data is synced; UI state (collapse toggles,
 * filters, layout) never enters the doc. Records merge by updatedAt → rev → tombstone, so a stale
 * device cannot bring back a deleted lot.
 */

const META_KEY = "rizg-paper-sync";
const PUSH_DEBOUNCE_MS = 800;
const PULL_INTERVAL_MS = 60_000;

export type SyncStatus = "synced" | "pending" | "conflict";
export const SYNC_STATUS_LABEL: Record<SyncStatus, string> = {
  synced: "متزامن",
  pending: "بانتظار المزامنة",
  conflict: "تعارض",
};

interface SyncRecord {
  kind: "open" | "closed";
  data: PaperPosition | ClosedTrade | null;
  updatedAt: number;
  rev: number;
  deletedAt?: number;
}

interface SyncDoc {
  capital: { value: number; updatedAt: number } | null;
  records: Record<string, SyncRecord>;
}

interface SyncMeta {
  doc: SyncDoc;
  dirty: boolean;
}

let status: SyncStatus = "synced";
let pushTimer: number | null = null;
let inflight = false;
const statusListeners = new Set<(next: SyncStatus) => void>();
const bookListeners = new Set<(book: PaperBook) => void>();

function setStatus(next: SyncStatus): void {
  if (status === next) return;
  status = next;
  statusListeners.forEach((listener) => listener(next));
}

export function syncStatus(): SyncStatus {
  return status;
}

export function subscribeSyncStatus(listener: (next: SyncStatus) => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

/** Fires when a newer book arrives from another device or tab. */
export function subscribeRemoteBook(listener: (book: PaperBook) => void): () => void {
  bookListeners.add(listener);
  return () => bookListeners.delete(listener);
}

function readMeta(): SyncMeta {
  try {
    const raw = JSON.parse(window.localStorage.getItem(META_KEY) || "null") as SyncMeta | null;
    if (raw && raw.doc && typeof raw.doc.records === "object") return raw;
  } catch {
    /* start a fresh meta */
  }
  return { doc: { capital: null, records: {} }, dirty: false };
}

function writeMeta(meta: SyncMeta): void {
  try {
    window.localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    /* sync retries from the in-memory book next time */
  }
}

function stamp(record: SyncRecord): [number, number, number] {
  return [Math.max(record.updatedAt || 0, record.deletedAt || 0), record.rev || 0, record.deletedAt ? 1 : 0];
}

function newer(left: SyncRecord, right: SyncRecord): boolean {
  const a = stamp(left);
  const b = stamp(right);
  return a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2];
}

function mergeDocs(local: SyncDoc, remote: SyncDoc): SyncDoc {
  const records = { ...local.records };
  for (const [key, record] of Object.entries(remote.records ?? {})) {
    const prior = records[key];
    if (!prior || newer(record, prior)) records[key] = record;
  }
  const capital =
    remote.capital && (!local.capital || remote.capital.updatedAt > local.capital.updatedAt) ? remote.capital : local.capital;
  return { capital, records };
}

function bookFromDoc(doc: SyncDoc): PaperBook {
  const positions: PaperPosition[] = [];
  const closed: ClosedTrade[] = [];
  for (const record of Object.values(doc.records)) {
    if (record.deletedAt || !record.data) continue;
    if (record.kind === "open") positions.push(record.data);
    else closed.push(record.data as ClosedTrade);
  }
  positions.sort((a, b) => (a.openedAt < b.openedAt ? -1 : a.openedAt > b.openedAt ? 1 : a.id.localeCompare(b.id)));
  closed.sort((a, b) => (a.closedAt < b.closedAt ? 1 : a.closedAt > b.closedAt ? -1 : a.id.localeCompare(b.id)));
  return { capital: doc.capital?.value ?? DEFAULT_CAPITAL, positions, closed };
}

function sameData(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Stamp every add/edit/delete in the book against the last synced doc, then schedule a push. */
export function recordLocalBook(book: PaperBook, now = Date.now()): void {
  if (typeof window === "undefined") return;
  const meta = readMeta();
  const records = { ...meta.doc.records };
  const seen = new Set<string>();
  let changed = false;
  const touch = (kind: SyncRecord["kind"], item: PaperPosition | ClosedTrade) => {
    const key = `${kind}:${item.id}`;
    seen.add(key);
    const prior = records[key];
    if (prior && !prior.deletedAt && sameData(prior.data, item)) return;
    records[key] = { kind, data: item, updatedAt: now, rev: (prior?.rev ?? 0) + 1 };
    changed = true;
  };
  book.positions.forEach((item) => touch("open", item));
  book.closed.forEach((item) => touch("closed", item));
  for (const [key, record] of Object.entries(records)) {
    if (seen.has(key) || record.deletedAt) continue;
    records[key] = { ...record, data: null, deletedAt: now, rev: record.rev + 1 };
    changed = true;
  }
  let capital = meta.doc.capital;
  if (!capital) {
    capital = { value: book.capital, updatedAt: 0 };
  } else if (capital.value !== book.capital) {
    capital = { value: book.capital, updatedAt: now };
    changed = true;
  }
  if (!changed) {
    if (!meta.doc.capital) writeMeta({ ...meta, doc: { ...meta.doc, capital } });
    return;
  }
  writeMeta({ doc: { capital, records }, dirty: true });
  setStatus("pending");
  schedulePush();
}

function applyServer(doc: SyncDoc, conflicts: number): void {
  const meta = readMeta();
  const merged = mergeDocs(meta.doc, doc);
  const stillDirty = Object.entries(merged.records).some(([key, record]) => {
    const server = doc.records?.[key];
    return !server || newer(record, server);
  });
  writeMeta({ doc: merged, dirty: stillDirty });
  const book = bookFromDoc(merged);
  let current: string | null = null;
  try {
    current = window.localStorage.getItem(PAPER_KEY);
    const next = JSON.stringify(book);
    if (current !== next) {
      window.localStorage.setItem(PAPER_KEY, next);
      bookListeners.forEach((listener) => listener(book));
    }
  } catch {
    /* the open page keeps its book */
  }
  setStatus(conflicts > 0 ? "conflict" : stillDirty ? "pending" : "synced");
  if (stillDirty) schedulePush();
}

function schedulePush(): void {
  if (pushTimer != null) window.clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => {
    pushTimer = null;
    void push();
  }, PUSH_DEBOUNCE_MS);
}

async function push(): Promise<void> {
  if (inflight) {
    schedulePush();
    return;
  }
  inflight = true;
  try {
    const meta = readMeta();
    const response = await apiFetch("/api/v1/portfolio/sync", { method: "PUT", body: JSON.stringify({ doc: meta.doc }) });
    if (!response.ok) throw new Error(String(response.status));
    const body = (await response.json()) as { doc: SyncDoc; conflicts?: number };
    applyServer(body.doc, body.conflicts ?? 0);
  } catch {
    setStatus("pending");
  } finally {
    inflight = false;
  }
}

export async function pullBook(): Promise<void> {
  if (typeof window === "undefined" || inflight) return;
  inflight = true;
  try {
    const response = await apiFetch("/api/v1/portfolio/sync");
    if (!response.ok) throw new Error(String(response.status));
    const body = (await response.json()) as { doc: SyncDoc };
    inflight = false;
    applyServer(body.doc, 0);
  } catch {
    if (readMeta().dirty) setStatus("pending");
  } finally {
    inflight = false;
  }
}

/** Start background sync for this page. Returns a stop function. */
export function startPortfolioSync(): () => void {
  if (typeof window === "undefined") return () => undefined;
  if (readMeta().dirty) setStatus("pending");
  void pullBook();
  const onVisible = () => {
    if (document.visibilityState === "visible") void pullBook();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== PAPER_KEY || event.newValue == null) return;
    try {
      const book = JSON.parse(event.newValue) as PaperBook;
      bookListeners.forEach((listener) => listener(book));
    } catch {
      /* ignore a partial write from another tab */
    }
  };
  const timer = window.setInterval(onVisible, PULL_INTERVAL_MS);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);
  window.addEventListener("storage", onStorage);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", onVisible);
    window.removeEventListener("storage", onStorage);
  };
}
