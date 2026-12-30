import { apiFetch } from "@/lib/api";
import { fetchDailySeries, type OhlcBar } from "@/lib/dailySeries";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import type { LiveStockQuote } from "@/lib/liveFeed";
import { liveStockQuote } from "@/lib/liveFeedQuote";
import {
  canonicalCloseFields,
  quoteDisplayReady,
  quoteMapBridge,
  type CanonicalQuote,
  type QuoteSessionStore,
} from "@/lib/quoteSession";
import { isBlockedSymbol, isDebtInstrument, isExchangeFund, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { nowRiyadh, tasiSessionPhase } from "@/lib/tasiClock";

export const RVOL_TARGET = 2;
export const RVOL_WATCH = 1.5;
export const BUY_SHARE_MIN = 0.55;
export const LIMIT_CHASE_PCT = 9.5;
export const TRADE_BURST_RATIO = 2;
export const AVG_TRADE_ELEVATED = 1.5;
const HISTORY_SESSIONS = 20;
const HISTORY_MIN = 10;
const CANDIDATE_CAP = 36;

export type TradeBurstClass = "confirmed" | "watch" | "distributive";

export const TRADE_BURST_LABEL: Record<TradeBurstClass, string> = {
  confirmed: "انطلاق مؤكد",
  watch: "بداية حركة (مراقبة)",
  distributive: "تحذير: انفجار تصريفي",
};

/** Semantic rank: confirmed first when sorting descending. */
export const TRADE_BURST_RANK: Record<TradeBurstClass, number> = {
  confirmed: 0,
  watch: 1,
  distributive: 2,
};

export type TradeBurstClassSort = "desc" | "asc";

export function nextTradeBurstClassSort(current: TradeBurstClassSort | null): TradeBurstClassSort {
  return current === "desc" ? "asc" : "desc";
}

export function orderTradeBurstRows(rows: TradeBurstRow[], sort: TradeBurstClassSort | null): TradeBurstRow[] {
  if (!sort) return rows;
  return [...rows].sort((left, right) => {
    const rank = TRADE_BURST_RANK[left.klass] - TRADE_BURST_RANK[right.klass];
    if (rank !== 0) return sort === "desc" ? rank : -rank;
    const leftRvol = left.rvol != null && Number.isFinite(left.rvol) ? left.rvol : Number.NEGATIVE_INFINITY;
    const rightRvol = right.rvol != null && Number.isFinite(right.rvol) ? right.rvol : Number.NEGATIVE_INFINITY;
    if (leftRvol !== rightRvol) return rightRvol - leftRvol;
    return left.symbol.localeCompare(right.symbol, "en");
  });
}

export interface TapeEnrichment {
  symbol: string;
  lastPrice: number | null;
  netFlow: number | null;
  volume: number | null;
  turnover: number | null;
  quoteMode: string | null;
  sessionDate: string | null;
}

export interface TradeBurstRow {
  symbol: string;
  name: string;
  price: number;
  changePct: number | null;
  rvol: number | null;
  tradesPerMin: number | null;
  tradeBurst: number | null;
  avgTradeValue: number | null;
  buyShare: number | null;
  netFlow: number | null;
  rangePos: number | null;
  vwapProxy: number | null;
  klass: TradeBurstClass;
  fallbacks: string[];
  unsynced: boolean;
  score: number;
}

export interface TradeBurstScan {
  rows: TradeBurstRow[];
  scannedAt: string;
  live: boolean;
}

function finite(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function positive(value: unknown): number | null {
  const parsed = finite(value);
  return parsed != null && parsed > 0 ? parsed : null;
}

function median(values: number[]): number | null {
  const ordered = values.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (!ordered.length) return null;
  const mid = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
}

function pricesDisagree(left: number, right: number): boolean {
  const gap = Math.abs(left - right);
  return gap >= 0.015 || gap / Math.max(left, right) >= 0.004;
}

/** Minutes since the 10:00 Asia/Riyadh open, floored at 1. After the close the full session is used. */
export function sessionElapsedMinutes(now: Date = new Date()): number {
  const riyadh = nowRiyadh(now);
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes() + riyadh.getUTCSeconds() / 60;
  const open = 10 * 60;
  const close = 15 * 60;
  if (minutes <= open) return 1;
  return Math.max(1, Math.min(close, minutes) - open);
}

export function averageSessionVolume(bars: OhlcBar[], sessionDate: string | null): number | null {
  const prior = bars.filter((bar) => bar.volume != null && bar.volume > 0 && (!sessionDate || bar.date < sessionDate));
  const window = prior.slice(-HISTORY_SESSIONS);
  if (window.length < HISTORY_MIN) return null;
  const sum = window.reduce((total, bar) => total + (bar.volume ?? 0), 0);
  return sum / window.length;
}

export function timeAdjustedRvol(volume: number | null, averageVolume: number | null, elapsedMinutes: number): number | null {
  if (volume == null || !(volume > 0) || averageVolume == null || !(averageVolume > 0)) return null;
  const fraction = Math.max(elapsedMinutes / 300, 0.05);
  return volume / (averageVolume * fraction);
}

function rangePosition(price: number, high: number | null, low: number | null): number | null {
  if (high == null || low == null || !(high > low)) return null;
  return (price - low) / (high - low);
}

function vwapProxy(price: number, high: number | null, low: number | null, open: number | null): number | null {
  if (high != null && low != null && high > 0 && low > 0) return (high + low + price) / 3;
  return open;
}

function buyShareOf(netFlow: number | null, turnover: number | null): number | null {
  if (netFlow == null || turnover == null || !(turnover > 0)) return null;
  const share = 0.5 + netFlow / (2 * turnover);
  if (!Number.isFinite(share)) return null;
  return Math.min(1, Math.max(0, share));
}

export function parseTapeEnrichment(payload: unknown): Map<string, TapeEnrichment> {
  const body = payload && typeof payload === "object" ? (payload as { data?: unknown }) : {};
  const rows = Array.isArray(body.data) ? body.data : [];
  const map = new Map<string, TapeEnrichment>();
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const symbol = String(row.symbol ?? "").trim().toUpperCase();
    if (!/^\d{4}$/.test(symbol)) continue;
    const sessionDate = String(row.session_date ?? row.sessionDate ?? "").slice(0, 10);
    map.set(symbol, {
      symbol,
      lastPrice: positive(row.last_price ?? row.price),
      netFlow: finite(row.net_flow),
      volume: positive(row.volume),
      turnover: positive(row.value_traded ?? row.turnover),
      quoteMode: String(row.quote_mode ?? "").trim() || null,
      sessionDate: /^\d{4}-\d{2}-\d{2}$/.test(sessionDate) ? sessionDate : null,
    });
  }
  return map;
}

export async function fetchTapeEnrichment(): Promise<Map<string, TapeEnrichment>> {
  try {
    const response = await apiFetch("/api/v1/tickchart/tape", { timeoutMs: 20_000 });
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload) return new Map();
    return parseTapeEnrichment(payload);
  } catch {
    return new Map();
  }
}

