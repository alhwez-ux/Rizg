"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { apiFetch } from "@/lib/api";
import { listedNameFor } from "@/lib/listedCompanies";
import { isDebtInstrument, isProhibitedStock, isUnlistedSymbol } from "@/lib/shariah";
import { SURGE_EVENT } from "@/lib/surgeSession";

export interface RadarCompany {
  symbol: string;
  symbolName: string;
}

export const DEFAULT_MARKET_RADAR: RadarCompany[] = [
  { symbol: "1120", symbolName: "الراجحي" },
  { symbol: "2222", symbolName: "أرامكو السعودية" },
  { symbol: "2010", symbolName: "سابك" },
  { symbol: "7010", symbolName: "اس تي سي" },
  { symbol: "1150", symbolName: "الإنماء" },
];

const STORAGE_KEY = "rizg-market-radar";
const PINS_KEY = "rizg-followed-pins";
const REMOVED_KEY = "rizg-market-radar-removed";
const PENDING_ADD_KEY = "rizg-followed-pending-add";
const PENDING_DELETE_KEY = "rizg-followed-pending-delete";
const FOLLOWED_SYNC_MS = 12_000;

function normalizeCompany(value: unknown): RadarCompany | null {
  if (!value || typeof value !== "object") return null;
  const row = value as { symbol?: unknown; symbolName?: unknown; name?: unknown };
  const symbol = String(row.symbol ?? "")
    .trim()
    .toUpperCase();
  const rawName = String(row.symbolName ?? row.name ?? "").trim();
  if (!/^\d{4}$/.test(symbol) || isUnlistedSymbol(symbol) || isProhibitedStock(symbol) || isDebtInstrument(symbol, rawName)) return null;
  const listed = listedNameFor(symbol);
  const symbolName =
    listed || (rawName && rawName !== symbol && !/^\d{4}$/.test(rawName) ? rawName : symbol);
  return { symbol, symbolName: listed || symbolName };
}

function readRemoved(): Set<string> {
  try {
    const raw = JSON.parse(window.localStorage.getItem(REMOVED_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return new Set();
    return new Set(raw.map((item) => String(item).trim().toUpperCase()).filter((item) => /^\d{4}$/.test(item)));
  } catch {
    return new Set();
  }
}

function writeRemoved(symbols: Set<string>): void {
  try {
    window.localStorage.setItem(REMOVED_KEY, JSON.stringify([...symbols]));
  } catch {
    /* the deletion still applies for this visit */
  }
}

function symbolSet(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set();
  return new Set(value.map((item) => String(item).trim().toUpperCase()).filter((item) => /^\d{4}$/.test(item)));
}

function readSymbolSet(key: string): Set<string> {
  try {
    return symbolSet(JSON.parse(window.localStorage.getItem(key) || "[]") as unknown);
  } catch {
    return new Set();
  }
}

function writeSymbolSet(key: string, symbols: Set<string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify([...symbols]));
  } catch {
    /* the in-memory edit still applies for this visit */
  }
}

function persistFollowed(companies: RadarCompany[]): void {
  try {
    const payload = JSON.stringify(companies);
    window.localStorage.setItem(STORAGE_KEY, payload);
    window.localStorage.setItem(PINS_KEY, payload);
  } catch {
    /* quota or private mode */
  }
}

function storeReconciled(result: ReturnType<typeof reconcileFollowed>): void {
  writeRemoved(result.removed);
  writeSymbolSet(PENDING_ADD_KEY, result.pendingAdd);
  writeSymbolSet(PENDING_DELETE_KEY, result.pendingDelete);
  persistFollowed(result.companies);
}

function notePendingAdd(symbol: string): void {
  const pendingAdd = readSymbolSet(PENDING_ADD_KEY);
  pendingAdd.add(symbol);
  writeSymbolSet(PENDING_ADD_KEY, pendingAdd);
  const pendingDelete = readSymbolSet(PENDING_DELETE_KEY);
  if (pendingDelete.delete(symbol)) writeSymbolSet(PENDING_DELETE_KEY, pendingDelete);
}

function notePendingDelete(symbol: string): void {
  const pendingDelete = readSymbolSet(PENDING_DELETE_KEY);
  pendingDelete.add(symbol);
  writeSymbolSet(PENDING_DELETE_KEY, pendingDelete);
  const pendingAdd = readSymbolSet(PENDING_ADD_KEY);
  if (pendingAdd.delete(symbol)) writeSymbolSet(PENDING_ADD_KEY, pendingAdd);
}

