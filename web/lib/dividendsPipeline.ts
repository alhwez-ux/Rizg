import { readFile } from "node:fs/promises";
import path from "node:path";

import snapshotBundled from "@/data/dividends/snapshot.json";
import { listedNameFor } from "@/lib/listedCompanies";
import { readOsaimiReference } from "@/lib/osaimiShariahStore";
import { isBlockedSymbol, listedShariahStatus, passesShariahFilter } from "@/lib/shariah";
import { TASI_COMPLIANCE_UNIVERSE } from "@/prisma/tasiUniverse";

export interface DividendBookRow {
  symbol: string;
  name: string;
  cash_dividend: number;
  announcement_date: string | null;
  eligibility_date: string;
  payment_date: string;
  source?: string;
}

export interface DividendSnapshot {
  updated_at: string;
  as_of: string;
  timezone: string;
  source: string;
  dividends: DividendBookRow[];
}

export interface ServedDividendRow {
  symbol: string;
  name: string;
  sector: string;
  cash_dividend: number;
  eligibility_date: string;
  payment_date: string;
  shariah_status: string | null;
  shariah_label: string;
  days_to_eligibility: number;
  expired: boolean;
}

const LIVE_URL = "https://www.tawzea.at/latest-dividends/";
const CACHE_MS = 15 * 60 * 1000;
const FETCH_MS = 8_000;
const SECTOR_BY_SYMBOL = new Map(TASI_COMPLIANCE_UNIVERSE.map((item) => [item.symbol, item.sector]));
const KINGDOM_OFFICIAL: DividendBookRow = {
  symbol: "4280",
  name: "المملكة",
  cash_dividend: 0.07,
  announcement_date: "2026-03-25",
  eligibility_date: "2026-12-31",
  payment_date: "2027-01-14",
  source: "saudiexchange",
};

let cache: { at: number; snapshot: DividendSnapshot; live: boolean } | null = null;

export function riyadhCalendarDate(from = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(from);
}

export function riyadhNowIso(from = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(from);
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "00";
  return `${pick("year")}-${pick("month")}-${pick("day")}T${pick("hour")}:${pick("minute")}:${pick("second")}+03:00`;
}

export async function loadDividendSnapshot(): Promise<DividendSnapshot> {
  const candidates = [
    path.join(process.cwd(), "data", "dividends", "snapshot.json"),
    path.join(process.cwd(), "..", "data", "dividends", "snapshot.json"),
  ];
  for (const file of candidates) {
    try {
      const parsed = parseSnapshot(JSON.parse(await readFile(file, "utf8")));
      if (parsed) return parsed;
    } catch {
      /* try the next snapshot path */
    }
  }
  return parseSnapshot(snapshotBundled) ?? emptySnapshot();
}

export async function refreshDividendBook(): Promise<{ snapshot: DividendSnapshot; live: boolean }> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_MS) return { snapshot: cache.snapshot, live: cache.live };
  const fallback = await loadDividendSnapshot();
  const liveRows = await fetchLiveDividendRows();
  if (!liveRows.length) {
    cache = { at: now, snapshot: fallback, live: false };
    return { snapshot: fallback, live: false };
  }
  const merged = mergeDividendRows(fallback.dividends, liveRows);
  const snapshot: DividendSnapshot = {
    updated_at: riyadhNowIso(),
    as_of: riyadhCalendarDate(),
    timezone: "Asia/Riyadh",
    source: "tawzea.at latest-dividends",
    dividends: merged,
  };
  cache = { at: now, snapshot, live: true };
  return { snapshot, live: true };
}

export async function serveDividends(pureOnly: boolean): Promise<{
  success: boolean;
  count: number;
  as_of: string;
  updated_at: string;
  timezone: string;
  hint: string;
  source: string;
  live: boolean;
  data: ServedDividendRow[];
}> {
  await readOsaimiReference();
  const { snapshot, live } = await refreshDividendBook();
  const today = riyadhCalendarDate();
  const data = snapshot.dividends
    .map((row) => enrichDividendRow(row, today))
    .filter((row): row is ServedDividendRow => row != null)
    .filter((row) => passesShariahFilter(row.symbol, pureOnly ? "pure" : "all"))
    .sort(compareDividendRows);
  return {
    success: true,
    count: data.length,
    as_of: today,
    updated_at: snapshot.updated_at,
    timezone: "Asia/Riyadh",
    hint: "الأحقية اليوم أو لاحقاً أولاً بتوقيت الرياض. الصفوف المنتهية في الأرشيف.",
    source: snapshot.source,
    live,
    data,
  };
}

