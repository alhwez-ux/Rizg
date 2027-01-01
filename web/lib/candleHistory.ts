export type CandleHistoryBar = {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number | null;
};

const YAHOO_CHART = "https://query1.finance.yahoo.com/v8/finance/chart";
const YAHOO_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
const YAHOO_TTL_MS = 30 * 60_000;
const RIYADH_OFFSET_MS = 3 * 60 * 60 * 1000;
const VOLUME_COMPLETE_RATIO = 0.8;

const yahooCache = new Map<string, { at: number; bars: CandleHistoryBar[] }>();

function positive(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function nearlyEqual(left: number | null, right: number | null): boolean {
  if (left == null || right == null) return left == null && right == null;
  return Math.abs(left - right) <= Math.max(1e-6, Math.abs(left) * 1e-6);
}

function samePrint(left: CandleHistoryBar, right: CandleHistoryBar): boolean {
  return (
    nearlyEqual(left.open, right.open) &&
    nearlyEqual(left.high, right.high) &&
    nearlyEqual(left.low, right.low) &&
    nearlyEqual(left.close, right.close) &&
    nearlyEqual(left.volume, right.volume)
  );
}

function riyadhDay(stamp: unknown): string | null {
  const seconds = typeof stamp === "number" ? stamp : Number(stamp);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000 + RIYADH_OFFSET_MS).toISOString().slice(0, 10);
}

function sessionWeekday(date: string): boolean {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return day !== 5 && day !== 6;
}

function incompleteAgainst(primary: CandleHistoryBar, complete: CandleHistoryBar | undefined): boolean {
  if (!complete) return false;
  if (primary.volume == null || complete.volume == null || !(complete.volume > 0)) return false;
  return primary.volume < complete.volume * VOLUME_COMPLETE_RATIO;
}

/** TickChart bars win when they are a full distinct session; gap bars fill missing or duplicate days. */
export function completeDailyBars(primary: CandleHistoryBar[], gaps: CandleHistoryBar[]): CandleHistoryBar[] {
  const merged = new Map<string, CandleHistoryBar>();
  for (const bar of gaps) {
    if (sessionWeekday(bar.date)) merged.set(bar.date, bar);
  }
  let previousPrimary: CandleHistoryBar | null = null;
  for (const bar of primary) {
    if (!sessionWeekday(bar.date)) continue;
    const duplicate = previousPrimary != null && samePrint(previousPrimary, bar);
    previousPrimary = bar;
    if (duplicate) continue;
    if (incompleteAgainst(bar, merged.get(bar.date))) continue;
    merged.set(bar.date, bar);
  }
  return [...merged.values()].sort((left, right) => left.date.localeCompare(right.date));
}

export function parseYahooDailyBars(payload: unknown): CandleHistoryBar[] {
  if (!payload || typeof payload !== "object") return [];
  const chart = (payload as { chart?: { result?: unknown } }).chart;
  const result = Array.isArray(chart?.result) ? chart.result[0] : null;
  if (!result || typeof result !== "object") return [];
  const stamps = (result as { timestamp?: unknown }).timestamp;
  const indicators = (result as { indicators?: { quote?: unknown } }).indicators;
  const quote = Array.isArray(indicators?.quote) ? indicators.quote[0] : null;
  if (!Array.isArray(stamps) || !quote || typeof quote !== "object") return [];
  const opens = (quote as { open?: unknown }).open;
  const highs = (quote as { high?: unknown }).high;
  const lows = (quote as { low?: unknown }).low;
  const closes = (quote as { close?: unknown }).close;
  const volumes = (quote as { volume?: unknown }).volume;
  if (!Array.isArray(opens) || !Array.isArray(highs) || !Array.isArray(lows) || !Array.isArray(closes)) return [];
  const bars = new Map<string, CandleHistoryBar>();
  for (let index = 0; index < stamps.length; index += 1) {
    const date = riyadhDay(stamps[index]);
    const open = positive(opens[index]);
    const high = positive(highs[index]);
    const low = positive(lows[index]);
    const close = positive(closes[index]);
    if (!date || open == null || high == null || low == null || close == null) continue;
    if (high < low || high < Math.max(open, close) || low > Math.min(open, close)) continue;
    bars.set(date, {
      date,
      open,
      high,
      low,
      close,
      volume: Array.isArray(volumes) ? positive(volumes[index]) : null,
    });
  }
  return [...bars.values()].sort((left, right) => left.date.localeCompare(right.date));
}

export async function readYahooDailyBars(symbol: string): Promise<CandleHistoryBar[]> {
  const ticker = symbol.trim().toUpperCase();
  const hit = yahooCache.get(ticker);
  if (hit && Date.now() - hit.at < YAHOO_TTL_MS) return hit.bars.map((bar) => ({ ...bar }));
  const yahooSymbol = ticker === "TASI" ? "%5ETASI.SR" : `${encodeURIComponent(ticker)}.SR`;
  const hosts = [YAHOO_CHART, "https://query2.finance.yahoo.com/v8/finance/chart"];
  for (const host of hosts) {
    try {
      const response = await fetch(`${host}/${yahooSymbol}?interval=1d&range=6mo`, {
        cache: "no-store",
        headers: { "User-Agent": YAHOO_UA, Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      });
      const payload = response.ok ? await response.json().catch(() => null) : null;
      const bars = parseYahooDailyBars(payload);
      if (!bars.length) continue;
      yahooCache.set(ticker, { at: Date.now(), bars });
      return bars;
    } catch {
      continue;
    }
  }
  return hit?.bars.map((bar) => ({ ...bar })) ?? [];
}
