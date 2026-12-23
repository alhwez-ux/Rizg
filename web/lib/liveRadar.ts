import { apiFetch } from "@/lib/api";
import type { LiquidityTick } from "@/lib/liquidity";
import { authoritativeTickPrice } from "@/lib/livePrice";
import { parseQuoteGate, type QuoteGate } from "@/lib/quoteGate";
import { toFiniteNumber } from "@/lib/screener";
import { isValidLongPlan } from "@/lib/tradeGeometry";
import { HIDDEN_ACCUM_FLAG } from "@/lib/underWatch";

export type LiveRadarSignal = "entry" | "exit" | "trap" | "neutral";

export interface LiveRadarTrap {
  kind: string;
  label: string;
}

export interface LiveRadarReport {
  symbol: string;
  signal: LiveRadarSignal;
  entry: boolean;
  exit: boolean;
  trap: LiveRadarTrap | null;
  flow_verified: boolean;
  score: number;
  net_flow: number;
  inflow: number;
  outflow: number;
  buy_volume: number;
  sell_volume: number;
  buy_ratio: number | null;
  sell_ratio: number | null;
  last_price: number | null;
  vwap: number | null;
  session_vwap?: number | null;
  session_open?: number | null;
  /** Latest stored session open. Display fallback when the live open is withheld. */
  book_open?: number | null;
  session_high?: number | null;
  session_low?: number | null;
  /** Stored session high, low, and change. Display fallbacks when the live tape is withheld. */
  book_high?: number | null;
  book_low?: number | null;
  book_change?: number | null;
  atr: number | null;
  suggested_entry: number | null;
  suggested_exit: number | null;
  target_price: number | null;
  stop_loss: number | null;
  change_percent: number | null;
  trade_count: number;
  reasons: string[];
  bid?: number | null;
  ask?: number | null;
  spread?: number | null;
  bid_size?: number | null;
  ask_size?: number | null;
  book_pressure?: number | null;
  quote_mode?: "live" | "last_close" | "waiting";
  session_phase?: string;
  session_label?: string;
  live_quote?: boolean;
  quoted_at?: string | null;
  mfi?: number | null;
  institutional_mfi?: number | null;
  retail_mfi?: number | null;
  volume_ratio?: number | null;
  block_trades?: number;
  bid_wall?: { price: number; quantity: number } | null;
  ask_wall?: { price: number; quantity: number } | null;
  under_watch?: boolean;
  watch_flag?: string | null;
  explosive?: boolean;
  hidden_accumulation?: boolean;
  ichimoku_trend?: "up" | "range" | "down" | null;
  ichimoku_signal?: "entry" | "give" | "exit" | "weaken" | "watch" | null;
  /** Server price and alert verification for this symbol. */
  quote_gate?: QuoteGate | null;
}

export interface LiveRadarResponse {
  symbol: string;
  success: boolean;
  source: string;
  analysis: LiveRadarReport;
}

export async function fetchLiveRadar(symbol: string, _interval = "1d"): Promise<LiveRadarResponse | null> {
  const ticker = symbol.trim();
  if (!ticker) return null;
  const response = await apiFetch(`/api/v1/radar/live/${encodeURIComponent(ticker)}`);
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    if (response.status === 404) return null;
    throw new Error(readApiError(payload, "تعذر جلب رادار السيولة من تكرتشارت"));
  }
  return parseLiveRadarPayload(payload, ticker);
}

export function parseLiveRadarPayload(
  payload: Record<string, unknown> | null,
  fallbackSymbol: string,
): LiveRadarResponse {
  const analysis = parseReport(payload?.analysis);
  if (!analysis) {
    throw new Error("تعذر قراءة تقرير الرادار");
  }
  return {
    symbol: String(payload?.symbol ?? fallbackSymbol),
    success: Boolean(payload?.success ?? true),
    source: String(payload?.source ?? "TickChart"),
    analysis,
  };
}

export function overlayTickOnReport(report: LiveRadarReport, tick: LiquidityTick | null): LiveRadarReport {
  const tickPrice = authoritativeTickPrice(report.symbol, tick);
  const live = tickPrice != null;
  if (!tick || tick.symbol.toUpperCase() !== report.symbol.toUpperCase() || tickPrice == null) {
    return report;
  }
  return {
    ...report,
    last_price: tickPrice,
    quote_mode: live ? "live" : "waiting",
    live_quote: live,
    net_flow: tick.netFlow,
    inflow: tick.inflow,
    outflow: tick.outflow,
    buy_volume: tick.buyVolume,
    sell_volume: tick.sellVolume,
    ...liveVolumeRatios(tick.buyVolume, tick.sellVolume),
    trade_count: tick.tradeCount || report.trade_count,
  };
}

function liveVolumeRatios(buy: number, sell: number): { buy_ratio: number | null; sell_ratio: number | null } {
  if (!Number.isFinite(buy) || !Number.isFinite(sell)) return { buy_ratio: null, sell_ratio: null };
  const total = buy + sell;
  if (!(total > 0)) return { buy_ratio: null, sell_ratio: null };
  return {
    buy_ratio: Math.round((buy / total) * 10_000) / 10_000,
    sell_ratio: Math.round((sell / total) * 10_000) / 10_000,
  };
}