function eligible(symbol: string, name: string, filter: ShariahFilter): boolean {
  if (!/^[1-8]\d{3}$/.test(symbol)) return false;
  if (isBlockedSymbol(symbol, null, name) || isDebtInstrument(symbol, name) || isExchangeFund(symbol, name)) return false;
  return passesShariahFilter(symbol, filter);
}

interface Draft {
  symbol: string;
  name: string;
  price: number;
  changePct: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  turnover: number | null;
  trades: number | null;
  netFlow: number | null;
  unsynced: boolean;
  sessionDate: string | null;
}

/** A last-close tape, or a tape from an earlier session, is not the session price. */
function tapePrintComparable(enrich: TapeEnrichment | undefined, sessionDate: string | null): boolean {
  if (!enrich || enrich.lastPrice == null) return false;
  if (enrich.quoteMode === "last_close") return false;
  const phase = tasiSessionPhase();
  if (phase !== "open" && phase !== "preopen" && phase !== "auction") return false;
  if (enrich.sessionDate && sessionDate && enrich.sessionDate !== sessionDate) return false;
  return true;
}

function draftFromQuote(
  mapped: CanonicalQuote,
  tapeQuote: LiveStockQuote | null,
  enrich: TapeEnrichment | undefined,
): Draft | null {
  if (!quoteDisplayReady(mapped)) return null;
  const fields = canonicalCloseFields(mapped);
  if (fields.price == null) return null;
  const bridge = quoteMapBridge(mapped, tapeQuote);
  const name = displayCompanyTitle(mapped.symbol, tapeQuote?.name || "") || tapeQuote?.name || mapped.symbol;
  const tapePrice = enrich?.lastPrice ?? null;
  const tapeComparable = tapePrintComparable(enrich, mapped.sessionDate);
  const unsynced = tapeComparable && tapePrice != null && pricesDisagree(fields.price, tapePrice);
  const netFlow = !unsynced && enrich?.netFlow != null && enrich.netFlow !== 0 ? enrich.netFlow : null;
  return {
    symbol: mapped.symbol,
    name,
    price: fields.price,
    changePct: fields.changePct,
    open: fields.open,
    high: mapped.high != null && mapped.high > 0 ? mapped.high : null,
    low: mapped.low != null && mapped.low > 0 ? mapped.low : null,
    volume: bridge?.volume ?? enrich?.volume ?? null,
    turnover: bridge?.turnover ?? enrich?.turnover ?? null,
    trades: bridge?.trades ?? tapeQuote?.trades ?? null,
    netFlow,
    unsynced,
    sessionDate: mapped.sessionDate,
  };
}

