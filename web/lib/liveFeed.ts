import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";

export { DEFAULT_BRIDGE_TOKEN, bridgeToken, bridgeTokenMatches, readBridgeToken } from "@/lib/bridgeToken";

/** Strict window for trade alerts. */
export const LIVE_FEED_MAX_AGE_MS = 30_000;
/** UI live window matches the local bridge heartbeat hold so one missed post does not drop the tape. */
export const LIVE_FEED_UI_MAX_AGE_MS = 150_000;
export const LIVE_FEED_SOURCE = "tickerchart-web";

export interface LiveTasiQuote {
  price: number;
  change: number | null;
  changePct: number | null;
  /** Session turnover in SAR from قيمة التداول. Never the سيولة السوق percent. */
  liquidity: number | null;
  turnover: number | null;
  volume: number | null;
  trades: number | null;
  advances: number | null;
  declines: number | null;
  unchanged: number | null;
  /** سيولة السوق percent, 0–100. */
  marketFlowPct: number | null;
  timestamp: string;
}

export interface LiveStockQuote {
  symbol: string;
  name: string | null;
  price: number;
  change: number | null;
  changePct: number | null;
  volume: number | null;
  turnover: number | null;
  trades: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  /** When this symbol last printed. Leftover merge rows keep their own stamp. */
  asOf?: string | null;
  sessionDate?: string | null;
}

export type LiveFeedFidelity = "watch" | "trades" | "depth";

export interface LiveFeedSnapshot {
  source: typeof LIVE_FEED_SOURCE;
  receivedAt: string;
  tasi: LiveTasiQuote | null;
  stocks: LiveStockQuote[];
  fidelity: LiveFeedFidelity;
  expectedCount: number | null;
}

export function liveFeedAgeMs(receivedAt: string | null | undefined, now: Date = new Date()): number | null {
  if (!receivedAt) return null;
  const at = Date.parse(receivedAt);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, now.getTime() - at);
}

export function liveFeedIsFresh(
  snapshot: LiveFeedSnapshot | null | undefined,
  now: Date = new Date(),
  maxAgeMs: number = LIVE_FEED_UI_MAX_AGE_MS,
): boolean {
  if (!snapshot?.receivedAt) return false;
  const age = liveFeedAgeMs(snapshot.receivedAt, now);
  return age != null && age <= maxAgeMs;
}

export function parseLiveFeedBody(payload: unknown): {
  tasi: LiveTasiQuote | null;
  stocks: LiveStockQuote[];
  token: string;
  fidelity: LiveFeedFidelity;
  expectedCount: number | null;
} {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const tasiRaw = (body.tasi ?? body.index ?? body.TASI) as unknown;
  const tasi = parseTasi(tasiRaw, body);
  return {
    token: String(body.token ?? "").trim(),
    tasi,
    stocks: parseStocks(body.stocks ?? body.quotes ?? body.symbols),
    fidelity: parseFidelity(body.fidelity ?? body.sourceDetail),
    expectedCount: expectedFromBody(body, tasi),
  };
}

export function liveFeedCoverage(snapshot: LiveFeedSnapshot | null | undefined): {
  stockCount: number;
  expectedCount: number | null;
  incomplete: boolean;
} {
  const stockCount = snapshot?.stocks.length ?? 0;
  const expectedCount =
    snapshot?.expectedCount ??
    expectedFromBody({}, snapshot?.tasi ?? null);
  const floor =
    expectedCount != null && expectedCount > 0
      ? Math.min(expectedCount, Math.max(80, Math.round(expectedCount * 0.45)))
      : 80;
  const incomplete = expectedCount != null && expectedCount > 0 ? stockCount < floor : stockCount > 0 && stockCount < 80;
  return { stockCount, expectedCount, incomplete };
}

function parseFidelity(value: unknown): LiveFeedFidelity {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "trades" || raw === "depth") return raw;
  return "watch";
}

