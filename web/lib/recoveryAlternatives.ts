import type { FastReboundRow } from "@/lib/fastRebound";
import { FAST_REBOUND_STRONG_SCORE } from "@/lib/fastRebound";
import { discoverFlowSize, type DiscoverFlowSize } from "@/lib/marketDiscover";
import { roundRiyal, type PaperPosition } from "@/lib/paperPortfolio";
import { TASI_COMPLIANCE_UNIVERSE } from "@/prisma/tasiUniverse";
import { isFundName } from "@/lib/purification";
import type { ReversalRow } from "@/lib/reversalRadar";
import { buildStrategyRows, planSwing, type StrategySources } from "@/lib/rizgStrategy";
import { scoreRecoveryEngines, type RecoveryEngineSnapshot } from "@/lib/recoveryConsensus";
import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { holdingPnl } from "@/lib/targetNotice";

const EXIT_GUIDANCE = new Set(["خروج حذر", "خروج كلي"]);
const LIMIT = 6;
const GUIDANCE_RANK: Record<string, number> = {
  "دخول آمن": 4,
  "دخول حذر": 3,
  مراقبة: 2,
};
const LIQUIDITY_RANK: Record<DiscoverFlowSize, number> = {
  "سيولة قليلة": 1,
  "سيولة متوسطة": 2,
  "سيولة كبيرة": 3,
};
const SECTOR_BY_SYMBOL = new Map(TASI_COMPLIANCE_UNIVERSE.map((row) => [row.symbol.trim().toUpperCase(), row.sector.trim()]));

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
  sector: string;
  liquidityTier: DiscoverFlowSize;
  slice: number;
  reasons: string[];
  target2: number;
  rr: number | null;
  recoverPct: number | null;
  sourceNote: string;
}

interface Seed {
  symbol: string;
  name: string;
  guidance: string | null;
  tag: string;
  entry: number;
  target: number;
  stop: number;
  score: number;
  sector: string;
  target2: number;
  rr: number | null;
  sourceNote: string;
  engineReasons: string[];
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
  engines?: ReadonlyMap<string, RecoveryEngineSnapshot>;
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
    if (seed.score > current.score) current.score = seed.score;
    if (!current.sector && seed.sector) current.sector = seed.sector;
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
      score: 0,
      sector: sectorFor(row.symbol, ""),
      target2: row.target1,
      rr: null,
      sourceNote: "",
      engineReasons: [],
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
        score: 0,
        sector: sectorFor(row.symbol, ""),
        target2: row.target1,
        rr: null,
        sourceNote: "",
        engineReasons: [],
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
      score: 0,
      sector: sectorFor(row.symbol, ""),
      target2: row.target1,
      rr: null,
      sourceNote: "",
      engineReasons: [],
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
      score: 0,
      sector: sectorFor(row.symbol, row.sector),
      target2: built.target1,
      rr: null,
      sourceNote: "",
      engineReasons: [],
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
      score: Number.isFinite(row.score) ? row.score : 0,
      sector: sectorFor(row.symbol, row.sector),
      target2: row.target,
      rr: null,
      sourceNote: "",
      engineReasons: [],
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
      score: 0,
      sector: sectorFor(row.symbol, row.sector),
      target2: row.upper,
      rr: null,
      sourceNote: "",
      engineReasons: [],
    });
  }

  const ranked = [...merged.values()]
    .map((seed) => applyEngines(seed, input.engines?.get(seed.symbol)))
    .filter((seed) => seed.target > seed.entry && seed.entry > seed.stop && sizeLot(targetLoss, seed.entry, seed.target))
    .map((seed) => {
      const liquidity = liquidityReading(seed.symbol, input.strategy.liquidity);
      return { ...seed, liquidityTier: liquidity.tier, liquidityKnown: liquidity.known };
    })
    .sort(compareRecoveryStrength);
  const picked = diversifySectors(ranked, LIMIT);
  const rows: RecoveryAlternative[] = [];
  let remaining = targetLoss;
  for (let index = 0; index < picked.length; index += 1) {
    const seed = picked[index];
    const slice = index === picked.length - 1 ? remaining : roundRiyal(targetLoss / picked.length);
    remaining = roundRiyal(Math.max(0, remaining - (Number.isFinite(slice) ? slice : 0)));
    const budget = slice > 0 && Number.isFinite(slice) ? slice : 0;
    const full = sizeLot(budget, seed.entry, seed.target);
    const partial = sizeLot(recoveryTargetAmount(budget, 50), seed.entry, seed.target);
    if (!full) continue;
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
      partialShares: partial?.shares ?? 0,
      partialAllocation: partial?.allocation ?? 0,
      partialGain: partial?.gain ?? 0,
      sector: seed.sector,
      liquidityTier: seed.liquidityTier,
      slice: budget,
      reasons: selectionReasons(seed, picked),
      target2: seed.target2,
      rr: seed.rr,
      recoverPct: full.allocation > 0 ? Math.round((targetLoss / full.allocation) * 1000) / 10 : null,
      sourceNote: seed.sourceNote,
    });
  }
  return rows;
}

function sectorFor(symbol: string, fallback: string): string {
  const listed = SECTOR_BY_SYMBOL.get(symbol.trim().toUpperCase());
  if (listed) return listed;
  return fallback.trim();
}

function liquidityReading(
  symbol: string,
  book: StrategySources["liquidity"],
): { tier: DiscoverFlowSize; known: boolean } {
  const print = book?.get(symbol.trim().toUpperCase());
  const amount = print?.inflow ?? print?.value;
  if (amount == null || !Number.isFinite(amount) || !(amount > 0)) return { tier: "سيولة قليلة", known: false };
  return { tier: discoverFlowSize(amount), known: true };
}

