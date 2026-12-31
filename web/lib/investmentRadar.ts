import { TASI_COMPLIANCE_UNIVERSE } from "@/prisma/tasiUniverse";

import { displayCompanyTitle } from "@/lib/listedCompanies";
import { canonicalCloseFields, type CanonicalQuote, type QuoteSessionStore } from "@/lib/quoteSession";
import { isBlockedSymbol, isDebtInstrument, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { isPostCloseSession } from "@/lib/tasiClock";
import type { InvestmentOverride } from "@/lib/investmentOverrides";

export const INVESTMENT_MISSING = "غير متوفر";
export const INVESTMENT_UNSYNCED = "غير متزامن";
export const INVESTMENT_MANUAL = "يدوي";

export const INVESTMENT_VALUE_STATUSES = ["قيمة جذابة", "متضخم", "مصيدة محتملة", "مراقبة"] as const;
export type InvestmentValueStatus = (typeof INVESTMENT_VALUE_STATUSES)[number];

export const INVESTMENT_GUIDANCE = ["تجميع", "مراقبة", "تخفيف"] as const;
export type InvestmentGuidance = (typeof INVESTMENT_GUIDANCE)[number];

export const INVESTMENT_SORT_KEYS = ["yield", "coverage", "value", "growth", "name"] as const;
export type InvestmentSortKey = (typeof INVESTMENT_SORT_KEYS)[number];
export type InvestmentSortDir = "asc" | "desc";
export type InvestmentSourceFilter = "all" | "manual";

const VALUE_RANK: Record<InvestmentValueStatus, number> = {
  "قيمة جذابة": 0,
  مراقبة: 1,
  متضخم: 2,
  "مصيدة محتملة": 3,
};

export interface InvestmentRadarRow {
  symbol: string;
  name: string;
  sector: string;
  closePrice: number | null;
  currentYieldPct: number | null;
  dividendGrowthPct: number | null;
  fcfCoverage: number | null;
  payoutRatioPct: number | null;
  valueStatus: InvestmentValueStatus;
  guidance: InvestmentGuidance;
  unsynced: boolean;
  outOfBand: boolean;
  manual: boolean;
  payoutWarning: boolean;
  sourceNote: string;
  asOf: string;
  gate: string | null;
}

const SECTOR_BY_SYMBOL = new Map(TASI_COMPLIANCE_UNIVERSE.map((item) => [item.symbol, item.sector]));

function eligibleSymbol(symbol: string, name: string, sector: string, filter: ShariahFilter): boolean {
  if (isBlockedSymbol(symbol, null, name) || isDebtInstrument(symbol, name, sector)) return false;
  return passesShariahFilter(symbol, filter);
}

function coverageOf(override: InvestmentOverride | null): number | null {
  if (!override || override.fcf == null || override.cashDividends == null || override.cashDividends <= 0) return null;
  return override.fcf / override.cashDividends;
}

function yieldOf(override: InvestmentOverride | null, closePrice: number | null, unsynced: boolean): number | null {
  if (override?.currentYieldPct != null) return override.currentYieldPct;
  if (unsynced || closePrice == null || closePrice <= 0 || override?.dividendPerShare == null) return null;
  return (override.dividendPerShare / closePrice) * 100;
}

function classifyValue(input: {
  yieldPct: number | null;
  coverage: number | null;
  payout: number | null;
  growth: number | null;
}): InvestmentValueStatus {
  if (input.yieldPct == null || input.coverage == null || input.payout == null) return "مراقبة";
  if (input.payout > 100 || input.coverage < 1 || (input.growth != null && input.growth < -10)) return "مصيدة محتملة";
  if (input.yieldPct < 2) return "متضخم";
  if (input.yieldPct >= 3 && input.coverage >= 1.2 && input.payout <= 85 && (input.growth == null || input.growth >= 0)) {
    return "قيمة جذابة";
  }
  return "مراقبة";
}

function guidanceFor(status: InvestmentValueStatus, blocked: boolean): InvestmentGuidance {
  if (blocked) return "مراقبة";
  if (status === "قيمة جذابة") return "تجميع";
  if (status === "متضخم") return "تخفيف";
  return "مراقبة";
}

export function investmentRadarCandidates(
  filter: ShariahFilter,
  session?: QuoteSessionStore,
): Array<{ symbol: string; name: string; sector: string }> {
  const rows = new Map<string, { symbol: string; name: string; sector: string }>();
  for (const item of TASI_COMPLIANCE_UNIVERSE) {
    const symbol = item.symbol.trim().toUpperCase();
    const name = displayCompanyTitle(symbol, item.companyNameAr) || item.companyNameAr || symbol;
    if (!/^[1-8]\d{3}$/.test(symbol) || !eligibleSymbol(symbol, name, item.sector, filter)) continue;
    rows.set(symbol, { symbol, name, sector: item.sector });
  }
  if (session) {
    for (const quote of session.quoteMap.values()) {
      const symbol = quote.symbol.trim().toUpperCase();
      if (rows.has(symbol)) continue;
      const name = displayCompanyTitle(symbol) || symbol;
      const sector = SECTOR_BY_SYMBOL.get(symbol) || "";
      if (!/^[1-8]\d{3}$/.test(symbol) || !eligibleSymbol(symbol, name, sector, filter)) continue;
      rows.set(symbol, { symbol, name, sector });
    }
  }
  return [...rows.values()].sort((left, right) => left.symbol.localeCompare(right.symbol, "en"));
}

export function buildInvestmentRadarRow(input: {
  symbol: string;
  name: string;
  sector?: string;
  quote: CanonicalQuote | null;
  override: InvestmentOverride | null;
}): InvestmentRadarRow {
  const fields = canonicalCloseFields(input.quote);
  const unsynced = fields.unsynced;
  const closePrice = unsynced
    ? null
    : isPostCloseSession()
      ? fields.price ?? fields.prevClose
      : fields.prevClose ?? fields.price;
  const override = input.override;
  const currentYieldPct = yieldOf(override, closePrice, unsynced);
  const fcfCoverage = coverageOf(override);
  const payoutRatioPct = override?.payoutRatioPct ?? null;
  const dividendGrowthPct = override?.dividendGrowthPct ?? null;
  const valueStatus = classifyValue({
    yieldPct: currentYieldPct,
    coverage: fcfCoverage,
    payout: payoutRatioPct,
    growth: dividendGrowthPct,
  });
  const blocked = unsynced || fields.outOfBand;
  return {
    symbol: input.symbol,
    name: input.name,
    sector: input.sector || SECTOR_BY_SYMBOL.get(input.symbol) || "",
    closePrice,
    currentYieldPct,
    dividendGrowthPct,
    fcfCoverage,
    payoutRatioPct,
    valueStatus,
    guidance: guidanceFor(valueStatus, blocked),
    unsynced,
    outOfBand: fields.outOfBand,
    manual: override != null,
    payoutWarning: payoutRatioPct != null && payoutRatioPct > 100,
    sourceNote: override?.sourceNote ?? "",
    asOf: override?.asOf ?? "",
    gate: unsynced ? INVESTMENT_UNSYNCED : fields.outOfBand ? "خارج نطاق ±10%" : null,
  };
}

export function buildInvestmentRadarRows(
  session: QuoteSessionStore,
  filter: ShariahFilter,
  overrides: Map<string, InvestmentOverride>,
): InvestmentRadarRow[] {
  return investmentRadarCandidates(filter, session).map((item) =>
    buildInvestmentRadarRow({
      symbol: item.symbol,
      name: item.name,
      sector: item.sector,
      quote: session.quoteMap.get(item.symbol) ?? null,
      override: overrides.get(item.symbol) ?? null,
    }),
  );
}

export function formatInvestmentNumber(value: number | null, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return INVESTMENT_MISSING;
  return value.toFixed(digits);
}

export function formatInvestmentCoverage(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return INVESTMENT_MISSING;
  return `${value.toFixed(2)}×`;
}

export function isInvestmentSortKey(value: string): value is InvestmentSortKey {
  return (INVESTMENT_SORT_KEYS as readonly string[]).includes(value);
}

export function investmentRowMissingSortValue(row: InvestmentRadarRow, key: InvestmentSortKey): boolean {
  if (key === "yield") return row.currentYieldPct == null;
  if (key === "coverage") return row.fcfCoverage == null;
  if (key === "growth") return row.dividendGrowthPct == null;
  if (key === "value") return row.currentYieldPct == null || row.fcfCoverage == null || row.payoutRatioPct == null;
  return false;
}

export function filterInvestmentRadarRows(
  rows: InvestmentRadarRow[],
  input: {
    queryMatch: (row: InvestmentRadarRow) => boolean;
    status: InvestmentValueStatus | "all";
    source: InvestmentSourceFilter;
    excludeUnsynced: boolean;
    sector: string;
  },
): InvestmentRadarRow[] {
  return rows.filter((row) => {
    if (!input.queryMatch(row)) return false;
    if (input.status !== "all" && row.valueStatus !== input.status) return false;
    if (input.source === "manual" && !row.manual) return false;
    if (input.excludeUnsynced && row.unsynced) return false;
    if (input.sector && row.sector !== input.sector) return false;
    return true;
  });
}

export function sortInvestmentRadarRows(
  rows: InvestmentRadarRow[],
  key: InvestmentSortKey,
  dir: InvestmentSortDir,
): InvestmentRadarRow[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((left, right) => {
    const leftMissing = investmentRowMissingSortValue(left, key);
    const rightMissing = investmentRowMissingSortValue(right, key);
    if (leftMissing !== rightMissing) return leftMissing ? 1 : -1;
    let cmp = 0;
    if (key === "yield") cmp = (left.currentYieldPct ?? 0) - (right.currentYieldPct ?? 0);
    else if (key === "coverage") cmp = (left.fcfCoverage ?? 0) - (right.fcfCoverage ?? 0);
    else if (key === "growth") cmp = (left.dividendGrowthPct ?? 0) - (right.dividendGrowthPct ?? 0);
    else if (key === "value") cmp = VALUE_RANK[left.valueStatus] - VALUE_RANK[right.valueStatus];
    else cmp = left.name.localeCompare(right.name, "ar") || left.symbol.localeCompare(right.symbol, "en");
    if (cmp !== 0) return cmp * sign;
    return left.symbol.localeCompare(right.symbol, "en");
  });
}

export function investmentRadarSectors(rows: InvestmentRadarRow[]): string[] {
  return [...new Set(rows.map((row) => row.sector).filter(Boolean))].sort((left, right) => left.localeCompare(right, "ar"));
}
