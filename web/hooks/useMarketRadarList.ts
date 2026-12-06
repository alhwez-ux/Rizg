"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { apiFetch } from "@/lib/api";
import { listedNameFor } from "@/lib/listedCompanies";
import { isDebtInstrument, isProhibitedStock, isUnlistedSymbol } from "@/lib/shariah";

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

  useEffect(() => {
    let alive = true;
    const rawLocal = window.localStorage.getItem(STORAGE_KEY);
    const local = parseList(rawLocal);
    const localKept = local ? withoutRemoved(local) : null;
    if (localKept) {
      if (!local || storedCount(rawLocal) > localKept.length) publish.current = true;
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
          const merged = localKept ? unionPinned(localKept, cleaned) : cleaned;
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
    if (publish.current || fromServer.current) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(companies));
      } catch {
        /* quota / private mode */
      }
    }
    if (!publish.current) return;
    void saveFollowed(companies).catch(() => {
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
    setCompanies((current) => {
      const existing = current.find((item) => item.symbol === next.symbol);
      if (options?.keepOrder) {
        if (!existing) return [...current, next];
        if (existing.symbolName === next.symbolName) return current;
        return current.map((item) => (item.symbol === next.symbol ? next : item));
      }
      const rest = current.filter((item) => item.symbol !== next.symbol);
      if (current[0]?.symbol === next.symbol && current[0]?.symbolName === next.symbolName) {
        return current;
      }
      return [next, ...rest];
    });
  }, []);

  const removeCompany = useCallback((symbol: string) => {
    const ticker = symbol.trim().toUpperCase();
    const removed = readRemoved();
    removed.add(ticker);
    writeRemoved(removed);
    dirty.current = true;
    publish.current = true;
    setCompanies((current) => current.filter((item) => item.symbol !== ticker));
  }, []);

  return { companies, addCompany, removeCompany, ready };
}
