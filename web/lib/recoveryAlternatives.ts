import type { FastReboundRow } from "@/lib/fastRebound";
import { roundRiyal, type PaperPosition } from "@/lib/paperPortfolio";
import { isFundName } from "@/lib/purification";
import type { ReversalRow } from "@/lib/reversalRadar";
import { buildStrategyRows, planSwing, type StrategySources } from "@/lib/rizgStrategy";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { holdingPnl } from "@/lib/targetNotice";

const EXIT_GUIDANCE = new Set(["خروج حذر", "خروج كلي"]);
const LIMIT = 6;

export interface RecoveryAlternative {
  symbol: string;
  name: string;
  guidance: string | null;
  tags: string[];
  entry: number;
  target: number;
  stop: number;
  shares: number;
  allocation: number;
  partialShares: number;
  partialAllocation: number;
  partialGain: number;
}

interface Seed {
  symbol: string;
  name: string;
  guidance: string | null;
  tag: string;
  entry: number;
  target: number;
  stop: number;
}

export function recoveryLoss(entry: number, quantity: number, price: number | null | undefined): number {
  if (!(entry > 0) || !(quantity > 0)) return 0;
  const mark = price != null && Number.isFinite(price) && price > 0 ? price : entry;
  const pnl = roundRiyal((mark - entry) * quantity);
  return pnl < 0 ? Math.abs(pnl) : 0;
}

/** Loss gap of one محفظة رزق ticker, using the same mark and weighted entry as the portfolio row. */
export function portfolioLossGap(positions: PaperPosition[], symbol: string, price: number | null | undefined): number {
  const amount = holdingPnl(positions, symbol, price).amount;
  return amount != null && amount < 0 ? Math.abs(amount) : 0;
}

export interface UnrealizedLossView {
  amount: number | null;
  percent: number | null;
  loss: number;
}

/** Same mark math as محفظة رزق. Missing price or zero shares stays blank instead of NaN. */
export function unrealizedLossView(entry: number, quantity: number, price: number | null | undefined): UnrealizedLossView {
  if (!(entry > 0) || !(quantity > 0) || !Number.isFinite(entry) || !Number.isFinite(quantity)) {
    return { amount: null, percent: null, loss: 0 };
  }
  if (price == null || !Number.isFinite(price) || !(price > 0)) {
    return { amount: null, percent: null, loss: 0 };
  }
  const amount = roundRiyal((price - entry) * quantity);
  const percent = roundRiyal(((price - entry) / entry) * 100);
  if (!Number.isFinite(amount) || !Number.isFinite(percent)) return { amount: null, percent: null, loss: 0 };
  return { amount, percent, loss: amount < 0 ? Math.abs(amount) : 0 };
}

export const RECOVERY_MANUAL_KEY = "rizg-recovery-manual";

export interface ManualRecoveryDraft {
  id: string;
  query: string;
  symbol: string;
  name: string;
  qty: string;
  avg: string;
  selected: boolean;
}

export function emptyManualRow(id: string): ManualRecoveryDraft {
  return { id, query: "", symbol: "", name: "", qty: "", avg: "", selected: true };
}

export function readManualRecoveryRows(): ManualRecoveryDraft[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECOVERY_MANUAL_KEY) || "null") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item, index) => parseManualRow(item, index))
      .filter((item): item is ManualRecoveryDraft => item != null);
  } catch {
    return [];
  }
}

export function writeManualRecoveryRows(rows: ManualRecoveryDraft[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(RECOVERY_MANUAL_KEY, JSON.stringify(rows));
  } catch {
    /* the open page still keeps the rows of this visit */
  }
}

/** Net unrealized result of the priced rows. Incomplete rows stay out of the total. */
export function aggregateUnrealizedLoss(
  rows: { entry: number; quantity: number; price: number | null | undefined }[],
): UnrealizedLossView {
  let amount = 0;
  let cost = 0;
  let used = 0;
  for (const row of rows) {
    const view = unrealizedLossView(row.entry, row.quantity, row.price);
    if (view.amount == null) continue;
    amount += view.amount;
    cost += row.entry * row.quantity;
    used += 1;
  }
  if (!(used > 0) || !(cost > 0)) return { amount: null, percent: null, loss: 0 };
  const total = roundRiyal(amount);
  const percent = roundRiyal((total / cost) * 100);
  if (!Number.isFinite(total) || !Number.isFinite(percent)) return { amount: null, percent: null, loss: 0 };
  return { amount: total, percent, loss: total < 0 ? Math.abs(total) : 0 };
}

function parseManualRow(raw: unknown, index: number): ManualRecoveryDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const id = String(row.id ?? `row-${index}`).trim() || `row-${index}`;
  return {
    id,
    query: String(row.query ?? ""),
    symbol: String(row.symbol ?? "").trim().toUpperCase(),
    name: String(row.name ?? ""),
    qty: String(row.qty ?? ""),
    avg: String(row.avg ?? ""),
    selected: row.selected !== false,
  };
}

/** Clamp a recovery percent. Invalid, empty, or non-finite input falls back to 100. */
export function recoveryPercentValue(raw: unknown): number {
  const parsed = typeof raw === "number" ? raw : Number(String(raw ?? "").trim().replace("%", ""));
  if (!Number.isFinite(parsed) || parsed <= 0) return 100;
  return Math.min(100, Math.max(1, roundRiyal(parsed)));
}