function parseReport(raw: unknown): LiveRadarReport | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const trapRaw = row.trap && typeof row.trap === "object" ? (row.trap as Record<string, unknown>) : null;
  const signal = String(row.signal ?? "neutral");
  const lastPrice = toFiniteNumber(row.last_price);
  const entryPrice = toFiniteNumber(row.suggested_entry) ?? lastPrice;
  const targetPrice = toFiniteNumber(row.target_price);
  const stopLoss = toFiniteNumber(row.stop_loss);
  const longSafe = isValidLongPlan(entryPrice, targetPrice, stopLoss);
  const entry = Boolean(row.entry) && longSafe;
  const resolvedSignal = entry
    ? "entry"
    : signal === "exit" || signal === "trap"
      ? signal
      : "neutral";
  return {
    symbol: String(row.symbol ?? ""),
    signal: resolvedSignal,
    entry,
    exit: Boolean(row.exit),
    trap: trapRaw
      ? { kind: String(trapRaw.kind ?? ""), label: String(trapRaw.label ?? "") }
      : null,
    flow_verified: Boolean(row.flow_verified),
    score: toFiniteNumber(row.score) ?? 0,
    net_flow: toFiniteNumber(row.net_flow) ?? 0,
    inflow: toFiniteNumber(row.inflow) ?? 0,
    outflow: toFiniteNumber(row.outflow) ?? 0,
    buy_volume: toFiniteNumber(row.buy_volume) ?? 0,
    sell_volume: toFiniteNumber(row.sell_volume) ?? 0,
    buy_ratio: toFiniteNumber(row.buy_ratio),
    sell_ratio: toFiniteNumber(row.sell_ratio),
    last_price: toFiniteNumber(row.last_price),
    vwap: toFiniteNumber(row.vwap),
    session_vwap: toFiniteNumber(row.session_vwap) ?? toFiniteNumber(row.vwap),
    session_open: toFiniteNumber(row.session_open),
    book_open: toFiniteNumber(row.book_open) ?? toFiniteNumber(row.open),
    session_high: toFiniteNumber(row.session_high),
    session_low: toFiniteNumber(row.session_low),
    book_high: toFiniteNumber(row.book_high) ?? toFiniteNumber(row.high),
    book_low: toFiniteNumber(row.book_low) ?? toFiniteNumber(row.low),
    book_change: toFiniteNumber(row.book_change) ?? toFiniteNumber(row.change),
    atr: toFiniteNumber(row.atr),
    suggested_entry: toFiniteNumber(row.suggested_entry),
    suggested_exit: toFiniteNumber(row.suggested_exit),
    target_price: targetPrice,
    stop_loss: stopLoss,
    change_percent: toFiniteNumber(row.change_percent),
    trade_count: toFiniteNumber(row.trade_count) ?? 0,
    reasons: Array.isArray(row.reasons) ? row.reasons.map(String) : [],
    bid: toFiniteNumber(row.bid),
    ask: toFiniteNumber(row.ask),
    spread: toFiniteNumber(row.spread),
    bid_size: toFiniteNumber(row.bid_size),
    ask_size: toFiniteNumber(row.ask_size),
    book_pressure: toFiniteNumber(row.book_pressure),
    live_quote: Boolean(row.live_quote),
    quoted_at: row.quoted_at == null || row.quoted_at === "" ? null : String(row.quoted_at),
    quote_mode:
      row.quote_mode === "live" || row.quote_mode === "last_close" || row.quote_mode === "waiting"
        ? row.quote_mode
        : row.live_quote
          ? "live"
          : row.last_price
            ? "last_close"
            : "waiting",
    session_phase: row.session_phase ? String(row.session_phase) : undefined,
    session_label: row.session_label ? String(row.session_label) : undefined,
    mfi: toFiniteNumber(row.mfi),
    institutional_mfi: toFiniteNumber(row.institutional_mfi),
    retail_mfi: toFiniteNumber(row.retail_mfi),
    volume_ratio: toFiniteNumber(row.volume_ratio),
    block_trades: toFiniteNumber(row.block_trades) ?? 0,
    bid_wall: parseWall(row.bid_wall),
    ask_wall: parseWall(row.ask_wall),
    under_watch: Boolean(row.under_watch),
    watch_flag: row.watch_flag == null ? null : String(row.watch_flag),
    explosive: Boolean(row.explosive),
    hidden_accumulation: Boolean(row.hidden_accumulation) || String(row.watch_flag || "") === HIDDEN_ACCUM_FLAG,
    quote_gate: parseQuoteGate(row.quote_gate),
    ichimoku_trend:
      row.ichimoku_trend === "up" || row.ichimoku_trend === "range" || row.ichimoku_trend === "down"
        ? row.ichimoku_trend
        : null,
    ichimoku_signal:
      row.ichimoku_signal === "entry" ||
      row.ichimoku_signal === "give" ||
      row.ichimoku_signal === "exit" ||
      row.ichimoku_signal === "weaken" ||
      row.ichimoku_signal === "watch"
        ? row.ichimoku_signal
        : null,
  };
}

function parseWall(raw: unknown): { price: number; quantity: number } | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const price = toFiniteNumber(row.price);
  const quantity = toFiniteNumber(row.quantity);
  if (price == null || quantity == null) return null;
  return { price, quantity };
}

function readApiError(payload: Record<string, unknown> | null, fallback: string): string {
  if (!payload) return fallback;
  const message = payload.message;
  if (typeof message === "string" && message.trim()) return message;
  const detail = payload.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  return fallback;
}