function classify(input: {
  rvol: number | null;
  tradeBurst: number | null;
  price: number;
  open: number | null;
  vwap: number | null;
  rangePos: number | null;
  changePct: number | null;
  buyShare: number | null;
  avgTradeElevated: boolean;
  unsynced: boolean;
}): TradeBurstClass | null {
  const burst = (input.rvol != null && input.rvol >= RVOL_TARGET) || (input.tradeBurst != null && input.tradeBurst >= TRADE_BURST_RATIO);
  const belowAnchor = (input.vwap != null && input.price < input.vwap) || (input.open != null && input.price < input.open);
  const negative = input.changePct != null && input.changePct < 0;
  if (burst && (belowAnchor || negative)) return "distributive";
  if (input.unsynced) return burst || (input.rvol != null && input.rvol >= RVOL_WATCH) ? "watch" : null;
  const exhausted = input.changePct != null && input.changePct >= LIMIT_CHASE_PCT;
  if (exhausted) return null;
  const aboveAnchor = (input.vwap != null ? input.price >= input.vwap : true) && (input.open != null ? input.price >= input.open : true);
  const upperThird = input.rangePos != null && input.rangePos >= 2 / 3;
  const smartOk = input.buyShare == null ? input.avgTradeElevated : input.buyShare >= BUY_SHARE_MIN;
  if (
    input.rvol != null &&
    input.rvol >= RVOL_TARGET &&
    (input.tradeBurst == null || input.tradeBurst >= TRADE_BURST_RATIO) &&
    aboveAnchor &&
    upperThird &&
    (input.changePct == null || input.changePct > 0) &&
    smartOk
  ) {
    return "confirmed";
  }
  if ((input.rvol != null && input.rvol >= RVOL_WATCH) || (input.tradeBurst != null && input.tradeBurst >= TRADE_BURST_RATIO)) {
    if (aboveAnchor && (input.changePct == null || input.changePct >= 0)) return "watch";
  }
  return null;
}

function scoreOf(row: Pick<TradeBurstRow, "klass" | "rvol" | "tradeBurst" | "buyShare" | "changePct">): number {
  const klass = row.klass === "confirmed" ? 300 : row.klass === "watch" ? 200 : 100;
  return klass + (row.rvol ?? 0) * 10 + (row.tradeBurst ?? 0) * 4 + (row.buyShare ?? 0) * 20 + Math.max(0, row.changePct ?? 0);
}

