import { apiFetch } from "@/lib/api";
import { alertMessageLine, formatAlertStamp, rememberAlertAt } from "@/lib/alertTime";
import { sessionAlertTitle } from "@/lib/closeAlertGate";
import { companyIdentity, displayCompanyTitle } from "@/lib/listedCompanies";
import { parseQuoteGate, type QuoteGate } from "@/lib/quoteGate";
import { isBlockedSymbol, isDebtInstrument, isProhibitedStock } from "@/lib/shariah";
import { liveFeedClientSnapshot } from "@/hooks/useLiveFeedQuotes";
import { fallbackLiquidityExitAlerts, mergeFallbackLiquidityExits } from "@/lib/liquidityExitFallback";

export { alertMessageLine, formatAlertStamp };

export type AlertKind = "surge" | "trap" | "inflow" | "opportunity";
export type NoticeType = "success" | "alert" | "info";

export interface MarketAlert {
  id: string;
  kind: AlertKind;
  type: NoticeType;
  symbol: string;
  name: string;
  title: string;
  message: string;
  at: string;
  time: string;
  rank?: number;
  alertPrice?: number;
  targetPrice?: number;
  liquidityState?: "strong" | "absent";
  liquidityMultiple?: number;
  retrace?: boolean;
  reason?: string;
  isStaleSnapshot?: boolean;
  readDate?: string;
  /** Session net flow in SAR behind the alert, when the server sent it. */
  netFlow?: number;
  /** Server quote gate verdict for this alert. */
  gate?: QuoteGate;
}

const KIND_ORDER: Record<AlertKind, number> = { surge: 0, trap: 1, inflow: 2, opportunity: 3 };

function noticeType(kind: AlertKind): NoticeType {
  if (kind === "inflow" || kind === "surge") return "success";
  if (kind === "trap") return "alert";
  return "info";
}

function noticeTime(at: string): string {
  return formatAlertStamp(at);
}

function alertBase(
  id: string,
  kind: AlertKind,
  symbol: string,
  name: string,
  title: string,
  message: string,
  at: string,
  rank?: number,
): MarketAlert {
  return { id, kind, type: noticeType(kind), symbol, name, title, message, at, time: noticeTime(at), rank };
}

const MAIN_EQUITY = /^[1-8]\d{3}$/;

/** Company card target for one stock alert. Index-only rows and blocked names return null. */
export function alertCompanyTarget(alert: { symbol?: string | null; name?: string | null }): { symbol: string; name: string } | null {
  const rawSymbol = String(alert.symbol || "").trim();
  const rawName = String(alert.name || "").trim();
  if (!rawSymbol || rawSymbol.toUpperCase() === "TASI") return null;
  if (isBlockedSymbol(rawSymbol, null, rawName)) return null;
  const identity = companyIdentity(rawSymbol, rawName);
  if (!MAIN_EQUITY.test(identity.symbol)) return null;
  if (
    isProhibitedStock(identity.symbol) ||
    isDebtInstrument(identity.symbol, identity.name) ||
    isDebtInstrument(identity.symbol, rawName)
  ) {
    return null;
  }
  if (!identity.name || identity.name === identity.symbol) return null;
  return { symbol: identity.symbol, name: identity.name };
}

export function collectMarketAlerts(): MarketAlert[] {
  return [];
}

export function pushSystemNotice(alert: MarketAlert) {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  const title = alert.title || "رزق";
  const body = [alert.name, alert.symbol ? `(${alert.symbol})` : "", alertMessageLine(alert.time, alert.message)]
    .filter(Boolean)
    .join(" ");
  const show = () => {
    try {
      new Notification(title, { body, dir: "rtl", lang: "ar", tag: alert.id });
    } catch {
      /* ignore blocked or unsupported Notification */
    }
  };
  if (Notification.permission === "granted") {
    show();
    return;
  }
  if (Notification.permission === "default") {
    void Notification.requestPermission().then((permission) => {
      if (permission === "granted") show();
    });
  }
}

export interface LiveAlertRow {
  id?: string;
  kind?: string;
  symbol?: string;
  name?: string;
  title?: string;
  message?: string;
  at?: string;
  rank?: number;
  last_price?: number | string | null;
  alert_price?: number | string | null;
  target_price?: number | string | null;
  liquidity_multiple?: number | string | null;
  liquidity_state?: string | null;
  retrace?: boolean;
  reason?: string;
  is_stale_snapshot?: boolean;
  read_date?: string | null;
  net_flow?: number | string | null;
  gate?: unknown;
}

