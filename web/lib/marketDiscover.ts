import { followedGuidance, type FollowedGuidance } from "@/lib/followedGuidance";
import { isFundName } from "@/lib/purification";
import { type PreOpenRow } from "@/lib/preopen";
import { type ScreenerRow } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { nowRiyadh, tasiSessionPhase } from "@/lib/tasiClock";

export const DISCOVER_STORAGE_KEY = "rizg-market-discover";

const GUIDANCE_LABELS = new Set<FollowedGuidance>(["دخول آمن", "دخول حذر", "مراقبة", "خروج حذر", "خروج كلي"]);

export interface DiscoverPin {
  symbol: string;
  name: string;
  guidance: FollowedGuidance;
  strength: number;
}

export interface DiscoverBook {
  day: string;
  buys: DiscoverPin[];
  sells: DiscoverPin[];
}

export function discoverStorageKey(day: string): string {
  return `${DISCOVER_STORAGE_KEY}:${day}`;
}

/** True only when the scan stamp falls on this trading session's Riyadh date. */
export function discoverScanMatchesDay(scannedAt: string, day: string): boolean {
  const stamp = scannedAt.trim();
  if (!stamp) return false;
  const parsed = new Date(stamp);
  if (Number.isNaN(parsed.getTime())) return false;
  return riyadhDay(parsed) === day;
}

export function riyadhDay(moment: Date = new Date()): string {
  const riyadh = nowRiyadh(moment);
  const month = String(riyadh.getUTCMonth() + 1).padStart(2, "0");
  const day = String(riyadh.getUTCDate()).padStart(2, "0");
  return `${riyadh.getUTCFullYear()}-${month}-${day}`;
}

/** 09:30–10:00 pre-open, then the first 30 minutes of continuous trading. */
export function discoverCapturePhase(moment: Date = new Date()): "preopen" | "open30" | null {
  const phase = tasiSessionPhase(moment);
  if (phase === "preopen") return "preopen";
  if (phase !== "open") return null;
  const riyadh = nowRiyadh(moment);
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  return minutes < 10 * 60 + 30 ? "open30" : null;
}

/** The day's pins stay up after the close until the trading date changes. */
export function discoverSessionLive(moment: Date = new Date()): boolean {
  void moment;
  return true;
}

function allowed(symbol: string, name: string, filter: ShariahFilter): boolean {
  if (isBlockedSymbol(symbol, undefined, name) || isDebtInstrument(symbol, name) || isFundName(name)) return false;
  return passesShariahFilter(symbol, filter);
}

function byStrength(rows: DiscoverPin[]): DiscoverPin[] {
  return [...rows].sort((a, b) => b.strength - a.strength || a.symbol.localeCompare(b.symbol));
}

export function pinsFromPreopen(rows: PreOpenRow[], filter: ShariahFilter): { buys: DiscoverPin[]; sells: DiscoverPin[] } {
  const buys: DiscoverPin[] = [];
  const sells: DiscoverPin[] = [];
  for (const row of rows) {
    if (row.signal_kind === "balanced" || !allowed(row.symbol, row.name, filter)) continue;
    const buySide = row.signal_kind === "accumulation" && row.score > 0;
    const sellSide = row.signal_kind === "distribution" && row.score < 0;
    if (!buySide && !sellSide) continue;
    const flow = buySide ? row.buy_volume : row.sell_volume;
    const strength = flow > 0 ? flow : Math.abs(row.score);
    if (!(strength > 0)) continue;
    const pin: DiscoverPin = {
      symbol: row.symbol,
      name: row.name,
      guidance: followedGuidance({
        entry: buySide,
        exit: sellSide,
        net_flow: row.buy_volume - row.sell_volume,
        change_percent: row.open_variation_pct,
        last_price: row.expected_open,
      }),
      strength,
    };
    if (buySide) buys.push(pin);
    else sells.push(pin);
  }
  return { buys: byStrength(buys), sells: byStrength(sells) };
}

