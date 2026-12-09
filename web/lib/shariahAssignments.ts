import { apiFetch } from "@/lib/api";
import type { ComplianceStatusLabel } from "@/prisma/tasiUniverse";

export const SHARIAH_ASSIGNMENTS_EVENT = "rizg-shariah-assignments";
const STORAGE_KEY = "rizg-shariah-assignments";

const STATUSES = new Set<ComplianceStatusLabel>(["PURE", "MIXED", "PROHIBITED"]);

const memory = new Map<string, ComplianceStatusLabel>();
let hydrated = false;
let syncing: Promise<void> | null = null;

function asStatus(value: unknown): ComplianceStatusLabel | null {
  const raw = String(value ?? "").trim();
  const upper = raw.toUpperCase();
  if (STATUSES.has(upper as ComplianceStatusLabel)) return upper as ComplianceStatusLabel;
  if (raw === "نقي" || raw === "نقية") return "PURE";
  if (raw === "مختلط" || raw === "مختلطة") return "MIXED";
  if (raw === "محرم" || raw === "محرّم" || raw === "محرمة" || raw === "محرّمة") return "PROHIBITED";
  return null;
}

function hydrate(): void {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const symbol = String((item as { symbol?: unknown }).symbol ?? "").trim().toUpperCase();
      const status = asStatus((item as { status?: unknown }).status);
      if (symbol && status) memory.set(symbol, status);
    }
  } catch {
    /* the in-memory list still accepts a classification chosen in this visit */
  }
}

function persist(): void {
  if (typeof window === "undefined") return;
  const items = [...memory.entries()].map(([symbol, status]) => ({ symbol, status }));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    /* the open card still shows the classification chosen just now */
  }
  window.dispatchEvent(new CustomEvent(SHARIAH_ASSIGNMENTS_EVENT));
}

export function readUserShariah(symbol: string): ComplianceStatusLabel | null {
  hydrate();
  return memory.get(symbol.trim().toUpperCase()) ?? null;
}

export function writeUserShariah(symbol: string, status: ComplianceStatusLabel): void {
  hydrate();
  memory.set(symbol.trim().toUpperCase(), status);
  persist();
}

export function statusFromLists(
  universeStatus: ComplianceStatusLabel | null,
  assigned: ComplianceStatusLabel | null,
): ComplianceStatusLabel | null {
  return universeStatus ?? assigned;
}

export async function publishShariahAssignment(symbol: string, status: ComplianceStatusLabel, name?: string | null): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    await apiFetch("/api/v1/compliance/assignments", {
      method: "POST",
      body: JSON.stringify({ symbol, status, name: name ?? null }),
      timeoutMs: 8_000,
    });
  } catch {
    /* the browser list already holds the classification */
  }
}

export function syncShariahAssignments(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      const response = await apiFetch("/api/v1/compliance/assignments", { timeoutMs: 8_000 });
      if (!response.ok) return;
      const body = (await response.json()) as { items?: unknown };
      if (!Array.isArray(body.items)) return;
      hydrate();
      let changed = false;
      for (const item of body.items) {
        if (!item || typeof item !== "object") continue;
        const symbol = String((item as { symbol?: unknown }).symbol ?? "").trim().toUpperCase();
        const status = asStatus((item as { status?: unknown }).status);
        if (!symbol || !status || memory.get(symbol) === status) continue;
        memory.set(symbol, status);
        changed = true;
      }
      if (changed) persist();
    } catch {
      /* a platform list that is still loading leaves the saved browser list in place */
    }
  })();
  return syncing;
}
