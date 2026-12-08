import { LISTED_COMPANIES, type ListedCompany } from "@/lib/listedCompanies";
import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, shariahStatus } from "@/lib/shariah";

/** Listed TASI names the current reading marks pure or mixed. Prohibited names stay out. */
export function catalogueCompanies(source: ListedCompany[] = LISTED_COMPANIES): ListedCompany[] {
  const rows = source.filter((item) => {
    if (isUnlistedSymbol(item.symbol) || isFundName(item.name) || isDebtInstrument(item.symbol, item.name)) return false;
    if (isBlockedSymbol(item.symbol, undefined, item.name)) return false;
    const status = shariahStatus(item.symbol);
    return status === "PURE" || status === "MIXED";
  });
  return rows.sort((left, right) => left.symbol.localeCompare(right.symbol));
}
