import { TASI_COMPLIANCE_UNIVERSE, type ComplianceStatusLabel } from "@/prisma/tasiUniverse";

import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, saveUserShariah, shariahStatus } from "@/lib/shariah";

export const CATALOGUE_ADDITIONS_EVENT = "rizg-catalogue-additions";

const STORAGE_KEY = "rizg-catalogue-additions";
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const UNIVERSE = new Set(TASI_COMPLIANCE_UNIVERSE.map((item) => item.symbol));

export type CatalogueAddStatus = "PURE" | "MIXED" | "PERMISSIBLE";

export type CatalogueAddition = {
  symbol: string;
  name: string;
};

export type CatalogueAddResult =
  | { ok: true; symbol: string; name: string; classificationSaved: boolean }
  | { ok: false };

const memory = new Map<string, string>();
let opened = false;
let hydrated = false;

function latinDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)));
}

function cleanName(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function load(): void {
  if (!opened || hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const symbol = latinDigits(String((item as { symbol?: unknown }).symbol ?? ""))
        .trim()
        .toUpperCase();
      const name = cleanName(String((item as { name?: unknown }).name ?? ""));
      if (symbol && name) memory.set(symbol, name);
    }
  } catch {
    /* a name typed in this visit still stays in memory */
  }
}

function persist(): void {
  if (typeof window === "undefined") return;
  const items = [...memory.entries()].map(([symbol, name]) => ({ symbol, name }));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    /* the open list still shows the name fixed in this visit */
  }
  window.dispatchEvent(new CustomEvent(CATALOGUE_ADDITIONS_EVENT));
}

/** Load saved names after the first paint so the server and browser markup match. */
export function prepareCatalogueAdditions(): void {
  opened = true;
  load();
}

export function catalogueFixedName(symbol: string): string {
  load();
  return memory.get(latinDigits(symbol).trim().toUpperCase()) ?? "";
}

export function catalogueNameLocked(symbol: string): boolean {
  return catalogueFixedName(symbol) !== "";
}

export function catalogueFixedNames(): Array<{ symbol: string; name: string }> {
  load();
  return [...memory.entries()].map(([symbol, name]) => ({ symbol, name }));
}

function storedStatus(status: CatalogueAddStatus): ComplianceStatusLabel {
  return status === "MIXED" ? "MIXED" : "PURE";
}

/**
 * Fix a company name on the catalogue. A new symbol also stores نقية / مباحة / مختلطة.
 * An existing Dr. Al-Osaimee reading is left as it is. محرّم، الصناديق، غير المدرج،
 * والصكوك والسندات لا تُضاف.
 */
export function addCatalogueCompany(input: { symbol: string; name: string; status: CatalogueAddStatus }): CatalogueAddResult {
  prepareCatalogueAdditions();
  const symbol = latinDigits(input.symbol).trim().toUpperCase();
  const name = cleanName(input.name);
  if (!/^[1-8]\d{3}$/.test(symbol) || name.length < 2) return { ok: false };
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, undefined, name)) {
    return { ok: false };
  }
  if (UNIVERSE.has(symbol)) {
    const status = shariahStatus(symbol);
    if (status !== "PURE" && status !== "MIXED") return { ok: false };
    memory.set(symbol, name);
    persist();
    return { ok: true, symbol, name, classificationSaved: false };
  }
  if (!saveUserShariah(symbol, storedStatus(input.status), name)) return { ok: false };
  memory.set(symbol, name);
  persist();
  return { ok: true, symbol, name, classificationSaved: true };
}

export function removeCatalogueAddition(symbol: string): void {
  prepareCatalogueAdditions();
  const ticker = latinDigits(symbol).trim().toUpperCase();
  if (!memory.delete(ticker)) return;
  persist();
}
