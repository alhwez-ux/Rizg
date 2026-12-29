import { apiFetch } from "@/lib/api";
import { isBlockedSymbol } from "@/lib/shariah";
import { toFiniteNumber } from "@/lib/screener";

export interface DividendRow {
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

export interface DividendsResponse {
  success: boolean;
  count: number;
  as_of: string;
  updated_at: string;
  timezone: string;
  hint: string;
  data: DividendRow[];
}

let lastMeta = { updated_at: "", as_of: "" };

export function lastDividendsMeta(): { updated_at: string; as_of: string } {
  return lastMeta;
}

export async function fetchActiveDividends(pureOnly = false): Promise<DividendsResponse> {
  const query = pureOnly ? "?pure_only=true" : "";
  try {
    const local = await fetch(`/api/market/dividends${query}`, {
      cache: "no-store",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    const payload = (await local.json().catch(() => null)) as Record<string, unknown> | null;
    if (local.ok) return remember(parseDividends(payload));
  } catch {
    /* fall through to the backend snapshot */
  }
  const response = await apiFetch(`/api/v1/market/dividends${query}`);
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    throw new Error(readError(payload, "تعذر جلب أخبار الأرباح والتوزيعات"));
  }
  return remember(parseDividends(payload));
}

export function parseDividends(payload: Record<string, unknown> | null): DividendsResponse {
  const today = riyadhCalendarDate();
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const data = rows
    .map((item) => parseDividendRow(item, today))
    .filter((row): row is DividendRow => row != null)
    .sort(compareDividendRows);
  return {
    success: Boolean(payload?.success ?? true),
    count: data.length,
    as_of: payload?.as_of == null ? today : String(payload.as_of).slice(0, 10),
    updated_at: payload?.updated_at == null ? "" : String(payload.updated_at),
    timezone: String(payload?.timezone ?? "Asia/Riyadh"),
    hint: String(payload?.hint ?? ""),
    data,
  };
}

export function parseDividendRow(raw: unknown, today = riyadhCalendarDate()): DividendRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  if (!/^\d{4}$/.test(symbol) || isBlockedSymbol(symbol, row.shariah_status == null ? null : String(row.shariah_status), String(row.name ?? ""))) {
    return null;
  }
  const cash = toFiniteNumber(row.cash_dividend);
  if (cash == null || cash <= 0) return null;
  const eligibility = String(row.eligibility_date ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eligibility)) return null;
  return {
    symbol,
    name: String(row.name ?? symbol),
    sector: String(row.sector ?? ""),
    cash_dividend: cash,
    eligibility_date: eligibility,
    payment_date: String(row.payment_date ?? "").slice(0, 10),
    shariah_status: row.shariah_status == null ? null : String(row.shariah_status),
    shariah_label: String(row.shariah_label ?? ""),
    days_to_eligibility: calendarDaysBetween(today, eligibility),
    expired: eligibility < today,
  };
}

export function riyadhCalendarDate(from = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(from);
}

/** Keep the eligibility day. The following Riyadh day is archived as منتهية. */
export function isUpcomingEligibility(eligibilityDate: string, today = riyadhCalendarDate()): boolean {
  const day = eligibilityDate.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today;
}

export function formatRiyadhDate(iso: string): string {
  const stamp = iso.slice(0, 10);
  const [year, month, day] = stamp.split("-");
  if (!year || !month || !day) return iso || "—";
  return `${day}/${month}/${year}`;
}

export function formatRiyadhDateTime(iso: string): string {
  const stamp = Date.parse(iso);
  if (!Number.isFinite(stamp)) return formatRiyadhDate(iso);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(stamp));
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("day")}/${pick("month")}/${pick("year")} ${pick("hour")}:${pick("minute")}`;
}

export function compareDividendRows(left: DividendRow, right: DividendRow): number {
  if (left.expired !== right.expired) return left.expired ? 1 : -1;
  if (!left.expired) {
    return left.eligibility_date.localeCompare(right.eligibility_date) || left.symbol.localeCompare(right.symbol);
  }
  return right.eligibility_date.localeCompare(left.eligibility_date) || left.symbol.localeCompare(right.symbol);
}

function remember(payload: DividendsResponse): DividendsResponse {
  lastMeta = { updated_at: payload.updated_at, as_of: payload.as_of };
  return payload;
}

function calendarDaysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00+03:00`);
  const end = Date.parse(`${to}T00:00:00+03:00`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86_400_000);
}

function readError(payload: Record<string, unknown> | null, fallback: string): string {
  if (!payload) return fallback;
  if (typeof payload.message === "string" && payload.message.trim()) return payload.message;
  if (typeof payload.detail === "string" && payload.detail.trim()) return payload.detail;
  return fallback;
}
