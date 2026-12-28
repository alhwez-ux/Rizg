import type { LiveStockQuote } from "@/lib/liveFeed";
import type { LiveRadarReport } from "@/lib/liveRadar";
import { activeSessionDate, riyadhDateOf } from "@/lib/liquidityGuard";

export const MISSING_FROM_SOURCE = "غير متوفر من المصدر";

export interface CanonicalScreenQuote {
  price: number | null;
  prevClose: number | null;
  changePct: number | null;
  priorClosePct: number | null;
  openPct: number | null;
  high: number | null;
  low: number | null;
  open: number | null;
  drawdownPct: number | null;
  sessionDate: string | null;
  lag: boolean;
}

export interface ScreenQuoteContext {
  feedAt?: string | null;
  now?: Date;
}

export function quoteSessionDate(
  quote: { sessionDate?: string | null; asOf?: string | null } | null | undefined,
  feedAt?: string | null,
): string | null {
  const stamped = String(quote?.sessionDate ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(stamped)) return stamped;
  return riyadhDateOf(quote?.asOf) ?? riyadhDateOf(feedAt);
}

export function quoteLagsSession(sessionDate: string | null | undefined, now: Date = new Date()): boolean {
  return Boolean(sessionDate && sessionDate < activeSessionDate(now));
}

function positive(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value > 0 ? value : null;
}

function finite(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

/** Previous close behind a canonical print. Change amount wins over a stale percent. */
export function prevCloseFromQuote(
  quote: Pick<LiveStockQuote, "price" | "change" | "changePct"> | null | undefined,
): number | null {
  if (!quote || !(quote.price > 0)) return null;
  if (quote.change != null && Number.isFinite(quote.change)) {
    const previous = quote.price - quote.change;
    return previous > 0 ? previous : null;
  }
  if (quote.changePct != null && Number.isFinite(quote.changePct) && quote.changePct > -100) {
    const previous = quote.price / (1 + quote.changePct / 100);
    return previous > 0 ? previous : null;
  }
  return null;
}

export function changeFromClose(price: number | null, prevClose: number | null): number | null {
  if (price == null || prevClose == null || !(price > 0) || !(prevClose > 0)) return null;
  return ((price - prevClose) / prevClose) * 100;
}

/** Open-relative ((close - open) / open) * 100 for the tooltip / secondary hint. */
export function changeFromOpen(price: number | null, open: number | null): number | null {
  if (price == null || open == null || !(price > 0) || !(open > 0)) return null;
  return ((price - open) / open) * 100;
}

function consistentPrevClose(
  quote: Pick<LiveStockQuote, "price" | "change" | "changePct"> | null | undefined,
): number | null {
  const previous = prevCloseFromQuote(quote);
  if (previous == null || quote?.price == null) return previous;
  if (quote.changePct != null && Number.isFinite(quote.changePct) && quote.changePct > -100) {
    const implied = changeFromClose(quote.price, previous);
    if (implied != null && Math.abs(implied - quote.changePct) > 0.2) return null;
  }
  return previous;
}

export function drawdownFromHigh(price: number | null, high: number | null): number | null {
  if (price == null || high == null || !(price > 0) || !(high > 0)) return null;
  if (price >= high) return 0;
  return ((high - price) / high) * 100;
}

/**
 * One price / open / percent for المتابعة and الرادار.
 * The verified session close wins; a stale report/last-quotes row fills only when that close is absent.
 * Displayed النسبة is the official day-over-day change ((close - prevClose) / prevClose) * 100.
 * Open-relative ((close - open) / open) * 100 stays on openPct for the tooltip.
 */
export function canonicalScreenQuote(
  bridge: LiveStockQuote | null | undefined,
  report: Pick<
    LiveRadarReport,
    | "last_price"
    | "change_percent"
    | "session_high"
    | "session_low"
    | "session_open"
    | "book_high"
    | "book_low"
    | "book_open"
    | "book_change"
    | "quoted_at"
  > | null | undefined,
  context?: ScreenQuoteContext,
): CanonicalScreenQuote {
  const now = context?.now ?? new Date();
  const active = activeSessionDate(now);
  const bridgeDate = quoteSessionDate(bridge, context?.feedAt);
  const reportDate = riyadhDateOf(report?.quoted_at);
  const reportPrice = positive(report?.last_price);
  const bridgeLag = quoteLagsSession(bridgeDate, now);
  const reportCurrent = reportDate != null && reportDate >= active && reportPrice != null;
  /** A leftover bridge row from an earlier session yields to the confirmed close of the active session. */
  const bridgeCurrent = Boolean(positive(bridge?.price) && !bridgeLag);
  const useReportClose = false;
  const liveBridge = bridgeLag ? null : bridge;
  const price = positive(liveBridge?.price);
  const reportAgrees = price != null && reportPrice != null && Math.abs(price - reportPrice) / price <= 0.0025;
  const reportPrev =
    (useReportClose || reportAgrees) && price != null && report?.change_percent != null && Number.isFinite(report.change_percent) && report.change_percent > -100
      ? price / (1 + report.change_percent / 100)
      : (useReportClose || reportAgrees) && price != null && report?.book_change != null && Number.isFinite(report.book_change) && report.book_change > -100
        ? price / (1 + report.book_change / 100)
        : null;
  const prevClose = consistentPrevClose(liveBridge ?? null) ?? (reportPrev != null && reportPrev > 0 ? reportPrev : null);
  const priorClosePct =
    changeFromClose(price, prevClose) ??
    finite(liveBridge?.changePct) ??
    (useReportClose || reportAgrees ? finite(report?.change_percent) ?? finite(report?.book_change) : null);
  const high = positive(liveBridge?.high) ?? (bridgeCurrent ? null : positive(report?.session_high) ?? positive(report?.book_high));
  const low = positive(liveBridge?.low) ?? (bridgeCurrent ? null : positive(report?.session_low) ?? positive(report?.book_low));
  const open = positive(liveBridge?.open) ?? (bridgeCurrent ? null : positive(report?.session_open) ?? positive(report?.book_open));
  const openPct = changeFromOpen(price, open);
  const changePct = priorClosePct;
  const sessionDate = useReportClose ? reportDate : bridgeDate ?? reportDate;
  return {
    price,
    prevClose,
    changePct,
    priorClosePct,
    openPct,
    high,
    low,
    open,
    drawdownPct: drawdownFromHigh(price, high),
    sessionDate,
    lag: quoteLagsSession(sessionDate, now),
  };
}

/** Main-market Tadawul band is ±10%. Nomu (9xxx) and missing prints stay exempt. */
export function outsideDailyBand(changePct: number | null | undefined, symbol?: string | null): boolean {
  if (changePct == null || !Number.isFinite(changePct)) return false;
  const ticker = String(symbol ?? "").trim();
  if (/^9\d{3}$/.test(ticker)) return false;
  return Math.abs(changePct) > 10.05;
}

export function missingFieldText(value: number | string | null | undefined, pending = false): string {
  if (pending) return "…";
  if (value == null || value === "" || value === "—") return MISSING_FROM_SOURCE;
  if (typeof value === "number" && !Number.isFinite(value)) return MISSING_FROM_SOURCE;
  return String(value);
}
