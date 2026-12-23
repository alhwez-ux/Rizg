import { TASI_COMPLIANCE_UNIVERSE, type ComplianceStatusLabel, type UniverseStock } from "../prisma/tasiUniverse";
import { osaimiCompliant } from "./osaimiShariah";
import { publishShariahAssignment, readUserShariah, statusFromLists, writeUserShariah } from "./shariahAssignments";
import { readShariahOverride } from "./shariahOverrides";

export type ShariahFilter = "all" | "pure";

const MAX_DEBT_RATIO = 0.33;
const MAX_INTEREST_SECURITIES = 0.33;
const MAX_IMPURE_INCOME = 0.05;
const PURE_DEBT_RATIO = 0.12;
const PURE_IMPURE_INCOME = 0.005;

const BY_SYMBOL = new Map(TASI_COMPLIANCE_UNIVERSE.map((item) => [item.symbol, item]));
const UNLISTED_SYMBOLS = new Set(["4701", "4071"]);

export function isUnlistedSymbol(symbol: string): boolean {
  return UNLISTED_SYMBOLS.has(symbol.trim().toUpperCase());
}

export function classifyShariah(
  item: Pick<UniverseStock, "currentStatus" | "debtRatio" | "impureIncomeRatio"> & {
    interestSecuritiesRatio?: number | null;
  },
): ComplianceStatusLabel {
  if (item.currentStatus === "PROHIBITED") return "PROHIBITED";
  const impure = item.impureIncomeRatio ?? 0;
  const debt = item.debtRatio ?? 0;
  const securities = item.interestSecuritiesRatio ?? 0;
  if (impure > MAX_IMPURE_INCOME || debt > MAX_DEBT_RATIO || securities > MAX_INTEREST_SECURITIES) return "PROHIBITED";
  if (impure <= PURE_IMPURE_INCOME && debt <= PURE_DEBT_RATIO && securities <= PURE_DEBT_RATIO) return "PURE";
  return "MIXED";
}

export function shariahStatus(symbol: string): ComplianceStatusLabel | null {
  const ticker = symbol.trim().toUpperCase();
  return readShariahOverride(ticker) ?? listedShariahStatus(ticker);
}

/** Classification from Dr. Al-Osaimee's list and the financial screen, before any manual override. */
export function listedShariahStatus(symbol: string): ComplianceStatusLabel | null {
  const ticker = symbol.trim().toUpperCase();
  const item = BY_SYMBOL.get(ticker);
  const listed = osaimiCompliant(ticker);
  if (listed === true) return statusFromLists("PURE", readUserShariah(ticker));
  if (listed === false) {
    const screened = item ? classifyShariah(item) : null;
    if (screened === "PROHIBITED" || item?.currentStatus === "PROHIBITED") return "PROHIBITED";
    return statusFromLists("MIXED", readUserShariah(ticker));
  }
  return statusFromLists(item ? classifyShariah(item) : null, readUserShariah(ticker));
}

export function saveUserShariah(symbol: string, status: ComplianceStatusLabel, name?: string | null): boolean {
  const ticker = symbol.trim().toUpperCase();
  if (!/^[1-8]\d{3}$/.test(ticker) || isUnlistedSymbol(ticker) || isDebtInstrument(ticker, name)) return false;
  if ((name ?? "").includes("صندوق")) return false;
  if (BY_SYMBOL.has(ticker)) return false;
  writeUserShariah(ticker, status);
  void publishShariahAssignment(ticker, status, name);
  return true;
}

export function isPureStock(symbol: string): boolean {
  return shariahStatus(symbol) === "PURE";
}

export function isProhibitedStock(symbol: string): boolean {
  return shariahStatus(symbol) === "PROHIBITED";
}

const DEBT_WORDS = /صكوك|سندات|sukuk|bonds?/i;
/** Perpetual sukuk that is not in the 5xxx band, so the name alone cannot identify it. */
const DEBT_SYMBOLS = new Set(["1113"]);
const ETF_SYMBOL = /^94\d{2}$/;

export function isExchangeFund(symbol: string, name?: string | null): boolean {
  const ticker = symbol.trim().toUpperCase();
  if (ETF_SYMBOL.test(ticker)) return true;
  const label = name ?? "";
  return label.includes("صندوق") && /متداول|صكوك|سند/.test(label);
}

export function isDebtInstrument(symbol: string, name?: string | null, sector?: string | null): boolean {
  const ticker = symbol.trim().toUpperCase();
  if (!ticker) return false;
  if (DEBT_SYMBOLS.has(ticker)) return true;
  if (DEBT_WORDS.test(`${name ?? ""} ${sector ?? ""}`)) return true;
  if (!/^5\d{3}$/.test(ticker)) return false;
  return !BY_SYMBOL.has(ticker);
}

export function isBlockedSymbol(symbol: string, status?: string | null, name?: string | null): boolean {
  if (isUnlistedSymbol(symbol) || isProhibitedStock(symbol) || isDebtInstrument(symbol, name) || isExchangeFund(symbol, name)) return true;
  const raw = (status ?? "").trim();
  const upper = raw.toUpperCase();
  return upper === "PROHIBITED" || upper === "HARAM" || raw === "محرم" || raw === "محرّم";
}

export function passesShariahFilter(symbol: string, mode: ShariahFilter): boolean {
  if (isUnlistedSymbol(symbol) || isProhibitedStock(symbol) || isDebtInstrument(symbol) || isExchangeFund(symbol)) return false;
  if (mode === "pure") return isPureStock(symbol);
  return true;
}

export function parseShariahFilter(value: string | null | undefined): ShariahFilter {
  if (value === "pure" || value === "نقية فقط" || value === "الأسهم النقية حصراً") return "pure";
  return "all";
}

export { MAX_DEBT_RATIO, MAX_IMPURE_INCOME, MAX_INTEREST_SECURITIES };