export function parseLiveAlert(row: LiveAlertRow, now: () => Date = () => new Date()): MarketAlert | null {
  const kind =
    row.kind === "surge" || row.kind === "trap" || row.kind === "inflow" || row.kind === "opportunity"
      ? row.kind
      : "opportunity";
  const symbol = String(row.symbol || "").trim().toUpperCase();
  if (isBlockedSymbol(symbol, null, String(row.name || ""))) return null;
  const rawName = String(row.name || "");
  const named = displayCompanyTitle(symbol, rawName);
  if (kind === "inflow" && !named) return null;
  const rank = Number(row.rank);
  const id = String(row.id || `${kind}-${symbol}`);
  const stamped = now();
  const at = rememberAlertAt(id, row.at, () => stamped);
  const reason = String(row.reason || "").trim();
  const alert = alertBase(
    id,
    kind,
    symbol,
    named || rawName || symbol,
    sessionAlertTitle(String(row.title || ""), stamped),
    String(row.message || ""),
    at,
    Number.isFinite(rank) ? rank : undefined,
  );
  const netFlow = row.net_flow == null || row.net_flow === "" ? null : Number(row.net_flow);
  const gate = parseQuoteGate(row.gate);
  const reasoned: MarketAlert = {
    ...(reason ? { ...alert, reason } : alert),
    ...(netFlow != null && Number.isFinite(netFlow) ? { netFlow } : {}),
    ...(gate ? { gate } : {}),
  };
  const noted: MarketAlert =
    row.is_stale_snapshot === true
      ? { ...reasoned, isStaleSnapshot: true, ...(row.read_date ? { readDate: String(row.read_date) } : {}) }
      : reasoned;
  if (kind !== "surge") {
    const exitPrice = finitePrice(row.alert_price ?? row.last_price);
    return exitPrice != null ? { ...noted, alertPrice: exitPrice } : noted;
  }
  const alertPrice = finitePrice(row.alert_price ?? row.last_price);
  const targetPrice = finitePrice(row.target_price);
  const multiple = finitePrice(row.liquidity_multiple);
  const state = row.liquidity_state === "strong" || row.liquidity_state === "absent" ? row.liquidity_state : undefined;
  return {
    ...noted,
    ...(alertPrice != null ? { alertPrice } : {}),
    ...(targetPrice != null ? { targetPrice } : {}),
    ...(multiple != null ? { liquidityMultiple: multiple } : {}),
    ...(state ? { liquidityState: state } : {}),
    ...(row.retrace === true || alert.message.includes("تراجع دون سعر الإشارة") ? { retrace: true } : {}),
  };
}

function finitePrice(value: unknown): number | null {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return null;
  return number;
}

export function parseLiveAlerts(rows: LiveAlertRow[] | null | undefined, now: () => Date = () => new Date()): MarketAlert[] {
  const alerts: MarketAlert[] = [];
  for (const row of rows ?? []) {
    const alert = parseLiveAlert(row, now);
    if (alert) alerts.push(alert);
  }
  alerts.sort((left, right) => {
    const kindDelta = KIND_ORDER[left.kind] - KIND_ORDER[right.kind];
    if (kindDelta !== 0) return kindDelta;
    if (left.kind === "inflow" && left.rank != null && right.rank != null && left.rank !== right.rank) {
      return left.rank - right.rank;
    }
    return left.symbol.localeCompare(right.symbol);
  });
  return alerts;
}

export interface SurgeQuote {
  symbol: string;
  name: string;
  price: number;
}

/** Names the alert feed is currently marking as انطلاقة لحظية, at the published last price. */
export function parseSurgeQuotes(rows: LiveAlertRow[] | null | undefined): SurgeQuote[] {
  const quotes: SurgeQuote[] = [];
  const seen = new Set<string>();
  for (const row of rows ?? []) {
    if (!row || row.kind !== "surge") continue;
    const symbol = String(row.symbol || "").trim().toUpperCase();
    const name = String(row.name || symbol);
    const price = Number(row.last_price);
    if (!/^\d{4}$/.test(symbol) || !(price > 0) || seen.has(symbol)) continue;
    if (isBlockedSymbol(symbol, null, name) || name.includes("صندوق")) continue;
    seen.add(symbol);
    quotes.push({ symbol, name, price });
  }
  return quotes;
}

export async function collectSurgeQuotes(): Promise<SurgeQuote[]> {
  try {
    const response = await apiFetch("/api/v1/tickchart/alerts");
    const payload = (await response.json().catch(() => null)) as { data?: LiveAlertRow[] } | null;
    if (!response.ok || !payload) return [];
    return parseSurgeQuotes(payload.data);
  } catch {
    return [];
  }
}

export async function collectLiveAlerts(): Promise<MarketAlert[]> {
  let rows: MarketAlert[] = [];
  try {
    const response = await apiFetch("/api/v1/tickchart/alerts");
    const payload = (await response.json().catch(() => null)) as { data?: LiveAlertRow[] } | null;
    if (response.ok && payload) rows = parseLiveAlerts(payload.data);
  } catch {
    rows = [];
  }
  if (typeof window === "undefined") return rows;
  return mergeFallbackLiquidityExits(rows, fallbackLiquidityExitAlerts(liveFeedClientSnapshot()));
}
