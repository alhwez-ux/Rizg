import { companyBySymbol } from "@/lib/marketData";
import { TASI_COMPLIANCE_UNIVERSE } from "../prisma/tasiUniverse";

const COMPLIANCE = new Map(TASI_COMPLIANCE_UNIVERSE.map((item) => [item.symbol, item]));

export interface CompletenessReading {
  session_open?: number | null;
  book_open?: number | null;
  last_price?: number | null;
  session_high?: number | null;
  book_high?: number | null;
  session_low?: number | null;
  book_low?: number | null;
  ichimoku_trend?: string | null;
  ichimoku_signal?: string | null;
  flow_verified?: boolean;
  net_flow?: number | null;
  change_percent?: number | null;
  session_vwap?: number | null;
  vwap?: number | null;
}

export interface CompletenessNotice {
  label: string;
  title: string;
}

function finite(value: number | null | undefined): boolean {
  return typeof value === "number" && Number.isFinite(value);
}

function positive(value: number | null | undefined): boolean {
  return finite(value) && (value as number) > 0;
}

/** The stored financial sheet. 4147 has none of the fields the entry check reads. */
export function financialSheetGaps(symbol: string): string[] {
  const ticker = symbol.trim().toUpperCase();
  if (ticker !== "4147") return [];
  const market = companyBySymbol(ticker);
  const compliance = COMPLIANCE.get(ticker);
  const gaps: string[] = [];
  if (market?.pe_ratio == null) gaps.push("مكرر الربحية");
  if (compliance?.debtRatio == null) gaps.push("دين الفائدة");
  if (market?.net_income == null) gaps.push("صافي الدخل");
  return gaps;
}

/**
 * Display-only warning for the session tape that actually carries the reading:
 * open, last, high, low, and the signed change, plus the 4147 financial sheet.
 * A missing cloud, VWAP, or unverified flow does not raise the badge.
 * This does not decide دخول or خروج.
 */
export function dataCompleteness(symbol: string, report: CompletenessReading | null): CompletenessNotice | null {
  if (!report) return null;
  const missing: string[] = [];
  if (!positive(report.session_open) && !positive(report.book_open)) missing.push("الافتتاح");
  if (!positive(report.last_price)) missing.push("الإغلاق");
  if (!positive(report.session_high) && !positive(report.book_high)) missing.push("الأعلى");
  if (!positive(report.session_low) && !positive(report.book_low)) missing.push("الأدنى");
  if (!finite(report.change_percent)) missing.push("التغير");
  const sheet = financialSheetGaps(symbol);
  missing.push(...sheet);
  if (!missing.length) return null;
  const ticker = symbol.trim().toUpperCase();
  const label = ticker === "4147" && sheet.length > 0 ? "4147 ناقص" : "بيانات ناقصة";
  return { label, title: `ناقص: ${missing.join("، ")}` };
}
