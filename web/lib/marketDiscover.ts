import { followedGuidance, type FollowedGuidance } from "@/lib/followedGuidance";
import { listedNameFor } from "@/lib/listedCompanies";
import { isFundName } from "@/lib/purification";
import { type PreOpenRow } from "@/lib/preopen";
import { type ScreenerRow } from "@/lib/screener";
import { isBlockedSymbol, isDebtInstrument, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";
import { nowRiyadh } from "@/lib/tasiClock";

export const DISCOVER_STORAGE_KEY = "rizg-market-discover";

const GUIDANCE_LABELS = new Set<FollowedGuidance>(["دخول آمن", "دخول حذر", "مراقبة", "خروج حذر", "خروج كلي"]);

export interface DiscoverPin {
  symbol: string;
  name: string;
  guidance: FollowedGuidance;
  strength: number;
}

export type DiscoverFlowSize = "سيولة كبيرة" | "سيولة متوسطة" | "سيولة قليلة";

const FLOW_SIZE_LARGE = 10_000_000;
const FLOW_SIZE_MID = 1_000_000;

/** Display band for the saved inflow or outflow. Ranking still uses the amount itself. */
export function discoverFlowSize(strength: number): DiscoverFlowSize {
  if (strength >= FLOW_SIZE_LARGE) return "سيولة كبيرة";
  if (strength >= FLOW_SIZE_MID) return "سيولة متوسطة";
  return "سيولة قليلة";
}

const FLOW_SIZE_RANK: Record<DiscoverFlowSize, number> = {
  "سيولة قليلة": 1,
  "سيولة متوسطة": 2,
  "سيولة كبيرة": 3,
};

/** Display order for the size title. Null keeps the captured high-to-low flow ranking. */
export function orderDiscoverPinsByFlowSize(rows: DiscoverPin[], direction: "asc" | "desc" | null): DiscoverPin[] {
  if (!direction) return rows;
  const sign = direction === "desc" ? -1 : 1;
  return [...rows].sort((left, right) => {
    const band = FLOW_SIZE_RANK[discoverFlowSize(left.strength)] - FLOW_SIZE_RANK[discoverFlowSize(right.strength)];
    if (band !== 0) return band * sign;
    return right.strength - left.strength || left.symbol.localeCompare(right.symbol);
  });
}

export interface DiscoverBook {
  day: string;
  buys: DiscoverPin[];
  sells: DiscoverPin[];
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

const DISCOVER_FIRST_MINUTES = 9 * 60 + 30;
const DISCOVER_LAST_MINUTES = 15 * 60 + 30;

/** 09:30, 10:00, 10:30, …, 15:30 Asia/Riyadh. */
export const DISCOVER_SLOT_MARKS: readonly string[] = Array.from({ length: 13 }, (_, index) => {
  const minutes = DISCOVER_FIRST_MINUTES + index * 30;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
});

const DISCOVER_SLOTS = new Set(DISCOVER_SLOT_MARKS);

/** Names missing from the listed catalogue still need a company label, never a bare ticker. */
const DISCOVER_NAME_FALLBACK: Record<string, string> = {
  "1325": "حديد وطني",
};

/** One post-close capture after the 15:30 mark, kept beside the half-hour slots. */
export const DISCOVER_CLOSE_SLOT = "close";
const DISCOVER_CLOSE_MINUTES = DISCOVER_LAST_MINUTES + 1;

export function isDiscoverSlot(slot: string): boolean {
  return DISCOVER_SLOTS.has(slot) || slot === DISCOVER_CLOSE_SLOT;
}

/** Slot to capture now: each half-hour mark 09:30–15:30, then the post-close slot. Null otherwise. */
export function discoverCaptureSlot(moment: Date = new Date()): string | null {
  const active = discoverActiveSlot(moment);
  if (active) return active;
  if (!tradingWeekday(moment)) return null;
  return riyadhMinutes(moment) > DISCOVER_LAST_MINUTES ? DISCOVER_CLOSE_SLOT : null;
}

/** Epoch ms when a slot opened on the moment's Riyadh day. */
export function discoverSlotStartMs(moment: Date, slot: string): number {
  const riyadh = nowRiyadh(moment);
  const minutes = slot === DISCOVER_CLOSE_SLOT ? DISCOVER_CLOSE_MINUTES : Number(slot.slice(0, 2)) * 60 + Number(slot.slice(3, 5));
  const midnight = Date.UTC(riyadh.getUTCFullYear(), riyadh.getUTCMonth(), riyadh.getUTCDate());
  return midnight + minutes * 60_000 - (riyadh.getTime() - moment.getTime());
}

function riyadhMinutes(moment: Date): number {
  const riyadh = nowRiyadh(moment);
  return riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
}

function tradingWeekday(moment: Date): boolean {
  const weekday = nowRiyadh(moment).getUTCDay();
  return weekday !== 5 && weekday !== 6;
}

/** Trading date that owns the pins. Friday and Saturday stay on Thursday so the close book holds. */
export function discoverSessionDay(moment: Date = new Date()): string {
  const riyadh = nowRiyadh(moment);
  const weekday = riyadh.getUTCDay();
  const back = weekday === 5 ? 1 : weekday === 6 ? 2 : 0;
  const session = back ? new Date(riyadh.getTime() - back * 24 * 60 * 60 * 1000) : riyadh;
  const month = String(session.getUTCMonth() + 1).padStart(2, "0");
  const day = String(session.getUTCDate()).padStart(2, "0");
  return `${session.getUTCFullYear()}-${month}-${day}`;
}

function slotLabel(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Half-hour slot being captured. Null before 09:30, after the 15:30 minute, and on the weekend. */
export function discoverActiveSlot(moment: Date = new Date()): string | null {
  if (!tradingWeekday(moment)) return null;
  const minutes = riyadhMinutes(moment);
  if (minutes < DISCOVER_FIRST_MINUTES || minutes > DISCOVER_LAST_MINUTES) return null;
  if (minutes === DISCOVER_LAST_MINUTES) return slotLabel(DISCOVER_LAST_MINUTES);
  const slot = DISCOVER_FIRST_MINUTES + Math.floor((minutes - DISCOVER_FIRST_MINUTES) / 30) * 30;
  return slotLabel(slot);
}

export interface DiscoverSlotIndicator {
  lastSlot: string | null;
  nextSlot: string | null;
  pinned: boolean;
}

/** Last completed mark, and the next one until 15:30. After that the book stays pinned. */
export function discoverSlotIndicator(moment: Date = new Date()): DiscoverSlotIndicator {
  const riyadh = nowRiyadh(moment);
  const weekday = riyadh.getUTCDay();
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  if (weekday === 5 || weekday === 6 || minutes >= DISCOVER_LAST_MINUTES) {
    return { lastSlot: slotLabel(DISCOVER_LAST_MINUTES), nextSlot: null, pinned: true };
  }
  if (minutes < DISCOVER_FIRST_MINUTES) {
    return { lastSlot: null, nextSlot: slotLabel(DISCOVER_FIRST_MINUTES), pinned: false };
  }
  const slot = DISCOVER_FIRST_MINUTES + Math.floor((minutes - DISCOVER_FIRST_MINUTES) / 30) * 30;
  const next = slot + 30;
  return {
    lastSlot: slotLabel(slot),
    nextSlot: next <= DISCOVER_LAST_MINUTES ? slotLabel(next) : null,
    pinned: false,
  };
}

export function discoverStorageKey(day: string, slot?: string | null): string {
  if (slot && isDiscoverSlot(slot)) return `${DISCOVER_STORAGE_KEY}:${day}:${slot}`;
  return `${DISCOVER_STORAGE_KEY}:${day}`;
}

function pinName(symbol: string, name: string | null | undefined): string {
  const ticker = symbol.trim().toUpperCase();
  const raw = String(name ?? "").trim();
  if (raw && raw.toUpperCase() !== ticker && !/^\d{4}$/.test(raw)) return raw;
  return listedNameFor(ticker) || DISCOVER_NAME_FALLBACK[ticker] || "";
}

/** Company label for a discover row. A bare ticker is never used as the name. */
export function discoverCompanyLabel(symbol: string, name: string): string {
  const short = shortCompanyName(pinName(symbol, name));
  return short && !/^\d{4}$/.test(short) ? short : "";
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
      name: pinName(row.symbol, row.name),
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

/** A tape measured in shares, or a partial print, sits far below the session turnover. Keep the side and lift it onto that turnover. */
function reconcileSessionFlow(inflow: number, outflow: number, sessionValue: number): { inflow: number; outflow: number } {
  const legs = inflow + outflow;
  if (!(sessionValue > 0) || !(legs > 0) || sessionValue / legs < 20) return { inflow, outflow };
  const scale = sessionValue / legs;
  return { inflow: inflow * scale, outflow: outflow * scale };
}

/** Inflow and outflow for ranking. A positive net fills only the inflow side, and a negative net only the outflow side. */
function flowAmounts(row: ScreenerRow): { inflow: number; outflow: number } {
  const net = Number.isFinite(row.net_flow) ? row.net_flow : 0;
  const inflow = row.inflow > 0 ? row.inflow : net > 0 ? Math.max(row.buy_volume, net) : Math.max(row.buy_volume, 0);
  const outflow = row.outflow > 0 ? row.outflow : net < 0 ? Math.max(row.sell_volume, Math.abs(net)) : Math.max(row.sell_volume, 0);
  if (inflow > 0 || outflow > 0) return reconcileSessionFlow(inflow, outflow, row.value);
  const traded = row.value > 0 ? row.value : 0;
  if (!(traded > 0) || !Number.isFinite(row.change_percent) || row.change_percent === 0) return { inflow: 0, outflow: 0 };
  if (row.change_percent > 0) return { inflow: traded, outflow: 0 };
  return { inflow: 0, outflow: traded };
}

/** A post-close pin is complete only after the full session book has been ranked. */
export function discoverCloseCapture(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { capture?: unknown };
    return parsed.capture === "session";
  } catch {
    return false;
  }
}

export function pinsFromScreener(rows: ScreenerRow[], filter: ShariahFilter): { buys: DiscoverPin[]; sells: DiscoverPin[] } {
  const seen = new Set<string>();
  const buys: DiscoverPin[] = [];
  const sells: DiscoverPin[] = [];
  for (const row of rows) {
    if (seen.has(row.symbol) || !allowed(row.symbol, row.name, filter)) continue;
    const name = pinName(row.symbol, row.name);
    if (!name || /^\d{4}$/.test(name)) continue;
    const { inflow, outflow } = flowAmounts(row);
    const buySide = inflow > outflow && inflow > 0;
    const sellSide = outflow > inflow && outflow > 0;
    if (!buySide && !sellSide) continue;
    const strength = buySide ? inflow : outflow;
    seen.add(row.symbol);
    const pin: DiscoverPin = {
      symbol: row.symbol,
      name,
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
  const name = pinName(symbol, String(row.name ?? ""));
  if (!name || /^\d{4}$/.test(name) || !allowed(symbol, name, "all")) return null;
  return { symbol, name, guidance, strength };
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