export function buildTradeBurstRows(
  session: QuoteSessionStore,
  tapeQuotes: LiveStockQuote[],
  enrich: Map<string, TapeEnrichment>,
  averages: Map<string, number>,
  filter: ShariahFilter,
  now: Date = new Date(),
): TradeBurstRow[] {
  const elapsed = sessionElapsedMinutes(now);
  const drafts: Draft[] = [];
  for (const mapped of session.quoteMap.values()) {
    const tapeQuote = liveStockQuote(tapeQuotes, mapped.symbol);
    const draft = draftFromQuote(mapped, tapeQuote, enrich.get(mapped.symbol));
    if (!draft || !eligible(draft.symbol, draft.name, filter)) continue;
    drafts.push(draft);
  }
  const tradeRates = drafts
    .map((draft) => (draft.trades != null && draft.trades > 0 ? draft.trades / elapsed : null))
    .filter((value): value is number => value != null);
  const volumeRates = drafts
    .map((draft) => (draft.volume != null && draft.volume > 0 ? draft.volume / elapsed : null))
    .filter((value): value is number => value != null);
  const avgTradeValues = drafts
    .map((draft) => (draft.turnover != null && draft.trades != null && draft.trades > 0 ? draft.turnover / draft.trades : null))
    .filter((value): value is number => value != null);
  const medianTrades = median(tradeRates);
  const medianVolume = median(volumeRates);
  const medianAvgTrade = median(avgTradeValues);

  const rows: TradeBurstRow[] = [];
  for (const draft of drafts) {
    const fallbacks: string[] = [];
    const tradesPerMin = draft.trades != null && draft.trades > 0 ? draft.trades / elapsed : null;
    const volumePerMin = draft.volume != null && draft.volume > 0 ? draft.volume / elapsed : null;
    let tradeBurst = tradesPerMin != null && medianTrades != null ? tradesPerMin / medianTrades : null;
    if (tradeBurst == null && volumePerMin != null && medianVolume != null) {
      tradeBurst = volumePerMin / medianVolume;
      fallbacks.push("بديل سرعة الحجم");
    }
    const avgTradeValue = draft.turnover != null && draft.trades != null && draft.trades > 0 ? draft.turnover / draft.trades : null;
    if (draft.trades == null) fallbacks.push("عدد الصفقات غير متوفر");
    const averageVolume = averages.get(draft.symbol) ?? null;
    let rvol = timeAdjustedRvol(draft.volume, averageVolume, elapsed);
    if (rvol == null && volumePerMin != null && medianVolume != null) {
      rvol = volumePerMin / medianVolume;
      fallbacks.push("بديل RVOL");
    }
    const buyShare = buyShareOf(draft.netFlow, draft.turnover);
    if (buyShare == null) fallbacks.push("الدلتا غير متوفرة");
    const vwap = vwapProxy(draft.price, draft.high, draft.low, draft.open);
    fallbacks.push(draft.high == null || draft.low == null ? "بديل VWAP من الافتتاح" : "بديل VWAP");
    const rangePos = rangePosition(draft.price, draft.high, draft.low);
    const avgTradeElevated = avgTradeValue != null && medianAvgTrade != null ? avgTradeValue >= medianAvgTrade * AVG_TRADE_ELEVATED : false;
    const klass = classify({
      rvol,
      tradeBurst,
      price: draft.price,
      open: draft.open,
      vwap,
      rangePos,
      changePct: draft.changePct,
      buyShare,
      avgTradeElevated,
      unsynced: draft.unsynced,
    });
    if (!klass) continue;
    const row: TradeBurstRow = {
      symbol: draft.symbol,
      name: draft.name,
      price: draft.price,
      changePct: draft.changePct,
      rvol,
      tradesPerMin,
      tradeBurst,
      avgTradeValue,
      buyShare,
      netFlow: draft.netFlow,
      rangePos,
      vwapProxy: vwap,
      klass,
      fallbacks,
      unsynced: draft.unsynced,
      score: 0,
    };
    row.score = scoreOf(row);
    rows.push(row);
  }
  return rows.sort((left, right) => right.score - left.score || left.symbol.localeCompare(right.symbol, "en"));
}

export function preliminaryBurstSymbols(
  session: QuoteSessionStore,
  tapeQuotes: LiveStockQuote[],
  enrich: Map<string, TapeEnrichment>,
  filter: ShariahFilter,
  now: Date = new Date(),
): string[] {
  const elapsed = sessionElapsedMinutes(now);
  const scored: { symbol: string; rate: number }[] = [];
  for (const mapped of session.quoteMap.values()) {
    const tapeQuote = liveStockQuote(tapeQuotes, mapped.symbol);
    const draft = draftFromQuote(mapped, tapeQuote, enrich.get(mapped.symbol));
    if (!draft || !eligible(draft.symbol, draft.name, filter)) continue;
    const rate = (draft.trades ?? 0) / elapsed + (draft.volume ?? 0) / elapsed / 10_000;
    if (rate > 0) scored.push({ symbol: draft.symbol, rate });
  }
  return scored
    .sort((left, right) => right.rate - left.rate)
    .slice(0, CANDIDATE_CAP)
    .map((row) => row.symbol);
}

export async function loadVolumeAverages(symbols: string[], sessionDate: string | null): Promise<Map<string, number>> {
  const averages = new Map<string, number>();
  await Promise.all(
    symbols.map(async (symbol) => {
      try {
        const series = await fetchDailySeries(symbol);
        const average = averageSessionVolume(series.bars, sessionDate);
        if (average != null) averages.set(symbol, average);
      } catch {
        /* the fallback RVOL badge covers a missing history */
      }
    }),
  );
  return averages;
}

export function scanIsLive(now: Date = new Date()): boolean {
  const phase = tasiSessionPhase(now);
  return phase === "open" || phase === "auction" || phase === "preopen";
}
