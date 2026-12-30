import { HEAVY_API_TIMEOUT_MS } from "@/lib/api";
import { fetchCloseApi } from "@/lib/closeApi";
import { toFiniteNumber } from "@/lib/screener";
import { isBlockedSymbol } from "@/lib/shariah";

const READ_TIMEOUT_MS = HEAVY_API_TIMEOUT_MS;

export interface ExpectedRatioRow {
  symbol: string;
  name: string;
  confidence: number;
  expectedLow: number;
  expectedHigh: number;
  expectedLabel: string;
  triggerPrice: string;
  reason: string;
  closePrice: number;
  sessionDate: string;
  shariahStatus: string | null;
  shariahLabel: string;
  origin: "prior_close";
  badge: string;
  reboundBadge: string;
  previousClose: number | null;
  changePercent: number | null;
  closeLocation?: number | null;
  netLiquidityPct?: number | null;
  netInflow?: number | null;
  inflowLiquidity?: number | null;
  rvol?: number | null;
  momentum?: number | null;
  emaAligned?: boolean;
  limitRoomPct?: number | null;
  /** Close in the top 10% of the range, net liquidity above 53%, and room left to the +10% limit. */
  topClosePriority?: boolean;
}

export const TOP_CLOSE_LOCATION = 0.9;
export const NET_LIQUIDITY_MIN_PCT = 53;
export const LIMIT_ROOM_MIN_PCT = 2;
export const TOP_CLOSE_BADGE = "إغلاق قمة + سيولة صافية";

export function topClosePriority(closeLocation: number | null, netLiquidityPct: number | null, limitRoomPct: number | null): boolean {
  return (
    closeLocation != null &&
    closeLocation >= TOP_CLOSE_LOCATION &&
    netLiquidityPct != null &&
    netLiquidityPct > NET_LIQUIDITY_MIN_PCT &&
    limitRoomPct != null &&
    limitRoomPct >= LIMIT_ROOM_MIN_PCT
  );
}

export interface OpeningSurpriseRow {
  symbol: string;
  name: string;
  lastPrice: number;
  changePercent: number;
  liquidityMultiple: number | null;
  badge: string;
  origin: "opening_surprise";
  reason: string;
  shariahStatus: string | null;
  shariahLabel: string;
}

export interface ExpectedRatiosResponse {
  success: boolean;
  sessionPhase: string;
  sessionLabel: string;
  sessionDate: string;
  /** Close the scores were read from; earlier than `sessionDate` when that session's bars were missing. */
  dataDate: string;
  source: string;
  formulaVersion: string;
  count: number;
  minConfidence: number;
  hint: string;
  disclaimer: string;
  scannedAt: string;
  firstHour: boolean;
  data: ExpectedRatioRow[];
  /** Highest clean names under the floor; only sent when `data` is empty. */
  near: ExpectedRatioRow[];
  nearMin: number;
  surprises: OpeningSurpriseRow[];
}

export function parseExpectedRatios(payload: unknown): ExpectedRatiosResponse {
  const body = (payload && typeof payload === "object" ? payload : {}) as Record<string, unknown>;
  const data = Array.isArray(body.data)
    ? body.data.map(parseRow).filter((row): row is ExpectedRatioRow => row != null)
    : [];
  data.sort(byInflow);
  const nearMin = toFiniteNumber(body.near_min) ?? 60;
  const near =
    data.length === 0 && Array.isArray(body.near)
      ? body.near
          .map((raw) => parseRow(raw, nearMin))
          .filter((row): row is ExpectedRatioRow => row != null && row.confidence < 75)
          .sort(byInflow)
      : [];
  const listed = new Set([...data, ...near].map((row) => row.symbol));
  const surprises = Array.isArray(body.surprises)
    ? body.surprises.map(parseSurprise).filter((row): row is OpeningSurpriseRow => row != null && !listed.has(row.symbol))
    : [];
  surprises.sort((left, right) => right.changePercent - left.changePercent || left.symbol.localeCompare(right.symbol));
  return {
    success: body.success !== false,
    sessionPhase: String(body.session_phase ?? ""),
    sessionLabel: String(body.session_label ?? ""),
    sessionDate: String(body.session_date ?? ""),
    dataDate: String(body.data_date ?? body.session_date ?? "").slice(0, 10),
    source: String(body.source ?? ""),
    formulaVersion: String(body.formula_version ?? ""),
    count: data.length,
    minConfidence: toFiniteNumber(body.min_confidence) ?? 75,
    hint: String(body.hint ?? ""),
    disclaimer: String(body.disclaimer ?? ""),
    scannedAt: String(body.scanned_at ?? ""),
    firstHour: body.first_hour === true,
    data,
    near,
    nearMin,
    surprises,
  };
}

function inflowValue(row: ExpectedRatioRow): number {
  return row.netInflow ?? row.inflowLiquidity ?? row.netLiquidityPct ?? 0;
}

function byInflow(left: ExpectedRatioRow, right: ExpectedRatioRow): number {
  return (
    inflowValue(right) - inflowValue(left) ||
    Number(right.emaAligned) - Number(left.emaAligned) ||
    (right.rvol ?? 0) - (left.rvol ?? 0) ||
    (right.momentum ?? 0) - (left.momentum ?? 0) ||
    right.confidence - left.confidence ||
    left.symbol.localeCompare(right.symbol)
  );
}

