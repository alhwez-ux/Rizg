"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { apiFetch } from "@/lib/api";
import {
  DISCOVER_STORAGE_KEY,
  discoverActiveSlot,
  discoverScanMatchesDay,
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
import { parseRow, type ScreenerRow } from "@/lib/screener";
import type { ShariahFilter } from "@/lib/shariah";
import { tasiSessionPhase } from "@/lib/tasiClock";

const OPEN_POLL_MS = 12_000;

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

function slotSettled(day: string, slot: string, filter: ShariahFilter, live: boolean): boolean {
  const raw = slotRaw(day, slot);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as { day?: unknown; filter?: unknown; settled?: unknown };
    if (parsed.day !== day) return false;
    const saved = parsed.filter === "pure" || parsed.filter === "all" ? parsed.filter : null;
    if (saved != null && saved !== filter) return false;
    if (parsed.settled === true) return true;
  } catch {
    return false;
  }
  return hasPins(readSlot(day, slot, live)) && (storedFilter(raw) == null || storedFilter(raw) === filter);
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

function readDisplayed(day: string, slot: string | null, filter: ShariahFilter, live: boolean): DiscoverBook {
  if (!live || typeof window === "undefined") return emptyDiscoverBook(day);
  try {
    clearStaleDiscoverKeys(day);
    if (slot && slotSettled(day, slot, filter, live)) return readSlot(day, slot, live);
    const prior = slotKeys(day).filter((item) => !slot || item < slot);
    const latest = prior[prior.length - 1];
    return latest ? readSlot(day, latest, live) : emptyDiscoverBook(day);
  } catch {
    return emptyDiscoverBook(day);
  }
}

function writeSlot(book: DiscoverBook, slot: string, filter: ShariahFilter, live: boolean) {
  if (typeof window === "undefined") return;
  try {
    clearStaleDiscoverKeys(book.day);
    const key = discoverStorageKey(book.day, slot);
    if (!live) {
      window.localStorage.removeItem(key);
      window.sessionStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, JSON.stringify({ ...book, filter, settled: true }));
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
  const slot = discoverActiveSlot(moment);
  const preopen = tasiSessionPhase(moment) === "preopen";
  const [book, setBook] = useState<DiscoverBook>(() => readDisplayed(day, slot, filter, live));

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isConnected || !slot || preopen) return;
    if (slotSettled(day, slot, filter, live)) return;
    let alive = true;
    const load = async () => {
      if (!alive || slotSettled(day, slot, filter, live)) return;
      try {
        const response = await apiFetch("/api/v1/screener", { timeoutMs: 20_000 });
        if (!response.ok) return;
        const payload = (await response.json().catch(() => null)) as { watchlist?: unknown; radar?: unknown } | null;
        if (!alive || !payload || slotSettled(day, slot, filter, live)) return;
        const lists = [payload.radar, payload.watchlist].flatMap((list) => (Array.isArray(list) ? list : []));
        if (lists.length === 0) return;
        setScreenerSlot(slot);
        setScreener(lists.map((row) => parseRow(row as Record<string, unknown>)));
      } catch {
        /* the next pass inside this half-hour retries */
      }
    };
    void load();
    const timer = window.setInterval(() => {
      if (!alive || slotSettled(day, slot, filter, live)) {
        window.clearInterval(timer);
        return;
      }
      void load();
    }, OPEN_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [day, filter, isConnected, live, preopen, slot]);

  useEffect(() => {
    const displayed = readDisplayed(day, slot, filter, live);
    if (!live) {
      setBook(emptyDiscoverBook(day));
      return;
    }
    if (!isConnected || !slot || slotSettled(day, slot, filter, live)) {
      setBook(displayed);
      return;
    }
    const list = rows ?? [];
    const preopenReady = preopen && reading === "preopen" && discoverScanMatchesDay(scannedAt, day) && list.length > 0;
    const screenerReady = !preopen && screenerSlot === slot && screener.length > 0;
    if (!preopenReady && !screenerReady) {
      setBook(displayed);
      return;
    }
    const incoming = preopenReady ? pinsFromPreopen(list, filter) : pinsFromScreener(screener, filter);
    const next =
      incoming.buys.length + incoming.sells.length > 0
        ? pinDiscover(emptyDiscoverBook(day), day, incoming, true, true)
        : emptyDiscoverBook(day);
    writeSlot(next, slot, filter, true);
    setBook(next);
  }, [day, filter, isConnected, live, preopen, reading, rows, scannedAt, screener, screenerSlot, slot]);

  return { ...book, ...discoverSlotIndicator(moment) };
}