export function pinsFromScreener(rows: ScreenerRow[], filter: ShariahFilter): { buys: DiscoverPin[]; sells: DiscoverPin[] } {
  const seen = new Set<string>();
  const buys: DiscoverPin[] = [];
  const sells: DiscoverPin[] = [];
  const ordered = [...rows].sort((a, b) => Math.abs(b.net_flow) - Math.abs(a.net_flow));
  for (const row of ordered) {
    if (seen.has(row.symbol) || !allowed(row.symbol, row.name, filter)) continue;
    const buySide = row.entry_signal && !row.exit_signal && row.net_flow > 0;
    const sellSide = row.exit_signal && !row.entry_signal && row.net_flow < 0;
    if (!buySide && !sellSide) continue;
    const inflow = row.inflow > 0 ? row.inflow : Math.max(row.buy_volume, row.net_flow);
    const outflow = row.outflow > 0 ? row.outflow : Math.max(row.sell_volume, Math.abs(row.net_flow));
    const strength = buySide ? inflow : outflow;
    if (!(strength > 0)) continue;
    seen.add(row.symbol);
    const pin: DiscoverPin = {
      symbol: row.symbol,
      name: row.name,
      guidance: followedGuidance({
        entry: row.entry_signal,
        exit: row.exit_signal,
        flow_verified: row.flow_verified,
        net_flow: row.net_flow,
        change_percent: row.change_percent,
        last_price: row.price,
        vwap: row.vwap,
      }),
      strength,
    };
    if (buySide) buys.push(pin);
    else sells.push(pin);
  }
  return { buys: byStrength(buys), sells: byStrength(sells) };
}

function pinFromRaw(value: unknown): DiscoverPin | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const guidance = String(row.guidance ?? "") as FollowedGuidance;
  const strength = typeof row.strength === "number" ? row.strength : Number(row.strength);
  if (!/^\d{4}$/.test(symbol) || !GUIDANCE_LABELS.has(guidance) || !(strength > 0)) return null;
  return { symbol, name: String(row.name ?? symbol), guidance, strength };
}

export function emptyDiscoverBook(day: string): DiscoverBook {
  return { day, buys: [], sells: [] };
}

export function readDiscoverBook(raw: string | null, day: string, live: boolean): DiscoverBook {
  if (!live) return emptyDiscoverBook(day);
  if (!raw) return emptyDiscoverBook(day);
  try {
    const parsed = JSON.parse(raw) as { day?: unknown; buys?: unknown; sells?: unknown };
    if (parsed.day !== day) return emptyDiscoverBook(day);
    const buys = Array.isArray(parsed.buys) ? parsed.buys.map(pinFromRaw).filter((row): row is DiscoverPin => row != null) : [];
    const sells = Array.isArray(parsed.sells) ? parsed.sells.map(pinFromRaw).filter((row): row is DiscoverPin => row != null) : [];
    return { day, buys: byStrength(buys), sells: byStrength(sells) };
  } catch {
    return emptyDiscoverBook(day);
  }
}

function mergeSide(kept: DiscoverPin[], incoming: DiscoverPin[], dropped: Set<string>): DiscoverPin[] {
  const map = new Map(kept.filter((row) => !dropped.has(row.symbol)).map((row) => [row.symbol, row]));
  for (const pin of incoming) {
    const prev = map.get(pin.symbol);
    if (!prev || pin.strength >= prev.strength) map.set(pin.symbol, pin);
    else map.set(pin.symbol, { ...prev, name: pin.name, guidance: pin.guidance });
  }
  return byStrength([...map.values()]);
}

/** Insert a frozen window's names that were never pinned, without moving a name already captured. */
export function admitDiscover(
  stored: DiscoverBook | null,
  day: string,
  incoming: { buys: DiscoverPin[]; sells: DiscoverPin[] },
  live: boolean,
): DiscoverBook {
  if (!live) return emptyDiscoverBook(day);
  const base = stored && stored.day === day ? stored : emptyDiscoverBook(day);
  const placed = new Set([...base.buys, ...base.sells].map((row) => row.symbol));
  const buys = [...base.buys];
  const sells = [...base.sells];
  for (const pin of incoming.buys) {
    if (placed.has(pin.symbol)) continue;
    placed.add(pin.symbol);
    buys.push(pin);
  }
  for (const pin of incoming.sells) {
    if (placed.has(pin.symbol)) continue;
    placed.add(pin.symbol);
    sells.push(pin);
  }
  return { day, buys: byStrength(buys), sells: byStrength(sells) };
}

/** Add names seen inside a capture window. Existing pins stay until the session ends. */
export function pinDiscover(
  stored: DiscoverBook | null,
  day: string,
  incoming: { buys: DiscoverPin[]; sells: DiscoverPin[] },
  capturing: boolean,
  live: boolean,
): DiscoverBook {
  if (!live) return emptyDiscoverBook(day);
  const base = stored && stored.day === day ? stored : emptyDiscoverBook(day);
  if (!capturing) return { day, buys: byStrength(base.buys), sells: byStrength(base.sells) };
  const buySymbols = new Set(incoming.buys.map((row) => row.symbol));
  const sellSymbols = new Set(incoming.sells.map((row) => row.symbol));
  return {
    day,
    buys: mergeSide(base.buys, incoming.buys, sellSymbols),
    sells: mergeSide(base.sells, incoming.sells, buySymbols),
  };
}