/** SAR amount to recover from the portfolio loss at the chosen percent. */
export function recoveryTargetAmount(loss: number, percent: unknown): number {
  if (!(loss > 0) || !Number.isFinite(loss)) return 0;
  const amount = roundRiyal(loss * (recoveryPercentValue(percent) / 100));
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

export function recoveryAlternatives(input: {
  loss: number;
  excludeSymbol: string;
  excludeSymbols?: string[];
  filter: ShariahFilter;
  recoveryPercent?: number;
  strategy: StrategySources;
  rebound: FastReboundRow[];
  reversal: ReversalRow[];
}): RecoveryAlternative[] {
  const targetLoss = recoveryTargetAmount(input.loss, input.recoveryPercent ?? 100);
  if (!(targetLoss > 0)) return [];
  const exclude = new Set(
    [input.excludeSymbol, ...(input.excludeSymbols ?? [])].map((symbol) => symbol.trim().toUpperCase()).filter(Boolean),
  );
  const merged = new Map<string, Seed & { tags: string[] }>();
  const accept = (seed: Seed) => {
    if (!eligible(seed.symbol, seed.name, input.filter) || exclude.has(seed.symbol)) return;
    if (seed.guidance && EXIT_GUIDANCE.has(seed.guidance)) return;
    if (!(seed.target > seed.entry && seed.entry > seed.stop && seed.stop > 0)) return;
    const current = merged.get(seed.symbol);
    if (!current) {
      merged.set(seed.symbol, { ...seed, tags: [seed.tag] });
      return;
    }
    if (!current.tags.includes(seed.tag)) current.tags.push(seed.tag);
    if (!current.guidance && seed.guidance) current.guidance = seed.guidance;
  };

  for (const row of buildStrategyRows(input.strategy)) {
    accept({
      symbol: row.symbol,
      name: row.name,
      guidance: null,
      tag: "استراتيجية رزق",
      entry: row.entry,
      target: row.target1,
      stop: row.stop,
    });
    if (row.confirm.includes("BOS")) {
      accept({
        symbol: row.symbol,
        name: row.name,
        guidance: null,
        tag: "تأكيد BOS بعد Sweep",
        entry: row.entry,
        target: row.target1,
        stop: row.stop,
      });
    }
    const flow = row.liquidity === "strong" ? "سيولة قوية" : "بانتظار السيولة";
    accept({
      symbol: row.symbol,
      name: row.name,
      guidance: null,
      tag: flow,
      entry: row.entry,
      target: row.target1,
      stop: row.stop,
    });
  }
  for (const row of input.strategy.bos) {
    if (row.direction !== "bullish") continue;
    const built = planSwing(row.symbol, row.name, row.lastPrice, row.sweep, Math.max(row.bos, row.bosClose), "سحب + BOS");
    if (!built) continue;
    accept({
      symbol: row.symbol,
      name: row.name,
      guidance: null,
      tag: "تأكيد BOS بعد Sweep",
      entry: built.entry,
      target: built.target1,
      stop: built.stop,
    });
  }
  for (const row of input.rebound) {
    if (row.entry == null || row.target == null || row.stop == null) continue;
    accept({
      symbol: row.symbol,
      name: row.name,
      guidance: row.guidance,
      tag: "الارتداد السريع بعد التصحيح",
      entry: row.entry,
      target: row.target,
      stop: row.stop,
    });
  }
  for (const row of input.reversal) {
    if (!row.entryReady || row.stop == null || !(row.upper > row.lastPrice)) continue;
    accept({
      symbol: row.symbol,
      name: row.name,
      guidance: null,
      tag: "رادار الانعكاس",
      entry: row.lastPrice,
      target: row.upper,
      stop: row.stop,
    });
  }

  const rows: RecoveryAlternative[] = [];
  for (const seed of merged.values()) {
    const full = sizeLot(targetLoss, seed.entry, seed.target);
    const partial = sizeLot(recoveryTargetAmount(input.loss, 50), seed.entry, seed.target);
    if (!full || !partial) continue;
    rows.push({
      symbol: seed.symbol,
      name: seed.name,
      guidance: seed.guidance,
      tags: seed.tags,
      entry: seed.entry,
      target: seed.target,
      stop: seed.stop,
      shares: full.shares,
      allocation: full.allocation,
      partialShares: partial.shares,
      partialAllocation: partial.allocation,
      partialGain: partial.gain,
    });
  }
  return rows
    .sort((left, right) => (right.target - right.entry) / right.entry - (left.target - left.entry) / left.entry || left.symbol.localeCompare(right.symbol))
    .slice(0, LIMIT);
}

function sizeLot(loss: number, entry: number, target: number): { shares: number; allocation: number; gain: number } | null {
  if (!(loss > 0) || !Number.isFinite(loss) || !(target > entry) || !(entry > 0)) return null;
  const upside = target - entry;
  if (!(upside > 0) || !Number.isFinite(upside)) return null;
  const rawShares = loss / upside;
  if (!Number.isFinite(rawShares) || !(rawShares > 0)) return null;
  const shares = Math.ceil(rawShares - 1e-9);
  if (!(shares >= 1) || !Number.isFinite(shares)) return null;
  const allocation = roundRiyal(shares * entry);
  const gain = roundRiyal(shares * upside);
  if (!Number.isFinite(allocation) || !Number.isFinite(gain)) return null;
  return { shares, allocation, gain };
}

function eligible(symbol: string, name: string, filter: ShariahFilter): boolean {
  const ticker = symbol.trim().toUpperCase();
  if (!/^[1-8]\d{3}$/.test(ticker)) return false;
  if (isUnlistedSymbol(ticker) || isBlockedSymbol(ticker, null, name) || isDebtInstrument(ticker, name) || isFundName(name)) return false;
  return passesShariahFilter(ticker, filter);
}