export function parseTawzeaLatestHtml(html: string): DividendBookRow[] {
  const rows: DividendBookRow[] = [];
  const re =
    /<tr><td><a href="\/company\/(\d{4})\/">([^<]+)<\/a>[\s\S]*?<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td><td>([^<]*)<\/td>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const symbol = match[1];
    const cash = Number(String(match[3]).replace(/[^0-9.]/g, ""));
    const eligibility = isoFromDmy(match[5]);
    const payment = isoFromDmy(match[6]) || eligibility;
    if (!eligibility || !Number.isFinite(cash) || cash <= 0) continue;
    if (/^94\d{2}$/.test(symbol) || symbol === "4701" || symbol === "4071") continue;
    rows.push({
      symbol,
      name: match[2].trim(),
      cash_dividend: cash,
      announcement_date: isoFromDmy(match[4]) || null,
      eligibility_date: eligibility,
      payment_date: payment,
      source: "tawzea-latest",
    });
  }
  return rows;
}

function mergeDividendRows(snapshot: DividendBookRow[], live: DividendBookRow[]): DividendBookRow[] {
  const merged = new Map<string, DividendBookRow>();
  for (const row of [...snapshot, ...live, KINGDOM_OFFICIAL]) {
    merged.set(rowKey(row), row);
  }
  return [...merged.values()];
}

function enrichDividendRow(row: DividendBookRow, today: string): ServedDividendRow | null {
  const symbol = row.symbol.trim().toUpperCase();
  const name = listedNameFor(symbol) || row.name || symbol;
  if (!/^\d{4}$/.test(symbol) || isBlockedSymbol(symbol, null, name)) return null;
  const status = listedShariahStatus(symbol);
  if (status === "PROHIBITED") return null;
  const cash = Number(row.cash_dividend);
  if (!Number.isFinite(cash) || cash <= 0) return null;
  const eligibility = row.eligibility_date.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eligibility)) return null;
  const payment = (row.payment_date || eligibility).slice(0, 10);
  return {
    symbol,
    name,
    sector: SECTOR_BY_SYMBOL.get(symbol) || "",
    cash_dividend: cash,
    eligibility_date: eligibility,
    payment_date: /^\d{4}-\d{2}-\d{2}$/.test(payment) ? payment : eligibility,
    shariah_status: status,
    shariah_label: status === "PURE" ? "نقي" : status === "MIXED" ? "مختلط" : "",
    days_to_eligibility: calendarDaysBetween(today, eligibility),
    expired: eligibility < today,
  };
}

function compareDividendRows(left: ServedDividendRow, right: ServedDividendRow): number {
  if (left.expired !== right.expired) return left.expired ? 1 : -1;
  if (!left.expired) {
    return left.eligibility_date.localeCompare(right.eligibility_date) || left.symbol.localeCompare(right.symbol);
  }
  return right.eligibility_date.localeCompare(left.eligibility_date) || left.symbol.localeCompare(right.symbol);
}

async function fetchLiveDividendRows(): Promise<DividendBookRow[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_MS);
  try {
    const response = await fetch(LIVE_URL, {
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 RizgDividendsRefresh" },
      cache: "no-store",
    });
    if (!response.ok) return [];
    return parseTawzeaLatestHtml(await response.text());
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function parseSnapshot(raw: unknown): DividendSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const payload = raw as Record<string, unknown>;
  const rows = Array.isArray(payload.dividends) ? payload.dividends : Array.isArray(raw) ? raw : [];
  const dividends = rows.map(parseBookRow).filter((row): row is DividendBookRow => row != null);
  if (!dividends.length) return null;
  return {
    updated_at: String(payload.updated_at ?? ""),
    as_of: String(payload.as_of ?? ""),
    timezone: String(payload.timezone ?? "Asia/Riyadh"),
    source: String(payload.source ?? "snapshot"),
    dividends,
  };
}

function parseBookRow(raw: unknown): DividendBookRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const cash = Number(row.cash_dividend);
  const eligibility = String(row.eligibility_date ?? "").slice(0, 10);
  if (!/^\d{4}$/.test(symbol) || !Number.isFinite(cash) || cash <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(eligibility)) {
    return null;
  }
  const payment = String(row.payment_date ?? eligibility).slice(0, 10);
  return {
    symbol,
    name: String(row.name ?? symbol),
    cash_dividend: cash,
    announcement_date: row.announcement_date == null ? null : String(row.announcement_date).slice(0, 10),
    eligibility_date: eligibility,
    payment_date: /^\d{4}-\d{2}-\d{2}$/.test(payment) ? payment : eligibility,
    source: row.source == null ? undefined : String(row.source),
  };
}

function emptySnapshot(): DividendSnapshot {
  return {
    updated_at: "",
    as_of: riyadhCalendarDate(),
    timezone: "Asia/Riyadh",
    source: "empty",
    dividends: [],
  };
}

function isoFromDmy(value: string): string {
  const match = String(value || "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return "";
  return `${match[3]}-${match[2]}-${match[1]}`;
}

function rowKey(row: DividendBookRow): string {
  return `${row.symbol}|${row.eligibility_date}|${row.cash_dividend}`;
}

function calendarDaysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00+03:00`);
  const end = Date.parse(`${to}T00:00:00+03:00`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}
