import { catalogueFixedName, catalogueFixedNames } from "@/lib/catalogueAdditions";
import { LISTED_COMPANIES, type ListedCompany } from "@/lib/listedCompanies";
import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, shariahStatus } from "@/lib/shariah";

export type CatalogueFilter = "all" | "pure" | "permissible" | "mixed";
export type CatalogueBand = "pure" | "mixed";

/**
 * Band for the catalogue pills. The status is the existing screen:
 * pure when the ratios are in the pure band, mixed when they passed the
 * gates and still need purification, and prohibited names are omitted.
 * مباحة is Dr. Al-Osaimee's جائزة name for that same pure band.
 */
export function catalogueBand(symbol: string, name: string): CatalogueBand | null {
  if (isUnlistedSymbol(symbol) || isFundName(name) || isDebtInstrument(symbol, name)) return null;
  if (isBlockedSymbol(symbol, undefined, name)) return null;
  const status = shariahStatus(symbol);
  if (status === "PURE") return "pure";
  if (status === "MIXED") return "mixed";
  return null;
}

export function catalogueMatches(band: CatalogueBand, filter: CatalogueFilter): boolean {
  if (filter === "all") return true;
  if (filter === "mixed") return band === "mixed";
  return band === "pure";
}

/** Listed TASI names the current reading allows, plus names fixed from the add form. Prohibited names stay out. */
export function catalogueCompanies(
  source: ListedCompany[] = LISTED_COMPANIES,
  filter: CatalogueFilter = "all",
): ListedCompany[] {
  const rows: ListedCompany[] = [];
  const seen = new Set<string>();
  for (const item of source) {
    const fixed = catalogueFixedName(item.symbol);
    const name = fixed || item.name;
    const band = catalogueBand(item.symbol, name);
    if (band == null || !catalogueMatches(band, filter)) continue;
    rows.push({ symbol: item.symbol, name });
    seen.add(item.symbol);
  }
  for (const extra of catalogueFixedNames()) {
    if (seen.has(extra.symbol)) continue;
    const band = catalogueBand(extra.symbol, extra.name);
    if (band == null || !catalogueMatches(band, filter)) continue;
    rows.push({ symbol: extra.symbol, name: extra.name });
  }
  return rows.sort((left, right) => left.symbol.localeCompare(right.symbol));
}
