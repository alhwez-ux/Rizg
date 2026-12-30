import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import { riyadhDateOf } from "@/lib/liquidityGuard";
import type { LiveFeedSnapshot, LiveStockQuote } from "@/lib/liveFeed";
import { readLiveFeed } from "@/lib/liveFeedStore";
import { isPostCloseSession, latestCompletedSession } from "@/lib/tasiClock";
import { isValidLongPlan } from "@/lib/tradeGeometry";

export type SessionClose = {
  symbol: string;
  price: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  changePct: number | null;
  sessionDate: string;
};

type HistoryBar = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

const MIN_GIFT_BARS = 16;

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function sessionDateOf(stock: LiveStockQuote, feed: LiveFeedSnapshot, completed: string): string | null {
  const stamped = String(stock.sessionDate ?? "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(stamped)) return stamped;
  const printed = riyadhDateOf(stock.asOf);
  if (printed) return printed;
  const received = riyadhDateOf(feed.receivedAt);
  return received === completed ? completed : null;
}

/** Completed-session TickerChart closes already held by the live-feed store. Does not write quotes. */
export async function readCompletedSessionCloses(now: Date = new Date()): Promise<Map<string, SessionClose>> {
  const closes = new Map<string, SessionClose>();
  if (!isPostCloseSession(now)) return closes;
  const feed = await readLiveFeed();
  if (!feed?.stocks?.length) return closes;
  const completed = latestCompletedSession(now);
  for (const stock of feed.stocks) {
    const symbol = String(stock.symbol ?? "").trim().toUpperCase();
    const price = positive(stock.price);
    const open = positive(stock.open) ?? price;
    const high = positive(stock.high) ?? price;
    const low = positive(stock.low) ?? price;
    const volume = positive(stock.volume);
    const sessionDate = sessionDateOf(stock, feed, completed);
    if (!/^\d{4}$/.test(symbol) || price == null || open == null || high == null || low == null || volume == null) continue;
    if (sessionDate !== completed || high < low) continue;
    closes.set(symbol, {
      symbol,
      price,
      open,
      high,
      low,
      volume,
      changePct: stock.changePct != null && Number.isFinite(stock.changePct) ? stock.changePct : null,
      sessionDate,
    });
  }
  return closes;
}

function rewriteClosePlan(row: Record<string, unknown>, close: number): void {
  const previous = positive(row.close_price) ?? positive(row.last_price);
  const entry = positive(row.entry_price);
  row.close_price = close;
  row.last_price = close;
  if (previous == null || entry == null || Math.abs(entry - previous) > 0.02) return;
  const ratio = close / previous;
  const target = positive(row.target_price);
  const stop = positive(row.stop_loss);
  const nextTarget = target != null ? Math.round(target * ratio * 100) / 100 : Math.round(close * 1.018 * 100) / 100;
  const nextStop = stop != null ? Math.round(stop * ratio * 100) / 100 : Math.round(close * 0.988 * 100) / 100;
  const nextEntry = Math.round(close * 100) / 100;
  if (!isValidLongPlan(nextEntry, nextTarget, nextStop)) return;
  row.entry_price = nextEntry.toFixed(2);
  row.target_price = nextTarget.toFixed(2);
  row.stop_loss = nextStop.toFixed(2);
}

/** After the close, saved recommendation rows use the completed TickerChart session close. */
export function alignRecommendationCloses(
  rows: unknown,
  closes: Map<string, SessionClose>,
): Record<string, unknown>[] {
  if (!Array.isArray(rows) || closes.size === 0) return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
  return rows.map((item) => {
    if (!item || typeof item !== "object") return item as Record<string, unknown>;
    const row = { ...(item as Record<string, unknown>) };
    const symbol = String(row.symbol ?? "").trim().toUpperCase();
    const close = closes.get(symbol);
    if (!close) return row;
    const current = positive(row.close_price) ?? positive(row.last_price);
    if (current != null && Math.abs(current - close.price) < 0.005) {
      if (close.changePct != null) row.change_percent = close.changePct;
      return row;
    }
    rewriteClosePlan(row, Math.round(close.price * 100) / 100);
    if (close.changePct != null) row.change_percent = close.changePct;
    return row;
  });
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function parseDailyBars(raw: unknown): HistoryBar[] {
  if (!Array.isArray(raw)) return [];
  const bars = new Map<string, HistoryBar>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const date = String(row.date ?? row.session_date ?? "").slice(0, 10);
    const open = positive(row.open);
    const high = positive(row.high);
    const low = positive(row.low);
    const close = positive(row.close);
    const volume = positive(row.volume);
    if (date.length < 10 || open == null || high == null || low == null || close == null || volume == null) continue;
    if (high < low || high < Math.max(open, close) || low > Math.min(open, close)) continue;
    bars.set(date, { date, open, high, low, close, volume });
  }
  return [...bars.values()].sort((a, b) => a.date.localeCompare(b.date));
}

async function bundledDailyBars(symbol: string): Promise<HistoryBar[]> {
  const roots = [path.join(process.cwd(), "data"), path.join(process.cwd(), "..", "data")];
  let cache: HistoryBar[] = [];
  let daily: HistoryBar[] = [];
  for (const root of roots) {
    if (!cache.length) {
      const payload = await readJson(path.join(root, "ohlc_cache", `${symbol}.json`));
      const rows = payload && typeof payload === "object" ? (payload as { bars?: unknown }).bars : null;
      cache = parseDailyBars(rows);
    }
    if (!daily.length) {
      const payload = await readJson(path.join(root, "tickchart_daily.json"));
      const book = payload && typeof payload === "object" ? (payload as { bars?: unknown }).bars : null;
      const rows = book && typeof book === "object" ? (book as Record<string, unknown>)[symbol] : null;
      daily = parseDailyBars(rows);
    }
    if (cache.length || daily.length) break;
  }
  const merged = new Map<string, HistoryBar>();
  for (const bar of cache) merged.set(bar.date, bar);
  for (const bar of daily) merged.set(bar.date, bar);
  return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-90);
}

