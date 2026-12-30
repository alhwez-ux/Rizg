import { NextResponse } from "next/server";

import { LISTED_COMPANIES } from "@/lib/listedCompanies";
import { isFundName } from "@/lib/purification";
import {
  EMA_PERIOD,
  barsFromHistory,
  emptyDiag,
  evaluateReversal,
  fold4h,
  indicatorsReady,
  type EngineBar,
  type EngineFlow,
  type FrameDiag,
} from "@/lib/reversalRadarEngine";
import { isBlockedSymbol, isDebtInstrument, isExchangeFund, isUnlistedSymbol } from "@/lib/shariah";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CACHE_MS = 10 * 60_000;
const SERIES_MS = 30 * 60_000;
const CONCURRENCY = 8;
const FRAME_CAP = 40;

type TapeRow = EngineFlow & { symbol: string; name: string; lastPrice: number | null };

type ScanBody = {
  success: boolean;
  hint: string;
  scanned_at: string;
  count: number;
  diagnostics: { daily: FrameDiag; "4h": FrameDiag };
  data: Record<string, unknown>[];
};

let cached: { at: number; body: ScanBody } | null = null;
let inflight: Promise<ScanBody> | null = null;
const seriesCache = new Map<string, { at: number; bars: EngineBar[] }>();

function backendBase(): string {
  return (
    process.env.API_PROXY_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    (process.env.VERCEL ? "https://rizg-backend.onrender.com" : "http://127.0.0.1:8000")
  ).replace(/\/$/, "");
}

function publicQuotesAllowed(): boolean {
  if (process.env.VERCEL) return true;
  return /^(1|true|yes|on)$/i.test((process.env.RIZG_ALLOW_EXTERNAL ?? "").trim());
}

function blocked(symbol: string, name: string): boolean {
  if (!/^[1-8]\d{3}$/.test(symbol)) return true;
  if (isUnlistedSymbol(symbol) || isBlockedSymbol(symbol, null, name) || isDebtInstrument(symbol, name) || isExchangeFund(symbol, name) || isFundName(name)) {
    return true;
  }
  return false;
}

