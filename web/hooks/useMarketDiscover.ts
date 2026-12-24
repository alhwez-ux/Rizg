"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { apiFetch } from "@/lib/api";
import {
  DISCOVER_STORAGE_KEY,
  discoverCaptureSlot,
  discoverScanMatchesDay,
  discoverSlotStartMs,
  discoverCloseCapture,
  discoverSessionDay,
  discoverSessionLive,
  discoverSlotIndicator,
  discoverStorageKey,
  emptyDiscoverBook,
  isDiscoverSlot,
  pinDiscover,
  pinsFromPreopen,
  pinsFromScreener,
  readDiscoverBook,
  type DiscoverBook,
  type DiscoverSlotIndicator,
} from "@/lib/marketDiscover";
import type { PreOpenRow } from "@/lib/preopen";
import { parseMarketLiquidity } from "@/lib/marketLiquidity";
import { parseRow, type ScreenerRow } from "@/lib/screener";
import type { ShariahFilter } from "@/lib/shariah";
import { tasiSessionPhase } from "@/lib/tasiClock";

const OPEN_POLL_MS = 12_000;
const SLOT_SETTLE_MS = 45_000;

function marketRow(raw: Record<string, unknown>): ScreenerRow {
  const signal = String(raw.signal ?? "");
  return parseRow({
    symbol: raw.symbol,
    name: raw.name,
    price: raw.last_price ?? raw.price,
    change_percent: raw.price_change_pct ?? raw.change_percent,
    value: raw.value_traded ?? raw.value,
    inflow: raw.inflow,
    outflow: raw.outflow,
    net_flow: raw.net_flow,
    buy_volume: raw.buy_volume,
    sell_volume: raw.sell_volume,
    entry_signal: signal === "entry" || Boolean(raw.entry_signal),
    exit_signal: signal === "exit" || signal === "trap" || Boolean(raw.exit_signal),
    flow_verified: raw.flow_verified,
    vwap: raw.session_vwap ?? raw.vwap,
  });
}

function rowsFromPayload(payload: { data?: unknown; radar?: unknown; watchlist?: unknown } | null): ScreenerRow[] {
  if (!payload) return [];
  const tape = Array.isArray(payload.data) ? payload.data : [];
  const listed = [payload.radar, payload.watchlist].flatMap((list) => (Array.isArray(list) ? list : []));
  return [...tape, ...listed].map((row) => marketRow(row as Record<string, unknown>));
}

function withSessionTurnover(rows: ScreenerRow[], payload: unknown): ScreenerRow[] {
  const session = new Map(parseMarketLiquidity(payload).map((row) => [row.symbol, row.value]));
  return rows.map((row) => {
    const fuller = session.get(row.symbol);
    if (fuller == null || !(fuller > (row.value || 0))) return row;
    return { ...row, value: fuller };
  });
}

/** Market tape first, then the lighter quote strip, then the short screener list. Each slot gets its own URL. */
async function loadDiscoverRows(slotTag: string): Promise<ScreenerRow[]> {
  for (const path of ["/api/v1/tickchart/market", "/api/v1/tickchart/tape", "/api/v1/screener"]) {
    const bust = `slot=${encodeURIComponent(slotTag)}&_=${Date.now()}`;
    const response = await apiFetch(`${path}?${bust}`, { timeoutMs: 20_000, cache: "no-store" });
    if (!response.ok) continue;
    const payload = (await response.json().catch(() => null)) as { data?: unknown; radar?: unknown; watchlist?: unknown } | null;
    const rows = withSessionTurnover(rowsFromPayload(payload), payload);
    if (rows.length > 0) return rows;
  }
  return [];
}

function clearStaleDiscoverKeys(day: string) {
  const prefix = `${DISCOVER_STORAGE_KEY}:${day}:`;
  const dropFrom = (storage: Storage) => {
    const drop: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (!key || (key !== DISCOVER_STORAGE_KEY && !key.startsWith(`${DISCOVER_STORAGE_KEY}:`))) continue;
      if (key.startsWith(prefix) && isDiscoverSlot(key.slice(prefix.length))) continue;
      drop.push(key);
    }
    drop.forEach((key) => storage.removeItem(key));
  };
  dropFrom(window.sessionStorage);
  dropFrom(window.localStorage);
}

function slotRaw(day: string, slot: string): string | null {
  const key = discoverStorageKey(day, slot);
  return window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key);
}

function storedFilter(raw: string | null): ShariahFilter | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { filter?: unknown };
    return parsed.filter === "pure" || parsed.filter === "all" ? parsed.filter : null;
  } catch {
    return null;
  }
}

function hasPins(book: DiscoverBook): boolean {
  return book.buys.length + book.sells.length > 0;
}

function readSlot(day: string, slot: string, live: boolean): DiscoverBook {
  return readDiscoverBook(slotRaw(day, slot), day, live);
}