/** Move one followed company to the first row. Unknown symbols stay put. */
export function promoteFollowed(companies: RadarCompany[], symbol: string): RadarCompany[] {
  const ticker = symbol.trim().toUpperCase();
  const index = companies.findIndex((item) => item.symbol === ticker);
  if (index <= 0) return companies;
  return [companies[index], ...companies.slice(0, index), ...companies.slice(index + 1)];
}

/** Drop every followed name, including ones still stored, and remember each deletion. */
export function clearFollowed(
  companies: RadarCompany[],
  stored: RadarCompany[],
  removed: Set<string>,
): { companies: RadarCompany[]; removed: Set<string> } {
  const nextRemoved = new Set(removed);
  for (const item of companies) nextRemoved.add(item.symbol);
  for (const item of stored) nextRemoved.add(item.symbol);
  return { companies: mergeKeptLists([], stored, nextRemoved), removed: nextRemoved };
}

/**
 * Shared watchlist. A name stays until the delete button records it.
 * The server list adds names and applies tombstones. A name the server
 * simply omitted is kept and published again. pendingAdd is a re-add that
 * has not landed. pendingDelete stays out even if the server still lists it.
 */
export function reconcileFollowed(
  local: RadarCompany[],
  remote: RadarCompany[],
  removed: Set<string>,
  pendingAdd: Set<string>,
  pendingDelete: Set<string>,
  remoteRemoved: Set<string> = new Set(),
): { companies: RadarCompany[]; removed: Set<string>; pendingAdd: Set<string>; pendingDelete: Set<string> } {
  const remoteSymbols = new Set(remote.map((item) => item.symbol));
  const localSymbols = new Set(local.map((item) => item.symbol));
  const nextRemoved = new Set(removed);
  const nextAdd = new Set(pendingAdd);
  const nextDelete = new Set(pendingDelete);

  for (const symbol of nextAdd) {
    nextRemoved.delete(symbol);
    nextDelete.delete(symbol);
  }
  for (const symbol of remoteRemoved) {
    if (nextAdd.has(symbol) || nextDelete.has(symbol)) continue;
    // A server tombstone does not drop a name that is still on this screen.
    // Only the delete button records the removal on this device.
    if (localSymbols.has(symbol)) {
      nextRemoved.delete(symbol);
      nextAdd.add(symbol);
      continue;
    }
    nextRemoved.add(symbol);
  }

  for (const symbol of remoteSymbols) {
    if (nextDelete.has(symbol)) {
      nextRemoved.add(symbol);
      continue;
    }
    if (remoteRemoved.has(symbol)) continue;
    nextRemoved.delete(symbol);
    nextAdd.delete(symbol);
  }

  const adds: RadarCompany[] = [];
  for (const item of local) {
    if (nextDelete.has(item.symbol) || nextRemoved.has(item.symbol)) continue;
    if (remoteSymbols.has(item.symbol)) continue;
    adds.push(item);
    nextAdd.add(item.symbol);
  }

  const companies: RadarCompany[] = [];
  const seen = new Set<string>();
  for (const item of [...adds, ...remote]) {
    if (seen.has(item.symbol) || nextRemoved.has(item.symbol) || nextDelete.has(item.symbol)) continue;
    seen.add(item.symbol);
    companies.push(item);
  }
  return { companies, removed: nextRemoved, pendingAdd: nextAdd, pendingDelete: nextDelete };
}

/** Keep every stored symbol the next list omitted, unless the user deleted it. */
export function mergeKeptLists(
  next: RadarCompany[],
  stored: RadarCompany[],
  removed: Set<string>,
): RadarCompany[] {
  const seen = new Set<string>();
  const merged: RadarCompany[] = [];
  for (const item of [...next, ...stored]) {
    if (removed.has(item.symbol) || seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    merged.push(item);
  }
  return merged;
}

function sameCompanies(left: RadarCompany[], right: RadarCompany[]): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => item.symbol === right[index]?.symbol && item.symbolName === right[index]?.symbolName)
  );
}

function writePins(companies: RadarCompany[]): void {
  try {
    window.localStorage.setItem(PINS_KEY, JSON.stringify(companies));
  } catch {
    /* the in-memory list still holds the stocks for this visit */
  }
}

export function readFollowedCompanies(): RadarCompany[] {
  if (typeof window === "undefined") return [];
  return readDurable().companies;
}

function readDurable(): { present: boolean; companies: RadarCompany[] } {
  const rawList = window.localStorage.getItem(STORAGE_KEY);
  const rawPins = window.localStorage.getItem(PINS_KEY);
  return {
    present: rawList != null || rawPins != null,
    companies: mergeKeptLists(parseList(rawList) ?? [], parseList(rawPins) ?? [], readRemoved()),
  };
}