async function candleSymbols(): Promise<string[]> {
  const roots = [path.join(process.cwd(), "data", "ohlc_cache"), path.join(process.cwd(), "..", "data", "ohlc_cache")];
  for (const root of roots) {
    try {
      const names = await readdir(root);
      const symbols = names
        .map((name) => name.replace(/\.json$/i, "").trim().toUpperCase())
        .filter((symbol) => /^\d{4}$/.test(symbol));
      if (symbols.length) return symbols;
    } catch {
      /* try the repo data root when the web bundle is absent */
    }
  }
  return [];
}

/** Daily bars through the completed session, plus that session's TickerChart close when the store stops earlier. */
export async function buildCompletedGiftSnapshots(now: Date = new Date()): Promise<Array<{ symbol: string; bars: HistoryBar[] }>> {
  const closes = await readCompletedSessionCloses(now);
  if (closes.size === 0) return [];
  const completed = latestCompletedSession(now);
  const symbols = new Set<string>([...closes.keys(), ...(await candleSymbols())]);
  const snapshots: Array<{ symbol: string; bars: HistoryBar[] }> = [];
  for (const symbol of symbols) {
    const close = closes.get(symbol);
    if (!close) continue;
    const bars = (await bundledDailyBars(symbol)).filter((bar) => bar.date <= completed);
    const today: HistoryBar = {
      date: completed,
      open: close.open,
      high: close.high,
      low: close.low,
      close: close.price,
      volume: close.volume,
    };
    const last = bars.at(-1);
    if (!last || last.date !== completed) bars.push(today);
    else bars[bars.length - 1] = { ...last, ...today };
    if (bars.length < MIN_GIFT_BARS) continue;
    snapshots.push({ symbol, bars });
  }
  return snapshots;
}

export type ExpectedRatioSnapshot = {
  symbol: string;
  close: number;
  high: number;
  low: number;
  open: number;
  volume: number;
  change_percent: number | null;
  session_date: string;
  bars: HistoryBar[];
};

/** Completed-session bars for the next-day ratio scan. Prior bars stay behind today's close. */
export async function buildExpectedRatioSnapshots(now: Date = new Date()): Promise<ExpectedRatioSnapshot[]> {
  const closes = await readCompletedSessionCloses(now);
  if (closes.size === 0) return [];
  const completed = latestCompletedSession(now);
  const snapshots: ExpectedRatioSnapshot[] = [];
  for (const close of closes.values()) {
    const history = (await bundledDailyBars(close.symbol)).filter((bar) => bar.date < completed);
    if (history.length < 15) continue;
    const previous = history.at(-1)?.close ?? null;
    const change =
      close.changePct ??
      (previous != null && previous > 0 ? ((close.price - previous) / previous) * 100 : null);
    snapshots.push({
      symbol: close.symbol,
      close: close.price,
      high: close.high,
      low: close.low,
      open: close.open,
      volume: close.volume,
      change_percent: change,
      session_date: completed,
      bars: history,
    });
  }
  return snapshots;
}
