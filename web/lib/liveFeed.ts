import { isBlockedSymbol, isDebtInstrument, isUnlistedSymbol } from "@/lib/shariah";

export { DEFAULT_BRIDGE_TOKEN, bridgeToken, bridgeTokenMatches, readBridgeToken } from "@/lib/bridgeToken";

export const LIVE_FEED_MAX_AGE_MS = 30_000;
export const LIVE_FEED_SOURCE = "tickerchart-web";

export interface LiveTasiQuote {
  price: number;
  change: number | null;
  changePct: number | null;
  liquidity: number | null;
  timestamp: string;
}

export interface LiveStockQuote {
  symbol: string;
  price: number;
  changePct: number | null;
  volume: number | null;
  turnover: number | null;
}

export interface LiveFeedSnapshot {
  source: typeof LIVE_FEED_SOURCE;
  receivedAt: string;
  tasi: LiveTasiQuote | null;
  stocks: LiveStockQuote[];
}

export function liveFeedAgeMs(receivedAt: string | null | undefined, now: Date = new Date()): number | null {
  if (!receivedAt) return null;
  const at = Date.parse(receivedAt);
  if (!Number.isFinite(at)) return null;
  return Math.max(0, now.getTime() - at);
}

export function liveFeedIsFresh(snapshot: LiveFeedSnapshot | null | undefined, now: Date = new Date()): boolean {
  if (!snapshot?.receivedAt) return false;
  const age = liveFeedAgeMs(snapshot.receivedAt, now);
  return age != null && age <= LIVE_FEED_MAX_AGE_MS;
}

export function parseLiveFeedBody(payload: unknown): { tasi: LiveTasiQuote | null; stocks: LiveStockQuote[]; token: string } {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const tasiRaw = (body.tasi ?? body.index ?? body.TASI) as unknown;
  return {
    token: String(body.token ?? "").trim(),
    tasi: parseTasi(tasiRaw, body),
    stocks: parseStocks(body.stocks ?? body.quotes ?? body.symbols),
  };
}

function parseTasi(raw: unknown, body: Record<string, unknown>): LiveTasiQuote | null {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : body;
  const price = finite(row.price ?? row.value ?? row.last);
  if (price == null || !(price > 1000) || !(price < 30_000)) return null;
  return {
    price,
    change: finite(row.change),
    changePct: finite(row.changePct ?? row.change_pct ?? row.changePercent ?? row.change_percent),
    liquidity: positive(row.liquidity ?? row.turnover ?? row.value_traded),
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
    const price = finite(row.price ?? row.last ?? row.last_price);
    if (!/^\d{4}$/.test(symbol) || price == null || !(price > 0) || seen.has(symbol)) continue;
    if (isUnlistedSymbol(symbol) || isDebtInstrument(symbol, String(row.name ?? "")) || isBlockedSymbol(symbol, null, String(row.name ?? ""))) {
      continue;
    }
    seen.add(symbol);
    rows.push({
      symbol,
      price,
      changePct: finite(row.changePct ?? row.change_pct ?? row.price_change_pct),
      volume: positive(row.volume),
      turnover: positive(row.turnover ?? row.value ?? row.value_traded),
    });
    if (rows.length >= 500) break;
  }
  return rows;
}

function finite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

function positive(value: unknown): number | null {
  const parsed = finite(value);
  return parsed != null && parsed > 0 ? parsed : null;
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
