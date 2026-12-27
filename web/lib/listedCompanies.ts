import listedNames from "@/prisma/tasi-listed-names.json";
import { TASI_COMPLIANCE_UNIVERSE } from "@/prisma/tasiUniverse";

import { isDebtInstrument, isProhibitedStock, isUnlistedSymbol } from "@/lib/shariah";

export interface ListedCompany {
  symbol: string;
  name: string;
  nameEn?: string;
}

export interface ListedSearchOptions {
  includeBlocked?: boolean;
}

export type ListedLookup =
  | { status: "empty" }
  | { status: "missing" }
  | { status: "found"; company: ListedCompany };

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const EN_BY_SYMBOL = new Map(TASI_COMPLIANCE_UNIVERSE.map((item) => [item.symbol, item.companyNameEn]));

function latinDigits(value: string): string {
  return value.replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)));
}

export function normalizeCompanyQuery(value: string): string {
  let text = latinDigits(value)
    .normalize("NFKD")
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .trim()
    .replace(/[أإآٱ]/g, "ا");
  text = text.replace(/[\s\-_./]+/g, "").replace(/ة/g, "ه").replace(/ى/g, "ي");
  if (text.startsWith("ال") && text.length > 3) text = text.slice(2);
  return text.toLowerCase();
}

function companyRecord(symbol: string, name: string): ListedCompany {
  const nameEn = EN_BY_SYMBOL.get(symbol);
  return nameEn ? { symbol, name, nameEn } : { symbol, name };
}

export const LISTED_COMPANIES: ListedCompany[] = Object.entries(listedNames as Record<string, string>).map(([symbol, name]) =>
  companyRecord(symbol, name),
);

const BY_SYMBOL = new Map(LISTED_COMPANIES.map((item) => [item.symbol, item.name]));

export function companyIdentity(symbol: string, name?: string | null): { symbol: string; name: string } {
  const ticker = latinDigits(symbol).trim().toUpperCase();
  const listed = listedNameFor(ticker);
  const raw = (name || "").trim();
  const usable = raw && raw !== ticker && !/^\d{4}$/.test(raw) ? raw : "";
  return { symbol: ticker, name: listed || usable || ticker };
}

export function listedNameFor(symbol: string): string {
  const ticker = latinDigits(symbol).trim().toUpperCase();
  return BY_SYMBOL.get(ticker) || "";
}

export function displayCompanyTitle(symbol: string, fallbackName?: string): string {
  const ticker = latinDigits(symbol).trim().toUpperCase();
  const listed = listedNameFor(ticker);
  const fallback = (fallbackName || "").trim();
  if (listed) return listed;
  if (fallback && fallback !== ticker && !/^\d{4}$/.test(fallback)) return fallback;
  return "";
}

function blockedListing(item: ListedCompany): boolean {
  return isUnlistedSymbol(item.symbol) || isProhibitedStock(item.symbol) || isDebtInstrument(item.symbol, item.name);
}

export function searchListedCompanies(query: string, limit = 8, options: ListedSearchOptions = {}): ListedCompany[] {
  const needle = normalizeCompanyQuery(query);
  if (!needle || needle.length < 2) return [];
  const ranked: Array<{ score: number; item: ListedCompany }> = [];
  for (const item of LISTED_COMPANIES) {
    if (!options.includeBlocked && blockedListing(item)) continue;
    const nameKey = normalizeCompanyQuery(item.name);
    const enKey = item.nameEn ? normalizeCompanyQuery(item.nameEn) : "";
    const symbolKey = item.symbol;
    if (needle === symbolKey || needle === nameKey || (enKey && needle === enKey)) ranked.push({ score: 0, item });
    else if (symbolKey.startsWith(needle) || nameKey.startsWith(needle) || (enKey && enKey.startsWith(needle))) {
      ranked.push({ score: 1, item });
    } else if (`${symbolKey}${nameKey}${enKey}`.includes(needle)) ranked.push({ score: 2, item });
  }
  ranked.sort((left, right) => left.score - right.score || left.item.name.length - right.item.name.length);
  const seen = new Set<string>();
  const matches: ListedCompany[] = [];
  for (const row of ranked) {
    if (seen.has(row.item.symbol)) continue;
    seen.add(row.item.symbol);
    matches.push(row.item);
    if (matches.length >= limit) break;
  }
  return matches;
}

export function resolveListedCompany(query: string): ListedCompany | null {
  const raw = query.trim();
  if (!raw) return null;
  const ticker = latinDigits(raw).toUpperCase();
  if (/^\d{4}$/.test(ticker)) {
    const listed = listedNameFor(ticker);
    if (!listed || blockedListing({ symbol: ticker, name: listed })) return null;
    return companyRecord(ticker, listed);
  }
  const matches = searchListedCompanies(raw, 8);
  if (matches.length === 1) return matches[0];
  const exact = matches.filter(
    (item) =>
      normalizeCompanyQuery(item.name) === normalizeCompanyQuery(raw) ||
      item.name === raw ||
      (item.nameEn != null && normalizeCompanyQuery(item.nameEn) === normalizeCompanyQuery(raw)),
  );
  return exact.length === 1 ? exact[0] : null;
}

/** Resolve a typed ticker or Arabic/English name to the canonical listing, keeping blocked names visible. */
export function resolveListedLookup(query: string): ListedLookup {
  const raw = query.trim();
  if (!raw) return { status: "empty" };
  const compact = latinDigits(raw).trim().toUpperCase();
  const labeled = compact.match(/^(\d{4})\s*[—\-–]\s*(.+)$/);
  const ticker = labeled?.[1] ?? (/^\d{4}$/.test(compact) ? compact : "");
  if (ticker) {
    const listed = listedNameFor(ticker);
    if (!listed && !isUnlistedSymbol(ticker)) return { status: "missing" };
    return { status: "found", company: companyRecord(ticker, listed || ticker) };
  }
  const matches = searchListedCompanies(raw, 8, { includeBlocked: true });
  if (!matches.length) return { status: "missing" };
  const needle = normalizeCompanyQuery(raw);
  const exact = matches.find(
    (item) =>
      item.symbol === needle ||
      normalizeCompanyQuery(item.name) === needle ||
      (item.nameEn != null && normalizeCompanyQuery(item.nameEn) === needle),
  );
  return { status: "found", company: exact ?? matches[0] };
}
