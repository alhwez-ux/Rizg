"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { apiFetch } from "@/lib/api";
import {
  admitDiscover,
  DISCOVER_STORAGE_KEY,
  discoverCapturePhase,
  discoverScanMatchesDay,
  discoverSessionLive,
  discoverStorageKey,
  emptyDiscoverBook,
  pinDiscover,
  pinsFromPreopen,
  pinsFromScreener,
  readDiscoverBook,
  riyadhDay,
  type DiscoverBook,
} from "@/lib/marketDiscover";
import type { PreOpenRow } from "@/lib/preopen";
import { parseRow, type ScreenerRow } from "@/lib/screener";
import type { ShariahFilter } from "@/lib/shariah";

const OPEN_POLL_MS = 12_000;

function clearStaleDiscoverKeys(day: string) {
  const keep = discoverStorageKey(day);
  const dropFrom = (storage: Storage) => {
    const drop: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && (key === DISCOVER_STORAGE_KEY || (key.startsWith(`${DISCOVER_STORAGE_KEY}:`) && key !== keep))) {
        drop.push(key);
      }
    }
    drop.forEach((key) => storage.removeItem(key));
  };
  dropFrom(window.sessionStorage);
  dropFrom(window.localStorage);
}

function storedRaw(day: string): string | null {
  const key = discoverStorageKey(day);
  return window.localStorage.getItem(key) ?? window.sessionStorage.getItem(key);
}

function readStored(day: string, live: boolean): DiscoverBook {
  if (typeof window === "undefined") return emptyDiscoverBook(day);
  try {
    clearStaleDiscoverKeys(day);
    return readDiscoverBook(storedRaw(day), day, live);
  } catch {
    return emptyDiscoverBook(day);
  }
}

function writeStored(book: DiscoverBook, live: boolean) {
  if (typeof window === "undefined") return;
  try {
    clearStaleDiscoverKeys(book.day);
    const key = discoverStorageKey(book.day);
    if (!live) {
      window.localStorage.removeItem(key);
      window.sessionStorage.removeItem(key);
      return;
    }
    const raw = JSON.stringify(book);
    window.localStorage.setItem(key, raw);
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
): DiscoverBook {
  const { isConnected } = useConnectionGuard();
  const [clock, setClock] = useState(() => Date.now());
  const [screener, setScreener] = useState<ScreenerRow[]>([]);
  const [book, setBook] = useState<DiscoverBook>(() => readStored(riyadhDay(), discoverSessionLive()));

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const moment = new Date(clock);
  const day = riyadhDay(moment);
  const live = discoverSessionLive(moment);
  const phase = discoverCapturePhase(moment);

  useEffect(() => {
    if (!isConnected || phase !== "open30") return;
    let alive = true;
    const load = async () => {
      try {
        const response = await apiFetch("/api/v1/screener", { timeoutMs: 20_000 });
        if (!response.ok) return;
        const payload = (await response.json().catch(() => null)) as { watchlist?: unknown; radar?: unknown } | null;
        if (!alive || !payload) return;
        const lists = [payload.radar, payload.watchlist].flatMap((list) => (Array.isArray(list) ? list : []));
        setScreener(lists.map((row) => parseRow(row as Record<string, unknown>)));
      } catch {
        /* the next pass inside the half-hour retries */
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), OPEN_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [isConnected, phase]);

  useEffect(() => {
    const stored = readStored(day, live);
    if (!live) {
      writeStored(emptyDiscoverBook(day), false);
      setBook(emptyDiscoverBook(day));
      return;
    }
    if (!isConnected) {
      setBook(stored);
      return;
    }
    let next = stored;
    const list = rows ?? [];
    if (reading === "preopen" && discoverScanMatchesDay(scannedAt, day) && list.length > 0) {
      const incoming = pinsFromPreopen(list, filter);
      next = phase === "preopen" ? pinDiscover(next, day, incoming, true, true) : admitDiscover(next, day, incoming, true);
    }
    if (phase === "open30" && screener.length > 0) {
      next = pinDiscover(next, day, pinsFromScreener(screener, filter), true, true);
    }
    writeStored(next, true);
    setBook(next);
  }, [day, filter, isConnected, live, phase, reading, rows, scannedAt, screener]);

  return book;
}
