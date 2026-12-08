"use client";

import { useCallback, useEffect, useRef, useState } from "react";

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

function withoutRemoved(companies: RadarCompany[]): RadarCompany[] {
  const removed = readRemoved();
  return companies.filter((item) => !removed.has(item.symbol));
}

function unionPinned(primary: RadarCompany[], extra: RadarCompany[]): RadarCompany[] {
  const seen = new Set(primary.map((item) => item.symbol));
  const merged = [...primary];
  for (const item of extra) {
    if (seen.has(item.symbol)) continue;
    seen.add(item.symbol);
    merged.push(item);
  }
  return merged;
}

/** Move one followed company to the first row. Unknown symbols stay put. */
export function promoteFollowed(companies: RadarCompany[], symbol: string): RadarCompany[] {
  const ticker = symbol.trim().toUpperCase();
  const index = companies.findIndex((item) => item.symbol === ticker);
  if (index <= 0) return companies;
  return [companies[index], ...companies.slice(0, index), ...companies.slice(index + 1)];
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

function readPins(): RadarCompany[] {
  return parseList(window.localStorage.getItem(PINS_KEY)) ?? [];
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

function storedCount(raw: string | null): number {
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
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

async function saveFollowed(companies: RadarCompany[]): Promise<void> {
  await apiFetch("/api/v1/watchlist/followed", {
    method: "PUT",
    body: JSON.stringify({
      companies: companies.map((company) => ({ symbol: company.symbol, name: company.symbolName })),
    }),
  });
}

export function useMarketRadarList() {
  const [companies, setCompanies] = useState<RadarCompany[]>(DEFAULT_MARKET_RADAR);
  const [ready, setReady] = useState(false);
  const dirty = useRef(false);
  const publish = useRef(false);
  const fromServer = useRef(false);
  const companiesRef = useRef(companies);
  companiesRef.current = companies;

  useEffect(() => {
    let alive = true;
    const durable = readDurable();
    const localKept = durable.present ? durable.companies : null;
    if (localKept) {
      const rawLocal = window.localStorage.getItem(STORAGE_KEY);
      if (rawLocal == null || storedCount(rawLocal) > localKept.length) publish.current = true;
      setCompanies(localKept);
    }

    void (async () => {
      try {
        const response = await apiFetch("/api/v1/watchlist/followed");
        const payload = (await response.json().catch(() => null)) as { saved?: boolean; companies?: unknown } | null;
        if (!alive || dirty.current) return;
        if (!response.ok || !payload) throw new Error("followed");
        if (payload.saved) {
          const cleaned = withoutRemoved(parseCompanies(payload.companies));
          const incoming = Array.isArray(payload.companies) ? payload.companies.length : 0;
          const merged = mergeKeptLists(
            localKept ? unionPinned(localKept, cleaned) : cleaned,
            readPins(),
            readRemoved(),
          );
          const serverSymbols = new Set(cleaned.map((item) => item.symbol));
          if (incoming > cleaned.length || merged.some((item) => !serverSymbols.has(item.symbol))) publish.current = true;
          fromServer.current = true;
          setCompanies(merged);
          return;
        }
        if (localKept && localKept.length) {
          publish.current = true;
          setCompanies(localKept);
        }
      } catch {
        if (alive && localKept && !dirty.current) setCompanies(localKept);
      } finally {
        if (alive) setReady(true);
      }
    })();

    return () => {
      alive = false;
    };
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
    void saveFollowed(locked).catch(() => {
      /* keep the local copy until the server is reachable again */
    });
  }, [companies, ready]);

  const addCompany = useCallback((company: { symbol: string; name?: string; symbolName?: string }, options?: { keepOrder?: boolean }) => {
    const next = normalizeCompany({
      symbol: company.symbol,
      symbolName: company.symbolName ?? company.name,
    });
    if (!next) return;
    const removed = readRemoved();
    if (removed.delete(next.symbol)) writeRemoved(removed);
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

  return { companies, addCompany, removeCompany, ready };
}