function applyEngines(seed: Seed & { tags: string[] }, snapshot: RecoveryEngineSnapshot | undefined): Seed & { tags: string[] } {
  if (!snapshot) {
    const risk = seed.entry - seed.stop;
    return {
      ...seed,
      target2: seed.target2 > seed.target ? seed.target2 : seed.target,
      rr: risk > 0 ? Math.round(((seed.target - seed.entry) / risk) * 10) / 10 : null,
    };
  }
  const plan = scoreRecoveryEngines(seed.entry, seed.stop, snapshot);
  const stop = plan.stop != null && plan.stop < seed.entry ? plan.stop : seed.stop;
  const target = plan.target1 != null && plan.target1 > seed.entry ? plan.target1 : seed.target;
  const target2 = plan.target2 != null && plan.target2 > target ? plan.target2 : Math.max(seed.target2, target);
  const risk = seed.entry - stop;
  return {
    ...seed,
    stop,
    target,
    target2,
    score: plan.score * 100 + seed.score,
    rr: plan.rr ?? (risk > 0 ? Math.round(((target - seed.entry) / risk) * 10) / 10 : null),
    sourceNote: plan.sourceNote,
    engineReasons: plan.reasons,
  };
}

function selectionReasons(
  seed: Seed & { tags: string[]; liquidityTier: DiscoverFlowSize; liquidityKnown: boolean },
  picked: Array<Seed & { tags: string[] }>,
): string[] {
  const reasons: string[] = [...seed.engineReasons];
  const sector = seed.sector.trim();
  const otherSector = picked.some((row) => {
    if (row.symbol === seed.symbol) return false;
    const other = row.sector.trim();
    return Boolean(sector && other && other !== sector);
  });
  if (otherSector) reasons.push("قطاع مختلف");
  if (seed.guidance === "دخول آمن" || seed.guidance === "دخول حذر" || (!seed.engineReasons.length && seed.score >= FAST_REBOUND_STRONG_SCORE)) {
    reasons.push("تصنيف قوي");
  }
  if (seed.liquidityKnown) reasons.push(seed.liquidityTier);
  return reasons;
}

function compareRecoveryStrength(
  left: Seed & { tags: string[]; liquidityTier: DiscoverFlowSize },
  right: Seed & { tags: string[]; liquidityTier: DiscoverFlowSize },
): number {
  const guidance = (GUIDANCE_RANK[right.guidance ?? ""] ?? 0) - (GUIDANCE_RANK[left.guidance ?? ""] ?? 0);
  if (guidance !== 0) return guidance;
  if (right.score !== left.score) return right.score - left.score;
  if (right.tags.length !== left.tags.length) return right.tags.length - left.tags.length;
  const liquidity = LIQUIDITY_RANK[right.liquidityTier] - LIQUIDITY_RANK[left.liquidityTier];
  if (liquidity !== 0) return liquidity;
  return left.symbol.localeCompare(right.symbol);
}

/** Keep one name per sector while another sector is still available, then fill the remaining slots. */
function diversifySectors<T extends { symbol: string; sector: string }>(rows: T[], limit: number): T[] {
  const picked: T[] = [];
  const used = new Set<string>();
  const sectors = new Set<string>();
  for (const row of rows) {
    if (picked.length >= limit) break;
    const sector = row.sector.trim() || row.symbol;
    if (sectors.has(sector)) continue;
    picked.push(row);
    used.add(row.symbol);
    sectors.add(sector);
  }
  if (picked.length >= limit) return picked;
  for (const row of rows) {
    if (picked.length >= limit) break;
    if (used.has(row.symbol)) continue;
    picked.push(row);
    used.add(row.symbol);
  }
  return picked;
}

/** Whole shares the slice can buy at the locked entry. Amount is shares × entry, never above the slice. */
export function sizeLot(budget: number, entry: number, target: number): { shares: number; allocation: number; gain: number } | null {
  if (!(budget > 0) || !Number.isFinite(budget) || !(target > entry) || !(entry > 0) || !Number.isFinite(entry) || !Number.isFinite(target)) {
    return null;
  }
  const shares = Math.floor(budget / entry);
  if (!(shares >= 1) || !Number.isFinite(shares)) return null;
  const allocation = roundRiyal(shares * entry);
  const gain = roundRiyal(shares * (target - entry));
  if (!Number.isFinite(allocation) || !Number.isFinite(gain) || allocation > budget + 0.001) return null;
  return { shares, allocation, gain };
}

export function formatRecoverySar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ر.س`;
}

export interface RecoveryPlanLock {
  rows: RecoveryAlternative[];
  targetLoss: number;
}

/** Keep the first locked entry, target, stop, and membership. Live ticks do not rewrite the plan. */
export function freezeRecoveryPlan(
  previous: RecoveryPlanLock | null,
  liveRows: RecoveryAlternative[],
  targetLoss: number,
  refresh = false,
): RecoveryPlanLock {
  if (!refresh && previous && previous.rows.length > 0) return previous;
  return { rows: liveRows, targetLoss: Number.isFinite(targetLoss) ? targetLoss : 0 };
}

function eligible(symbol: string, name: string, filter: ShariahFilter): boolean {
  const ticker = symbol.trim().toUpperCase();
  if (!/^[1-8]\d{3}$/.test(ticker)) return false;
  if (isUnlistedSymbol(ticker) || isBlockedSymbol(ticker, null, name) || isDebtInstrument(ticker, name) || isFundName(name)) return false;
  return passesShariahFilter(ticker, filter);
}