function expectedFromBody(body: Record<string, unknown>, tasi: LiveTasiQuote | null): number | null {
  const direct = finite(body.expectedCount ?? body.expected_count ?? body.coverage);
  if (direct != null && direct > 0) return Math.round(direct);
  if (!tasi) return null;
  const parts = [tasi.advances, tasi.declines, tasi.unchanged];
  if (parts.every((value) => value == null)) return null;
  const total = parts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  return total > 0 ? total : null;
}

function parseTasi(raw: unknown, body: Record<string, unknown>): LiveTasiQuote | null {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : body;
  const rawPrice = finite(row.price ?? row.value ?? row.last);
  // A down-day reader can mark the index level negative. The level itself stays positive.
  const price = rawPrice != null && rawPrice < 0 ? Math.abs(rawPrice) : rawPrice;
  if (price == null || !(price > 1000) || !(price < 30_000)) return null;
  const turnover = turnoverSar(row.turnover ?? row.value_traded ?? row.valueTraded ?? row.amount ?? row.liquidity);
  const marketFlowPct = flowPct(row.marketFlowPct ?? row.market_flow_pct ?? row.flowPct ?? row.liquidity);
  return {
    price,
    change: finite(row.change),
    changePct: finite(row.changePct ?? row.change_pct ?? row.changePercent ?? row.change_percent),
    liquidity: turnover,
    turnover,
    volume: positive(row.volume ?? row.traded_volume),
    trades: positive(row.trades ?? row.contracts),
    advances: count(row.advances ?? row.gainers),
    declines: count(row.declines ?? row.losers),
    unchanged: count(row.unchanged),
    marketFlowPct,
    timestamp: stamp(row.timestamp ?? row.marketTime ?? row.market_time) ?? new Date().toISOString(),
  };
}

function parseStocks(raw: unknown): LiveStockQuote[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const rows: LiveStockQuote[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const symbol = String(row.symbol ?? row.ticker ?? "").trim().toUpperCase();
    const name = String(row.name ?? row.company ?? "").trim();
    const price = finite(row.price ?? row.last ?? row.last_price);
    if (!/^\d{4}$/.test(symbol) || price == null || !(price > 0) || seen.has(symbol)) continue;
    if (isUnlistedSymbol(symbol) || isDebtInstrument(symbol, name) || isBlockedSymbol(symbol, null, name)) {
      continue;
    }
    seen.add(symbol);
    rows.push({
      symbol,
      name: name || null,
      price,
      change: finite(row.change ?? row.price_change),
      changePct: finite(row.changePct ?? row.change_pct ?? row.price_change_pct),
      volume: positive(row.volume),
      turnover: turnoverSar(row.turnover ?? row.value ?? row.value_traded ?? row.amount) ?? positive(row.turnover ?? row.value ?? row.value_traded ?? row.amount),
      trades: positive(row.trades ?? row.contracts),
      open: positive(row.open ?? row.open_price),
      high: positive(row.high ?? row.high_price ?? row.session_high),
      low: positive(row.low ?? row.low_price ?? row.session_low),
      asOf: stamp(row.asOf ?? row.quoted_at ?? row.market_time ?? row.at ?? row.timestamp),
      sessionDate: sessionDay(row.session_date ?? row.sessionDate),
    });
    if (rows.length >= 500) break;
  }
  return rows;
}

function turnoverSar(value: unknown): number | null {
  const parsed = finite(value);
  return parsed != null && parsed > 1000 ? parsed : null;
}

function flowPct(value: unknown): number | null {
  const parsed = finite(typeof value === "string" ? value.replace("%", "") : value);
  if (parsed == null || parsed < 0 || parsed > 100) return null;
  return parsed;
}

function finite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(/,/g, "").replace("%", ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function positive(value: unknown): number | null {
  const parsed = finite(value);
  return parsed != null && parsed > 0 ? parsed : null;
}

function count(value: unknown): number | null {
  const parsed = finite(value);
  return parsed != null && parsed >= 0 ? parsed : null;
}

function sessionDay(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

function stamp(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    return new Date(ms).toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    const at = Date.parse(value);
    if (Number.isFinite(at)) return new Date(at).toISOString();
  }
  return null;
}
