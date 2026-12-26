import { mergeSeries, parseOhlcBars, seriesStale, type OhlcBar, type SeriesSource } from "@/lib/dailySeries";

export interface TasiHistory {
  bars: OhlcBar[];
  source: SeriesSource;
  lastDate: string | null;
}

export const TASI_HISTORY_SOURCE_LABEL: Record<SeriesSource, string> = {
  tickerchart: "تيكرتشارت",
  yahoo: "ياهو",
  merged: "تيكرتشارت / ياهو",
  none: "لا مصدر",
};

const HISTORY_MS = 30 * 60_000;
let cache: { at: number; history: TasiHistory } | null = null;

export function tasiHistorySourceLabel(source: string | null | undefined): string {
  if (source === "tickerchart" || source === "yahoo" || source === "merged" || source === "none") {
    return TASI_HISTORY_SOURCE_LABEL[source];
  }
  if (source === "cache") return "كاش";
  return source?.trim() || TASI_HISTORY_SOURCE_LABEL.none;
}

export function parseTasiHistory(payload: unknown): TasiHistory {
  const body = payload && typeof payload === "object" ? (payload as { bars?: unknown; source?: unknown; lastDate?: unknown }) : {};
  const bars = parseOhlcBars(body.bars);
  const source = body.source === "tickerchart" || body.source === "yahoo" || body.source === "merged" ? body.source : bars.length ? "yahoo" : "none";
  return { bars, source, lastDate: bars.at(-1)?.date ?? (typeof body.lastDate === "string" ? body.lastDate : null) };
}

/** Shared TASI daily series: TickChart first, Yahoo `^TASI.SR` when history is missing or stale. */
export async function fetchTasiHistory(): Promise<TasiHistory> {
  if (cache && Date.now() - cache.at < HISTORY_MS && cache.history.bars.length) return cache.history;
  try {
    const response = await fetch("/api/market/tasi-history", { cache: "no-store", credentials: "include" });
    const history = parseTasiHistory(await response.json().catch(() => null));
    if (history.bars.length) {
      cache = { at: Date.now(), history };
      return history;
    }
  } catch {
    /* the last shared series stays available */
  }
  return cache?.history ?? { bars: [], source: "none", lastDate: null };
}

export function cachedTasiHistory(): TasiHistory | null {
  return cache?.history ?? null;
}

export function tasiHistoryStale(history: TasiHistory, now?: Date): boolean {
  return seriesStale(history.bars, now);
}

export { mergeSeries };