function slotSettled(day: string, slot: string, filter: ShariahFilter, live: boolean, pinned: boolean): boolean {
  const raw = slotRaw(day, slot);
  const book = readDiscoverBook(raw, day, live);
  if (!hasPins(book)) return false;
  if (pinned && !discoverCloseCapture(raw)) return false;
  const saved = storedFilter(raw);
  return saved == null || saved === filter;
}

/** The slot being captured: a half-hour mark 09:30–15:30, then one post-close read on trading days. */
function fillSlot(moment: Date): string | null {
  return discoverCaptureSlot(moment);
}

function slotKeys(day: string): string[] {
  const prefix = `${DISCOVER_STORAGE_KEY}:${day}:`;
  const slots: string[] = [];
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const slot = key.slice(prefix.length);
    if (isDiscoverSlot(slot)) slots.push(slot);
  }
  return slots.sort();
}

function readDisplayed(day: string, slot: string | null, filter: ShariahFilter, live: boolean, pinned: boolean): DiscoverBook {
  if (!live || typeof window === "undefined") return emptyDiscoverBook(day);
  try {
    clearStaleDiscoverKeys(day);
    if (slot && slotSettled(day, slot, filter, live, pinned)) return readSlot(day, slot, live);
    const prior = slotKeys(day).filter((item) => !slot || item < slot);
    const latest = prior[prior.length - 1];
    return latest ? readSlot(day, latest, live) : emptyDiscoverBook(day);
  } catch {
    return emptyDiscoverBook(day);
  }
}

function writeSlot(book: DiscoverBook, slot: string, filter: ShariahFilter, live: boolean, pinned: boolean) {
  if (typeof window === "undefined") return;
  try {
    clearStaleDiscoverKeys(book.day);
    const key = discoverStorageKey(book.day, slot);
    if (!live) {
      window.localStorage.removeItem(key);
      window.sessionStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(
      key,
      JSON.stringify({ ...book, filter, settled: true, ...(pinned ? { capture: "session" } : {}) }),
    );
    window.sessionStorage.removeItem(key);
  } catch {
    /* private mode keeps the in-memory pins for this view */
  }
}

export function useMarketDiscover(
  rows: PreOpenRow[] | undefined,
  reading: "preopen" | "postclose",
  scannedAt: string,
  filter: ShariahFilter,
): DiscoverBook & DiscoverSlotIndicator {
  const { isConnected } = useConnectionGuard();
  const [clock, setClock] = useState(() => Date.now());
  const [screener, setScreener] = useState<ScreenerRow[]>([]);
  const [screenerSlot, setScreenerSlot] = useState<string | null>(null);
  const moment = new Date(clock);
  const day = discoverSessionDay(moment);
  const live = discoverSessionLive(moment);
  const slot = fillSlot(moment);
  const pinned = discoverSlotIndicator(moment).pinned;
  const preopen = tasiSessionPhase(moment) === "preopen";
  const [book, setBook] = useState<DiscoverBook>(() => readDisplayed(day, slot, filter, live, pinned));

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isConnected || !slot) return;
    if (slotSettled(day, slot, filter, live, pinned)) return;
    let alive = true;
    const load = async () => {
      if (!alive || slotSettled(day, slot, filter, live, pinned)) return;
      // Let the backend book roll past the boundary so the slot is not frozen on the previous read.
      if (Date.now() - discoverSlotStartMs(new Date(), slot) < SLOT_SETTLE_MS) return;
      try {
        const rows = await loadDiscoverRows(`${day}T${slot}`);
        if (!alive || !rows.length || slotSettled(day, slot, filter, live, pinned)) return;
        setScreenerSlot(slot);
        setScreener(rows);
      } catch {
        /* the next pass inside this half-hour retries */
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (!alive || slotSettled(day, slot, filter, live, pinned)) {
        window.clearInterval(timer);
        return;
      }
      void load();
    }, OPEN_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [day, filter, isConnected, live, pinned, slot]);

  useEffect(() => {
    const displayed = readDisplayed(day, slot, filter, live, pinned);
    if (!live) {
      setBook(emptyDiscoverBook(day));
      return;
    }
    if (!isConnected || !slot || slotSettled(day, slot, filter, live, pinned)) {
      setBook(displayed);
      return;
    }
    const list = rows ?? [];
    const preopenReady = preopen && reading === "preopen" && discoverScanMatchesDay(scannedAt, day) && list.length > 0;
    const fromBook = preopenReady ? pinsFromPreopen(list, filter) : { buys: [], sells: [] };
    const fromMarket = screenerSlot === slot && screener.length > 0 ? pinsFromScreener(screener, filter) : { buys: [], sells: [] };
    const incoming = fromBook.buys.length + fromBook.sells.length > 0 ? fromBook : fromMarket;
    if (incoming.buys.length + incoming.sells.length === 0) {
      setBook(displayed);
      return;
    }
    const next = pinDiscover(emptyDiscoverBook(day), day, incoming, true, true);
    writeSlot(next, slot, filter, true, pinned);
    setBook(next);
  }, [day, filter, isConnected, live, pinned, preopen, reading, rows, scannedAt, screener, screenerSlot, slot]);

  return { ...book, ...discoverSlotIndicator(moment) };
}