async function yahooChart(symbol: string, interval: string, range: string): Promise<EngineBar[]> {
  const key = `${symbol}:${interval}:${range}`;
  const hit = seriesCache.get(key);
  if (hit && Date.now() - hit.at < SERIES_MS) return hit.bars.map((bar) => ({ ...bar, timestamp: bar.timestamp ? new Date(bar.timestamp) : undefined }));
  if (!publicQuotesAllowed()) return [];
  const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}.SR?interval=${interval}&range=${range}`, {
    cache: "no-store",
    headers: { "User-Agent": "Mozilla/5.0 RizgRadar", Accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return [];
  const payload = (await response.json().catch(() => null)) as {
    chart?: { result?: Array<{ timestamp?: number[]; indicators?: { quote?: Array<Record<string, Array<number | null>>> } }> };
  } | null;
  const result = payload?.chart?.result?.[0];
  const stamps = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0] ?? {};
  const bars: EngineBar[] = [];
  for (let index = 0; index < stamps.length; index += 1) {
    const close = Number(quote.close?.[index]);
    if (!(close > 0)) continue;
    const open = Number(quote.open?.[index]);
    const high = Number(quote.high?.[index]);
    const low = Number(quote.low?.[index]);
    const volume = Number(quote.volume?.[index]);
    bars.push({
      open: open > 0 ? open : close,
      high: high > 0 ? high : close,
      low: low > 0 ? low : close,
      close,
      volume: Number.isFinite(volume) && volume > 0 ? volume : 0,
      ranged: high > 0 && low > 0,
      timestamp: new Date(stamps[index] * 1000),
      date: new Date(stamps[index] * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }),
    });
  }
  seriesCache.set(key, { at: Date.now(), bars });
  return bars.map((bar) => ({ ...bar, timestamp: bar.timestamp ? new Date(bar.timestamp) : undefined }));
}

async function readTape(): Promise<TapeRow[]> {
  if (!publicQuotesAllowed()) return [];
  try {
    const response = await fetch(`${backendBase()}/api/v1/tickchart/tape`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const payload = (await response.json().catch(() => null)) as { data?: unknown } | null;
    if (!response.ok || !Array.isArray(payload?.data)) return [];
    const rows: TapeRow[] = [];
    for (const item of payload.data) {
      if (!item || typeof item !== "object") continue;
      const row = item as Record<string, unknown>;
      const symbol = String(row.symbol ?? "").trim().toUpperCase();
      const name = String(row.name ?? symbol);
      if (blocked(symbol, name)) continue;
      const last = Number(row.last_price ?? row.price);
      rows.push({
        symbol,
        name,
        lastPrice: Number.isFinite(last) && last > 0 ? last : null,
        net_flow: Number.isFinite(Number(row.net_flow)) ? Number(row.net_flow) : null,
        institutional_inflow: Number.isFinite(Number(row.institutional_inflow)) ? Number(row.institutional_inflow) : null,
        institutional_outflow: Number.isFinite(Number(row.institutional_outflow)) ? Number(row.institutional_outflow) : null,
        buy_volume: Number.isFinite(Number(row.buy_volume)) ? Number(row.buy_volume) : null,
        sell_volume: Number.isFinite(Number(row.sell_volume)) ? Number(row.sell_volume) : null,
      });
    }
    return rows;
  } catch {
    return [];
  }
}

async function mapPool<T, R>(items: T[], worker: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      out[index] = await worker(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, () => run()));
  return out;
}

function rowRank(row: Record<string, unknown>): [number, number, string] {
  const ready = row.entry_ready || row.exit_ready ? 0 : 1;
  const checks = [...(Array.isArray(row.entry_checks) ? row.entry_checks : []), ...(Array.isArray(row.exit_checks) ? row.exit_checks : [])];
  const met = checks.filter((item) => item && typeof item === "object" && (item as { met?: boolean }).met).length;
  return [ready, -met, String(row.symbol ?? "")];
}

async function buildScan(): Promise<ScanBody> {
  const tape = await readTape();
  const universe =
    tape.length > 0
      ? tape
      : LISTED_COMPANIES.filter((item) => !blocked(item.symbol, item.name)).map((item) => ({
          symbol: item.symbol,
          name: item.name,
          lastPrice: null,
        }));
  const diagnostics = { daily: emptyDiag(), "4h": emptyDiag() };
  const data: Record<string, unknown>[] = [];

  await mapPool(universe, async (company) => {
    try {
      const [daily, hourly] = await Promise.all([yahooChart(company.symbol, "1d", "1y"), yahooChart(company.symbol, "60m", "6mo")]);
      const frames: Array<["daily" | "4h", EngineBar[]]> = [["daily", daily.slice(-260)]];
      const folded = fold4h(hourly);
      if (folded.length) frames.push(["4h", folded]);
      else {
        diagnostics["4h"].missingSeries += 1;
        diagnostics["4h"].missingBars += 1;
      }
      for (const [timeframe, history] of frames) {
        const diag = diagnostics[timeframe];
        if (barsFromHistory(history).length < EMA_PERIOD) {
          diag.missingBars += 1;
          diag.failedSma200 += 1;
          continue;
        }
        if (!indicatorsReady(history)) {
          diag.failedSma200 += 1;
          diag.failedBandOrRsi += 1;
          continue;
        }
        diag.evaluated += 1;
        const reading = evaluateReversal(history, company, timeframe, company.lastPrice ?? history.at(-1)?.close ?? null);
        if (!reading) {
          diag.failedBandOrRsi += 1;
          continue;
        }
        if (reading.liquidity !== "confirmed") diag.failedFlow += 1;
        data.push({ symbol: company.symbol, name: company.name, sector: "", ...reading });
      }
    } catch {
      diagnostics.daily.missingBars += 1;
      diagnostics["4h"].missingSeries += 1;
      diagnostics["4h"].missingBars += 1;
    }
  });

  data.sort((left, right) => {
    const a = rowRank(left);
    const b = rowRank(right);
    return a[0] - b[0] || a[1] - b[1] || a[2].localeCompare(b[2], "en");
  });
  const kept: Record<string, unknown>[] = [];
  for (const timeframe of ["daily", "4h"] as const) {
    const frameRows = data.filter((row) => row.timeframe === timeframe).slice(0, FRAME_CAP);
    diagnostics[timeframe].shown = frameRows.length;
    kept.push(...frameRows);
  }
  return {
    success: true,
    hint: "رادار الانعكاس للإطار اليومي و4 ساعات: بولنجر و RSI و متوسط 200، ولا يكتمل الدخول إلا مع سيولة شرائية مؤكدة غير وهمية. وقف الخسارة تحت أدنى ذيل لشمعة ملامسة الحد السفلي.",
    scanned_at: new Date().toISOString(),
    count: kept.length,
    diagnostics,
    data: kept,
  };
}

export async function GET() {
  if (cached && Date.now() - cached.at < CACHE_MS) return NextResponse.json(cached.body);
  if (!inflight) {
    inflight = buildScan()
      .then((body) => {
        cached = { at: Date.now(), body };
        return body;
      })
      .finally(() => {
        inflight = null;
      });
  }
  try {
    return NextResponse.json(await inflight);
  } catch {
    return NextResponse.json({ success: false, hint: "", scanned_at: "", count: 0, diagnostics: { daily: emptyDiag(), "4h": emptyDiag() }, data: [] }, { status: 502 });
  }
}
