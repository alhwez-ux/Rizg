import { TASI_COMPLIANCE_UNIVERSE } from "@/prisma/tasiUniverse";

import { searchListedCompanies, type ListedCompany } from "@/lib/listedCompanies";
import { isProhibitedStock, passesShariahFilter, shariahStatus, type ShariahFilter } from "@/lib/shariah";

const BY_SYMBOL = new Map(TASI_COMPLIANCE_UNIVERSE.map((item) => [item.symbol, item]));

export interface PurificationInput {
  dividendBase: number | null;
  profitBase: number | null;
  percent: number | null;
  holdingDays: number | null;
  prorate?: boolean;
}

export interface PurificationResult {
  dividendDue: number | null;
  profitDue: number | null;
  total: number | null;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Stored sheet rates are fractions (0.0018 = 0.18%). The field the user edits is a percent. */
export function percentFromStoredRate(rate: number | null | undefined): number | null {
  if (rate == null || !Number.isFinite(rate) || rate < 0) return null;
  const percent = rate <= 1 ? rate * 100 : rate;
  if (percent > 100) return null;
  return Math.round(percent * 10000) / 10000;
}

export function purificationPercentFor(symbol: string): number | null {
  const ticker = symbol.trim().toUpperCase();
  if (isProhibitedStock(ticker) || shariahStatus(ticker) === "PROHIBITED") return null;
  const item = BY_SYMBOL.get(ticker);
  if (!item) return null;
  return percentFromStoredRate(item.purificationRate);
}

export function isFundName(name: string): boolean {
  return name.includes("صندوق");
}

export function searchPurificationCompanies(query: string, filter: ShariahFilter, limit = 6): ListedCompany[] {
  return searchListedCompanies(query, 24)
    .filter((item) => !isFundName(item.name) && passesShariahFilter(item.symbol, filter))
    .slice(0, limit);
}

export function readAmount(raw: string): number | null {
  const text = raw
    .trim()
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/,/g, "")
    .replace(/٬/g, "");
  if (!text) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

export function dividendBase(shares: number | null, perShare: number | null, total: number | null, mode: "shares" | "total"): number | null {
  if (mode === "total") return total != null && total > 0 ? total : null;
  if (shares != null && shares > 0 && perShare != null && perShare > 0) return shares * perShare;
  return null;
}

/** Item 23. Per-share amount for the days held, over a 365-day year. */
export function holdingDaysPurification(
  shares: number | null,
  perSharePurification: number | null,
  holdingDays: number | null,
): number | null {
  if (shares == null || perSharePurification == null || holdingDays == null) return null;
  if (!(shares > 0) || !(perSharePurification >= 0) || !(holdingDays > 0)) return null;
  return roundMoney((shares * perSharePurification * holdingDays) / 365);
}

export function calculatePurification(input: PurificationInput): PurificationResult {
  const percent = input.percent;
  const rate = percent != null && percent >= 0 && percent <= 100 ? percent / 100 : null;
  const days = input.holdingDays;
  const dayFactor = days != null && days > 0 && days <= 366 ? days / 365 : null;
  const dividendDue = rate != null && input.dividendBase != null && input.dividendBase > 0 ? roundMoney(input.dividendBase * rate) : null;
  let profitDue: number | null = null;
  if (rate != null && input.profitBase != null && input.profitBase > 0) {
    if (input.prorate) profitDue = dayFactor == null ? null : roundMoney(input.profitBase * rate * dayFactor);
    else profitDue = roundMoney(input.profitBase * rate);
  }
  const parts = [dividendDue, profitDue].filter((item): item is number => item != null);
  return {
    dividendDue,
    profitDue,
    total: parts.length ? roundMoney(parts.reduce((sum, item) => sum + item, 0)) : null,
  };
}