function parseList(raw: string | null): RadarCompany[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const companies: RadarCompany[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const company = normalizeCompany(item);
      if (!company || seen.has(company.symbol)) continue;
      seen.add(company.symbol);
      companies.push(company);
    }
    return companies;
  } catch {
    return null;
  }
}

function parseCompanies(value: unknown): RadarCompany[] {
  if (!Array.isArray(value)) return [];
  const companies: RadarCompany[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const company = normalizeCompany(item);
    if (!company || seen.has(company.symbol)) continue;
    seen.add(company.symbol);
    companies.push(company);
  }
  return companies;
}

async function saveFollowed(
  companies: RadarCompany[],
  removed: string[],
  added: string[],
  cleared = false,
): Promise<void> {
  await apiFetch("/api/v1/watchlist/followed", {
    method: "PUT",
    body: JSON.stringify({
      companies: companies.map((company) => ({ symbol: company.symbol, name: company.symbolName })),
      removed,
      added,
      cleared,
    }),
  });
}

export function useMarketRadarList() {
  const { isConnected } = useConnectionGuard();
  const [companies, setCompanies] = useState<RadarCompany[]>(DEFAULT_MARKET_RADAR);
  const [ready, setReady] = useState(false);
  const dirty = useRef(false);
  const publish = useRef(false);
  const fromServer = useRef(false);
  const saving = useRef(false);
  const saveGeneration = useRef(0);
  const forceClear = useRef(false);
  const companiesRef = useRef(companies);
  companiesRef.current = companies;

  useEffect(() => {
    const durable = readDurable();
    if (durable.present) setCompanies(durable.companies);
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    const locked = mergeKeptLists(companies, readDurable().companies, readRemoved());
    if (!sameCompanies(locked, companies)) {
      publish.current = true;
      setCompanies(locked);
      return;
    }
    if (publish.current || fromServer.current) {
      try {
        const payload = JSON.stringify(locked);
        window.localStorage.setItem(STORAGE_KEY, payload);
        window.localStorage.setItem(PINS_KEY, payload);
      } catch {
        /* quota / private mode */
      }
    }
    if (!publish.current) return;
    const generation = ++saveGeneration.current;
    const snapshot = locked;
    const removedSnapshot = [...readSymbolSet(PENDING_DELETE_KEY)];
    const addedSnapshot = [...readSymbolSet(PENDING_ADD_KEY)];
    const cleared = forceClear.current;
    saving.current = true;
    void saveFollowed(snapshot, removedSnapshot, addedSnapshot, cleared)
      .then(() => {
        if (saveGeneration.current !== generation) return;
        saving.current = false;
        if (!sameCompanies(snapshot, companiesRef.current)) return;
        dirty.current = false;
        forceClear.current = false;
        writeSymbolSet(PENDING_ADD_KEY, new Set());
        writeSymbolSet(PENDING_DELETE_KEY, new Set());
      })
      .catch(() => {
        if (saveGeneration.current !== generation) return;
        saving.current = false;
      });
  }, [companies, ready]);

  useEffect(() => {
    if (!isConnected) return;
    let alive = true;
    const pull = async () => {
      if (!alive || dirty.current || saving.current || document.visibilityState === "hidden") return;
      try {
        const response = await apiFetch("/api/v1/watchlist/followed");
        const payload = (await response.json().catch(() => null)) as {
          saved?: boolean;
          companies?: unknown;
          removed?: unknown;
        } | null;
        if (!alive || dirty.current || saving.current || !response.ok || !payload) return;
        if (!payload.saved) {
          const durable = readDurable();
          if (!durable.present || !durable.companies.length || dirty.current) return;
          saving.current = true;
          try {
            await saveFollowed(durable.companies, [...readRemoved()], [...readSymbolSet(PENDING_ADD_KEY)]);
            if (alive) dirty.current = false;
          } catch {
            /* the local list stays until the server can store it */
          } finally {
            saving.current = false;
          }
          return;
        }
        const incoming = Array.isArray(payload.companies) ? payload.companies.length : 0;
        const remote = parseCompanies(payload.companies);
        const durable = readDurable();
        const pendingAdd = readSymbolSet(PENDING_ADD_KEY);
        const storedSymbols = new Set(durable.companies.map((item) => item.symbol));
        const local = durable.present
          ? mergeKeptLists(
              companiesRef.current.filter((item) => pendingAdd.has(item.symbol) || storedSymbols.has(item.symbol)),
              durable.companies,
              readRemoved(),
            )
          : companiesRef.current.filter((item) => pendingAdd.has(item.symbol));
        const reconciled = reconcileFollowed(
          local,
          remote,
          readRemoved(),
          pendingAdd,
          readSymbolSet(PENDING_DELETE_KEY),
          symbolSet(payload.removed),
        );
        const mustPublish = reconciled.pendingAdd.size > 0 || reconciled.pendingDelete.size > 0 || incoming > remote.length;
        if (sameCompanies(reconciled.companies, companiesRef.current) && !mustPublish) return;
        storeReconciled(reconciled);
        fromServer.current = true;
        publish.current = mustPublish;
        if (!sameCompanies(reconciled.companies, companiesRef.current)) setCompanies(reconciled.companies);
      } catch {
        /* keep the list already on screen */
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (
        event.key !== STORAGE_KEY &&
        event.key !== PINS_KEY &&
        event.key !== REMOVED_KEY &&
        event.key !== PENDING_ADD_KEY &&
        event.key !== PENDING_DELETE_KEY
      ) {
        return;
      }
      if (dirty.current || saving.current) return;
      const next = readDurable().companies;
      if (sameCompanies(next, companiesRef.current)) return;
      publish.current = false;
      fromServer.current = true;
      setCompanies(next);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void pull();
    };
    void pull();
    const timer = window.setInterval(() => void pull(), FOLLOWED_SYNC_MS);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", onStorage);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", onStorage);
    };
  }, [isConnected]);

  const addCompany = useCallback((company: { symbol: string; name?: string; symbolName?: string }, options?: { keepOrder?: boolean }) => {
    const next = normalizeCompany({
      symbol: company.symbol,
      symbolName: company.symbolName ?? company.name,
    });
    if (!next) return;
    const removed = readRemoved();
    if (removed.delete(next.symbol)) writeRemoved(removed);
    notePendingAdd(next.symbol);
    dirty.current = true;
    publish.current = true;
    const current = companiesRef.current;
    const existing = current.find((item) => item.symbol === next.symbol);
    let nextList: RadarCompany[];
    if (existing && options?.keepOrder) {
      nextList =
        existing.symbolName === next.symbolName
          ? current
          : current.map((item) => (item.symbol === next.symbol ? next : item));
    } else if (current[0]?.symbol === next.symbol && current[0]?.symbolName === next.symbolName) {
      nextList = current;
    } else {
      nextList = [next, ...current.filter((item) => item.symbol !== next.symbol)];
    }
    const locked = mergeKeptLists(nextList, readDurable().companies, readRemoved());
    writePins(locked);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(locked));
    } catch {
      /* the pin list still restores the stocks on the next visit */
    }
    setCompanies(locked);
  }, []);

  const promoteCompany = useCallback((symbol: string) => {
    const nextList = promoteFollowed(companiesRef.current, symbol);
    if (nextList === companiesRef.current) return;
    dirty.current = true;
    publish.current = true;
    const locked = mergeKeptLists(nextList, readDurable().companies, readRemoved());
    writePins(locked);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(locked));
    } catch {
      /* the pin list still restores the stocks on the next visit */
    }
    companiesRef.current = locked;
    setCompanies(locked);
  }, []);

  useEffect(() => {
    const onSurge = (event: Event) => {
      const symbol = (event as CustomEvent<{ symbol?: string }>).detail?.symbol;
      if (symbol) promoteCompany(symbol);
    };
    window.addEventListener(SURGE_EVENT, onSurge);
    return () => window.removeEventListener(SURGE_EVENT, onSurge);
  }, [promoteCompany]);

  const removeCompany = useCallback((symbol: string) => {
    const ticker = symbol.trim().toUpperCase();
    const removed = readRemoved();
    removed.add(ticker);
    writeRemoved(removed);
    notePendingDelete(ticker);
    dirty.current = true;
    publish.current = true;
    const locked = mergeKeptLists(
      companiesRef.current.filter((item) => item.symbol !== ticker),
      readDurable().companies,
      removed,
    );
    writePins(locked);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(locked));
    } catch {
      /* the pin list still restores the stocks on the next visit */
    }
    setCompanies(locked);
  }, []);

  const removeAllCompanies = useCallback(() => {
    forceClear.current = true;
    const cleared = clearFollowed(companiesRef.current, readDurable().companies, readRemoved());
    writeRemoved(cleared.removed);
    writeSymbolSet(PENDING_ADD_KEY, new Set());
    const pendingDelete = readSymbolSet(PENDING_DELETE_KEY);
    for (const symbol of cleared.removed) pendingDelete.add(symbol);
    writeSymbolSet(PENDING_DELETE_KEY, pendingDelete);
    dirty.current = true;
    publish.current = true;
    writePins(cleared.companies);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cleared.companies));
    } catch {
      /* the empty list still applies for this visit */
    }
    setCompanies(cleared.companies);
  }, []);

  return { companies, addCompany, removeCompany, removeAllCompanies, ready };
}