export async function fetchExpectedRatios(pureOnly = false): Promise<ExpectedRatiosResponse | null> {
  const query = pureOnly ? "?pure_only=true" : "";
  const response = await fetchCloseApi(`/api/v1/opportunities/expected-ratios${query}`, READ_TIMEOUT_MS);
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    throw new Error("تعذر جلب النسب المتوقعة");
  }
  return parseExpectedRatios(payload);
}

function parseRow(raw: unknown, floor?: number): ExpectedRatioRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const confidence = toFiniteNumber(row.confidence);
  const expectedLow = toFiniteNumber(row.expected_low);
  const expectedHigh = toFiniteNumber(row.expected_high);
  const closePrice = toFiniteNumber(row.close_price);
  const trigger = String(row.trigger_price ?? "").trim();
  const name = String(row.name ?? symbol);
  if (!/^\d{4}$/.test(symbol) || isBlockedSymbol(symbol, row.shariah_status == null ? null : String(row.shariah_status), name)) return null;
  const strongClose = row.strong_close === true;
  const confidenceFloor = floor ?? (strongClose ? 50 : 75);
  if (confidence == null || confidence < confidenceFloor) return null;
  if (expectedLow == null || expectedHigh == null || expectedHigh < expectedLow || expectedHigh > 9.5) return null;
  if (closePrice == null || !trigger) return null;
  const label = String(row.expected_label ?? "").trim() || `+${expectedLow.toFixed(1)}% إلى +${expectedHigh.toFixed(1)}%`;
  const anchored = anchorBreakoutPrice(closePrice, toFiniteNumber(trigger) ?? closePrice);
  const closeLocation = toFiniteNumber(row.close_location);
  const netLiquidityPct = toFiniteNumber(row.net_liquidity_pct);
  const limitRoomPct = toFiniteNumber(row.limit_room_pct);
  return {
    symbol,
    name,
    confidence: Math.round(confidence),
    expectedLow,
    expectedHigh,
    expectedLabel: label,
    triggerPrice: anchored.toFixed(2),
    reason: String(row.reason ?? ""),
    closePrice,
    sessionDate: String(row.session_date ?? "").slice(0, 10),
    shariahStatus: row.shariah_status ? String(row.shariah_status) : null,
    shariahLabel: String(row.shariah_label ?? ""),
    origin: "prior_close",
    badge: String(row.badge ?? "").trim() || "مرشح إغلاق سابق",
    reboundBadge: String(row.rebound_badge ?? "").trim(),
    previousClose: toFiniteNumber(row.previous_close),
    changePercent: toFiniteNumber(row.change_percent),
    closeLocation,
    netLiquidityPct,
    netInflow: toFiniteNumber(row.net_inflow),
    inflowLiquidity: toFiniteNumber(row.inflow_liquidity),
    rvol: toFiniteNumber(row.rvol),
    momentum: toFiniteNumber(row.momentum) ?? toFiniteNumber(row.change_percent),
    emaAligned: row.ema_aligned === true,
    limitRoomPct,
    topClosePriority: row.top_close_priority === true || topClosePriority(closeLocation, netLiquidityPct, limitRoomPct),
  };
}

const TRIGGER_CAP = 0.08;
const TRIGGER_FLOOR = 0.01;

/** Keep tomorrow's breakout on the same reference close, never a distant swing. */
export function anchorBreakoutPrice(close: number, trigger: number): number {
  if (!(close > 0) || !(trigger > 0)) return trigger;
  const ceiling = Math.round(close * (1 + TRIGGER_CAP) * 100) / 100;
  const floor = Math.round(close * (1 + TRIGGER_FLOOR) * 100) / 100;
  if (trigger > ceiling) return ceiling;
  if (trigger < close) return floor;
  return Math.round(trigger * 100) / 100;
}

function parseSurprise(raw: unknown): OpeningSurpriseRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const symbol = String(row.symbol ?? "").trim().toUpperCase();
  const name = String(row.name ?? symbol);
  const lastPrice = toFiniteNumber(row.last_price);
  const changePercent = toFiniteNumber(row.change_percent);
  const liquidity = toFiniteNumber(row.liquidity_multiple);
  if (!/^\d{4}$/.test(symbol) || isBlockedSymbol(symbol, row.shariah_status == null ? null : String(row.shariah_status), name)) return null;
  if (lastPrice == null || lastPrice <= 0 || changePercent == null || changePercent <= 0) return null;
  return {
    symbol,
    name,
    lastPrice,
    changePercent,
    liquidityMultiple: liquidity != null && liquidity > 0 ? liquidity : null,
    badge: String(row.badge ?? "").trim() || "انطلاقة الساعة الأولى / مفاجأة افتتاحية",
    origin: "opening_surprise",
    reason: String(row.reason ?? ""),
    shariahStatus: row.shariah_status ? String(row.shariah_status) : null,
    shariahLabel: String(row.shariah_label ?? ""),
  };
}
