export const INVESTMENT_OVERRIDES_KEY = "rizg-investment-overrides";
export const INVESTMENT_OVERRIDES_EVENT = "rizg-investment-overrides";

export interface InvestmentOverride {
  symbol: string;
  currentYieldPct: number | null;
  dividendPerShare: number | null;
  dividendGrowthPct: number | null;
  fcf: number | null;
  cashDividends: number | null;
  payoutRatioPct: number | null;
  sourceNote: string;
  asOf: string;
  updatedAt: string;
}

export interface InvestmentOverrideDraft {
  currentYieldPct: string;
  dividendPerShare: string;
  dividendGrowthPct: string;
  fcf: string;
  cashDividends: string;
  payoutRatioPct: string;
  sourceNote: string;
  asOf: string;
}

interface OverrideBook {
  version: 1;
  rows: Record<string, InvestmentOverride>;
}

const memory = new Map<string, InvestmentOverride>();
let hydrated = false;

function tickerOf(symbol: string): string {
  return symbol.trim().toUpperCase();
}

function finiteOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseOverride(raw: unknown): InvestmentOverride | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const symbol = tickerOf(String(item.symbol ?? ""));
  if (!/^[1-8]\d{3}$/.test(symbol)) return null;
  return {
    symbol,
    currentYieldPct: finiteOrNull(item.currentYieldPct),
    dividendPerShare: finiteOrNull(item.dividendPerShare),
    dividendGrowthPct: finiteOrNull(item.dividendGrowthPct),
    fcf: finiteOrNull(item.fcf),
    cashDividends: finiteOrNull(item.cashDividends),
    payoutRatioPct: finiteOrNull(item.payoutRatioPct),
    sourceNote: String(item.sourceNote ?? "").trim(),
    asOf: String(item.asOf ?? "").trim(),
    updatedAt: String(item.updatedAt ?? "").trim(),
  };
}

function hydrate(): void {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(INVESTMENT_OVERRIDES_KEY) || "null") as OverrideBook | null;
    const rows = parsed && parsed.version === 1 && parsed.rows && typeof parsed.rows === "object" ? parsed.rows : {};
    for (const raw of Object.values(rows)) {
      const row = parseOverride(raw);
      if (row) memory.set(row.symbol, row);
    }
  } catch {
    memory.clear();
  }
}

function persist(): void {
  if (typeof window === "undefined") return;
  const rows: Record<string, InvestmentOverride> = {};
  for (const [symbol, row] of memory) rows[symbol] = row;
  try {
    window.localStorage.setItem(INVESTMENT_OVERRIDES_KEY, JSON.stringify({ version: 1, rows } satisfies OverrideBook));
  } catch {
    /* the open page still uses the in-memory book */
  }
  window.dispatchEvent(new CustomEvent(INVESTMENT_OVERRIDES_EVENT));
}

export function emptyInvestmentDraft(): InvestmentOverrideDraft {
  return {
    currentYieldPct: "",
    dividendPerShare: "",
    dividendGrowthPct: "",
    fcf: "",
    cashDividends: "",
    payoutRatioPct: "",
    sourceNote: "",
    asOf: "",
  };
}

export function draftFromOverride(row: InvestmentOverride | null): InvestmentOverrideDraft {
  if (!row) return emptyInvestmentDraft();
  return {
    currentYieldPct: row.currentYieldPct == null ? "" : String(row.currentYieldPct),
    dividendPerShare: row.dividendPerShare == null ? "" : String(row.dividendPerShare),
    dividendGrowthPct: row.dividendGrowthPct == null ? "" : String(row.dividendGrowthPct),
    fcf: row.fcf == null ? "" : String(row.fcf),
    cashDividends: row.cashDividends == null ? "" : String(row.cashDividends),
    payoutRatioPct: row.payoutRatioPct == null ? "" : String(row.payoutRatioPct),
    sourceNote: row.sourceNote,
    asOf: row.asOf,
  };
}

export function readInvestmentOverride(symbol: string): InvestmentOverride | null {
  hydrate();
  return memory.get(tickerOf(symbol)) ?? null;
}

export function readInvestmentOverrides(): Map<string, InvestmentOverride> {
  hydrate();
  return new Map(memory);
}

export function saveInvestmentOverride(symbol: string, draft: InvestmentOverrideDraft): InvestmentOverride | null {
  hydrate();
  const ticker = tickerOf(symbol);
  if (!/^[1-8]\d{3}$/.test(ticker)) return null;
  const row: InvestmentOverride = {
    symbol: ticker,
    currentYieldPct: finiteOrNull(draft.currentYieldPct),
    dividendPerShare: finiteOrNull(draft.dividendPerShare),
    dividendGrowthPct: finiteOrNull(draft.dividendGrowthPct),
    fcf: finiteOrNull(draft.fcf),
    cashDividends: finiteOrNull(draft.cashDividends),
    payoutRatioPct: finiteOrNull(draft.payoutRatioPct),
    sourceNote: draft.sourceNote.trim(),
    asOf: draft.asOf.trim(),
    updatedAt: new Date().toISOString(),
  };
  const empty =
    row.currentYieldPct == null &&
    row.dividendPerShare == null &&
    row.dividendGrowthPct == null &&
    row.fcf == null &&
    row.cashDividends == null &&
    row.payoutRatioPct == null &&
    !row.sourceNote &&
    !row.asOf;
  if (empty) {
    memory.delete(ticker);
    persist();
    return null;
  }
  memory.set(ticker, row);
  persist();
  return row;
}

export function clearInvestmentOverride(symbol: string): void {
  hydrate();
  memory.delete(tickerOf(symbol));
  persist();
}
