import { apiFetch } from "@/lib/api";
import { SHARIAH_ASSIGNMENTS_EVENT } from "@/lib/shariahAssignments";
import type { ComplianceStatusLabel } from "@/prisma/tasiUniverse";

const STORAGE_KEY = "rizg-shariah-overrides";
const STATUSES = new Set<ComplianceStatusLabel>(["PURE", "MIXED", "PROHIBITED"]);

export interface ShariahOverrideRow {
  symbol: string;
  name: string;
  status: ComplianceStatusLabel | null;
  listedStatus: ComplianceStatusLabel | null;
  overridden: boolean;
  note: string;
  updatedAt: string;
}

export type ShariahOverrideResult = { ok: true; row: ShariahOverrideRow } | { ok: false; message: string };

const memory = new Map<string, ComplianceStatusLabel>();
let hydrated = false;
let syncing: Promise<ShariahOverrideRow[]> | null = null;

function asStatus(value: unknown): ComplianceStatusLabel | null {
  const upper = String(value ?? "").trim().toUpperCase();
  return STATUSES.has(upper as ComplianceStatusLabel) ? (upper as ComplianceStatusLabel) : null;
}

export function parseOverrideRow(raw: unknown): ShariahOverrideRow | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const symbol = String(item.symbol ?? "").trim().toUpperCase();
  if (!/^\d{4}$/.test(symbol)) return null;
  return {
    symbol,
    name: String(item.name ?? "").trim(),
    status: asStatus(item.status),
    listedStatus: asStatus(item.listed_status),
    overridden: item.overridden === true,
    note: String(item.note ?? "").trim(),
    updatedAt: String(item.updated_at ?? "").trim(),
  };
}

function hydrate(): void {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      const symbol = String((item as { symbol?: unknown })?.symbol ?? "").trim().toUpperCase();
      const status = asStatus((item as { status?: unknown })?.status);
      if (symbol && status) memory.set(symbol, status);
    }
  } catch {
    /* the server list replaces it on the next sync */
  }
}

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    const items = [...memory.entries()].map(([symbol, status]) => ({ symbol, status }));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    /* the open page still uses the in-memory list */
  }
  window.dispatchEvent(new CustomEvent(SHARIAH_ASSIGNMENTS_EVENT));
}

/** Manual reclassification for this symbol; it wins over Dr. Al-Osaimee's list and the screen. */
export function readShariahOverride(symbol: string): ComplianceStatusLabel | null {
  hydrate();
  return memory.get(symbol.trim().toUpperCase()) ?? null;
}

export function replaceShariahOverrides(rows: Array<Pick<ShariahOverrideRow, "symbol" | "status" | "overridden">>): boolean {
  hydrate();
  const next = new Map<string, ComplianceStatusLabel>();
  for (const row of rows) {
    if (row.overridden && row.status) next.set(row.symbol, row.status);
  }
  const same = next.size === memory.size && [...next].every(([symbol, status]) => memory.get(symbol) === status);
  if (same) return false;
  memory.clear();
  next.forEach((status, symbol) => memory.set(symbol, status));
  persist();
  return true;
}

function applyRow(row: ShariahOverrideRow): void {
  hydrate();
  if (row.overridden && row.status) memory.set(row.symbol, row.status);
  else memory.delete(row.symbol);
  persist();
}

export function syncShariahOverrides(): Promise<ShariahOverrideRow[]> {
  if (typeof window === "undefined") return Promise.resolve([]);
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      const response = await apiFetch("/api/v1/compliance/overrides", { timeoutMs: 8_000 });
      if (!response.ok) return [];
      const body = (await response.json()) as { items?: unknown };
      if (!Array.isArray(body.items)) return [];
      const rows = body.items.map(parseOverrideRow).filter((row): row is ShariahOverrideRow => row !== null);
      replaceShariahOverrides(rows);
      return rows;
    } catch {
      return [];
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

async function send(path: string, init: RequestInit): Promise<ShariahOverrideResult> {
  try {
    const response = await apiFetch(path, { ...init, timeoutMs: 8_000 });
    const body = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const detail = body && typeof body === "object" ? (body as { detail?: unknown }).detail : null;
      return { ok: false, message: typeof detail === "string" ? detail : "تعذر حفظ التصنيف" };
    }
    const row = parseOverrideRow(body);
    if (!row) return { ok: false, message: "تعذر قراءة رد الخادم" };
    if (init.method !== "GET") applyRow(row);
    return { ok: true, row };
  } catch {
    return { ok: false, message: "الخادم المحلي غير متاح" };
  }
}

export function fetchShariahOverride(symbol: string): Promise<ShariahOverrideResult> {
  return send(`/api/v1/compliance/overrides/${encodeURIComponent(symbol.trim())}`, { method: "GET" });
}

export function saveShariahOverride(symbol: string, status: ComplianceStatusLabel, note?: string, name?: string): Promise<ShariahOverrideResult> {
  return send(`/api/v1/compliance/overrides/${encodeURIComponent(symbol.trim())}`, {
    method: "PUT",
    body: JSON.stringify({ status, note: note?.trim() || null, name: name || null }),
  });
}

export function clearShariahOverride(symbol: string): Promise<ShariahOverrideResult> {
  return send(`/api/v1/compliance/overrides/${encodeURIComponent(symbol.trim())}`, { method: "DELETE" });
}
