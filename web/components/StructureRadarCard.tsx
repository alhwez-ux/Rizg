"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { useAmdRadar } from "@/hooks/useAmdRadar";
import { useBosQuality } from "@/hooks/useBosQuality";
import { useFvgRadar } from "@/hooks/useFvgRadar";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { canonicalCloseFields, watchQuoteSymbols } from "@/lib/quoteSession";
import { useRisingValleyProbe, useRisingValleys } from "@/hooks/useRisingValleys";
import { useVolumeRetestBars } from "@/hooks/useVolumeRetestBars";
import { readFollowedCompanies } from "@/hooks/useMarketRadarList";
import { lastSuppressedReason } from "@/lib/alertEligibility";
import { mergeAlertLog } from "@/lib/alertLog";
import { isAudioUnlocked, playReadyChime } from "@/lib/audio";
import type { MarketAlert } from "@/lib/notifications";
import type { AmdRow } from "@/lib/amdRadar";
import type { BosRow } from "@/lib/bosQuality";
import type { DailyTurnoverBar } from "@/lib/entryReadyGate";
import type { FvgRow } from "@/lib/fvgRadar";
import { liveStockQuote, type LiveFeedClientSnapshot } from "@/lib/liveFeedQuote";
import { quoteGateHealthy, quoteGateLabel, symbolQuoteGate, type QuoteGate } from "@/lib/quoteGate";
import { isProhibitedStock, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";
import { INTRADAY_WINDOW_LABEL, intradayWindow, type LeaderInterval } from "@/lib/leaderPreset";
import {
  RV3_INSUFFICIENT,
  RV3_LABEL,
  RV3_LOOKUP_LABEL,
  RV3_SHORT,
  risingValleyLookupStatus,
  risingValleyStateLabel,
  risingValleyTooltip,
  type RisingValleySetup,
  type RisingValleyTimeframe,
} from "@/lib/risingValleys";
import { LISTED_COMPANIES, listedNameFor } from "@/lib/listedCompanies";
import { isPostCloseSession, nowRiyadh } from "@/lib/tasiClock";
import { evaluateVolumeRetest, PIVOT_READY_LABEL, pivotStatusLabel, type VolumeRetest } from "@/lib/volumeRetest";

export type StructureChip = "all" | "agree2" | "bullish" | "ready" | "quiet" | "rv3";

const CHIPS: { id: StructureChip; label: string }[] = [
  { id: "all", label: "الكل" },
  { id: "agree2", label: "2/3+" },
  { id: "bullish", label: "صاعد" },
  { id: "ready", label: "جاهز" },
  { id: "quiet", label: "تجميع هادئ" },
  { id: "rv3", label: RV3_SHORT },
];

const QUIET_MAX_CHANGE_PCT = 1;
const READY_COOLDOWN_MS = 5 * 60_000;

function readyAlert(row: StructureRow, now: Date): MarketAlert {
  const pivotOnly = row.pivotReady && !row.structureReady;
  const breakout = row.retest?.breakoutLevel != null ? ` · تأكيد الاختراق ${fmt(row.retest.breakoutLevel)}` : "";
  return {
    id: `structure-ready:${row.symbol}:${now.getTime()}`,
    kind: "opportunity",
    type: "success",
    symbol: row.symbol,
    name: row.name,
    title: pivotOnly ? `رادار السيولة والهيكل · ${PIVOT_READY_LABEL}` : "رادار السيولة والهيكل · جاهز",
    message: pivotOnly
      ? `ارتكاز شمعة الحجم ${fmt(row.retest?.pivot)} · اختبار ${row.retest?.retests}× وثبات فوقه · وقف ${fmt(row.stop)} · هدف ${fmt(row.target)}${breakout}`
      : `دخول آمن: توافق ${row.count}/3 · منطقة ${fmt(row.zoneLow)}–${fmt(row.zoneHigh)} · وقف ${fmt(row.stop)} · هدف ${fmt(row.target)}${breakout}`,
    at: now.toISOString(),
    time: now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Riyadh" }),
    alertPrice: row.price ?? undefined,
    targetPrice: row.target ?? undefined,
    gate: row.gate ?? undefined,
  };
}

type Source = "fvg" | "bos" | "amd";
type SortColumn = "company" | "agreement" | "direction" | "price";
type Sort = { column: SortColumn; dir: "asc" | "desc" };

const AGREEMENT_TONE = ["", "border-zinc-600 text-zinc-300", "border-amber-500/50 text-amber-200", "border-emerald-500/60 text-emerald-200"];

interface StructureRow {
  symbol: string;
  name: string;
  fvg: FvgRow | null;
  bos: BosRow | null;
  amd: AmdRow | null;
  count: number;
  bullish: boolean;
  entry: boolean;
  ready: boolean;
  structureReady: boolean;
  pivotReady: boolean;
  retest: VolumeRetest | null;
  quiet: boolean;
  changePct: number | null;
  volume: number | null;
  trades: number | null;
  price: number | null;
  unsynced: boolean;
  outOfBand: boolean;
  zoneLow: number | null;
  zoneHigh: number | null;
  stop: number | null;
  target: number | null;
  gate: QuoteGate | null;
  rv3: RisingValleySetup | null;
}

function fmt(value: number | null | undefined): string {
  return value != null && Number.isFinite(value) ? value.toFixed(2) : "—";
}

/** Alert de-duplication, not quote quality: one deduped toast must not hold a symbol out of جاهز. */
const ALERT_DEDUPE_REASONS = new Set(["DUPLICATE", "COOLDOWN"]);
const CLOSE_PRINT_MINUTES = 15 * 60 + 20;

/** After 15:30, the bridge's last print of today's session is the final close, not a stale quote. */
function finalClosePrint(receivedAt: string | null, now = new Date()): boolean {
  if (!receivedAt || !isPostCloseSession(now)) return false;
  const at = Date.parse(receivedAt);
  if (!Number.isFinite(at)) return false;
  const printed = nowRiyadh(new Date(at));
  const today = nowRiyadh(now);
  const sameDay = printed.toISOString().slice(0, 10) === today.toISOString().slice(0, 10);
  return sameDay && printed.getUTCHours() * 60 + printed.getUTCMinutes() >= CLOSE_PRINT_MINUTES;
}

function buildRow(
  symbol: string,
  fvg: FvgRow | null,
  bos: BosRow | null,
  amd: AmdRow | null,
  feed: LiveFeedClientSnapshot,
  bars: DailyTurnoverBar[] | undefined,
  rv3: RisingValleySetup | null,
  fallbackName?: string,
  fields: ReturnType<typeof canonicalCloseFields> = canonicalCloseFields(null),
): StructureRow {
  const setup = amd ?? fvg;
  const quote = liveStockQuote(feed.stocks, symbol);
  const unsynced = fields.unsynced || fields.price == null;
  const outOfBand = fields.outOfBand;
  const price = unsynced ? null : fields.price;
  const changePct = unsynced ? null : fields.changePct;
  const retest = bars && bars.length > 0 ? evaluateVolumeRetest(bars, price != null && price > 0 ? price : null) : null;
  const bullish = bos ? bos.direction === "bullish" : setup != null || rv3 != null;
  const local = lastSuppressedReason(symbol);
  const gate = symbolQuoteGate({
    bridge: quote,
    bridgeLive: feed.live || finalClosePrint(feed.receivedAt),
    receivedAt: feed.receivedAt,
    server: amd?.quoteGate ?? fvg?.quoteGate ?? bos?.quoteGate ?? null,
    localReason: local && !ALERT_DEDUPE_REASONS.has(local) ? local : null,
  });
  const entryStatus = amd?.status === "entry" || fvg?.status === "entry";
  const count = Number(fvg != null) + Number(bos != null) + Number(amd != null);
  const gateClean = gate != null && gate.alert_suppressed_reason == null;
  const quoteReady = !unsynced && !outOfBand && price != null && price > 0;
  const bosConfirmed = entryStatus && bos?.direction === "bullish" && count >= 2;
  /** Both setups at a confirmed entry with a valid stop may stand in for a pending BOS, never against a bearish one or a red tape. */
  const dualEntry =
    fvg?.status === "entry" && amd?.status === "entry" && bos?.direction !== "bearish" && changePct != null && changePct >= 0;
  const structureReady = quoteReady && gateClean && (bosConfirmed || dualEntry);
  /** High-volume breakout high retested 1–2 times and held, never against a bearish BOS. */
  const pivotReady = quoteReady && gateClean && retest?.status === "confirmed" && bos?.direction !== "bearish";
  const ready = structureReady || pivotReady;
  const baseStop = amd?.stop ?? fvg?.stop ?? null;
  const pivotStop = pivotReady && retest && price != null && retest.stop < price ? retest.stop : null;
  const stop = pivotStop != null && (baseStop == null || pivotStop > baseStop) ? pivotStop : baseStop;
  const target = amd?.target ?? fvg?.target ?? retest?.breakoutLevel ?? retest?.target ?? null;
  const quiet =
    quoteReady &&
    !ready &&
    setup != null &&
    bos?.direction !== "bearish" &&
    changePct != null &&
    Math.abs(changePct) <= QUIET_MAX_CHANGE_PCT &&
    gate != null &&
    gate.alert_suppressed_reason == null;
  return {
    symbol,
    name: amd?.name ?? fvg?.name ?? bos?.name ?? fallbackName ?? quote?.name ?? symbol,
    fvg,
    bos,
    amd,
    count,
    bullish,
    entry: entryStatus,
    ready,
    structureReady,
    pivotReady,
    retest,
    quiet,
    changePct,
    volume: quote?.volume ?? null,
    trades: quote?.trades ?? null,
    price,
    unsynced,
    outOfBand,
    zoneLow: setup?.fvgLow ?? null,
    zoneHigh: setup?.fvgHigh ?? null,
    stop,
    target,
    gate,
    rv3,
  };
}

function directionLabel(row: StructureRow): string {
  if (row.bos) return row.bos.direction === "bullish" ? "صاعد · BOS بعد Sweep" : "هابط · BOS بعد Sweep";
  return row.bullish ? "صاعد · بانتظار BOS" : "—";
}

function structuralGaps(row: StructureRow): string[] {
  const missing: string[] = [];
  if (!row.entry) missing.push("بانتظار الابتلاع");
  if (row.bos?.direction !== "bullish") missing.push("بانتظار BOS صاعد");
  if (row.count < 2) missing.push(`توافق ${row.count}/3`);
  return missing;
}

function resolveLookupSymbol(query: string): string | null {
  const raw = query.trim();
  if (!raw) return null;
  if (/^\d{4}$/.test(raw) && listedNameFor(raw)) return raw;
  const needle = raw.replace(/\s+/g, "");
  const exact = LISTED_COMPANIES.find((item) => item.symbol === raw || item.name.replace(/\s+/g, "") === needle);
  if (exact) return exact.symbol;
  const hits = LISTED_COMPANIES.filter((item) => item.symbol.startsWith(raw) || item.name.includes(raw));
  return hits.length === 1 ? hits[0].symbol : null;
}

function rv3GateReason(symbol: string, filter: ShariahFilter, gate: QuoteGate | null): string | null {
  if (!passesShariahFilter(symbol, filter)) {
    if (isProhibitedStock(symbol)) return "استبعاد بوابة الشريعة · قائمة د. العصيمي 2026-10-26: غير متوافق";
    if (filter === "pure") return "استبعاد وضع النقية فقط";
    return "استبعاد بوابة الشريعة";
  }
  if (gate?.alert_suppressed_reason) return `استبعاد quote_gate: ${gate.alert_suppressed_reason}`;
  return null;
}

function missingConditions(row: StructureRow): string[] {
  const missing = structuralGaps(row);
  if (!row.gate) missing.push("quote_gate");
  else if (row.gate.alert_suppressed_reason) missing.push(`quote_gate: ${row.gate.alert_suppressed_reason}`);
  return missing;
}

/** صاعد مع BOS أولاً، ثم صاعد بانتظار BOS، ثم بلا اتجاه، ثم هابط. */
function directionRank(row: StructureRow): number {
  if (row.bos?.direction === "bullish") return 3;
  if (row.bullish) return 2;
  if (row.bos?.direction === "bearish") return 0;
  return 1;
}

function compareRows(a: StructureRow, b: StructureRow, sort: Sort | null): number {
  if (!sort) return b.count - a.count || Number(b.ready) - Number(a.ready) || a.symbol.localeCompare(b.symbol);
  const sign = sort.dir === "asc" ? 1 : -1;
  if (sort.column === "company") return sign * a.symbol.localeCompare(b.symbol);
  if (sort.column === "agreement") return sign * (a.count - b.count) || a.symbol.localeCompare(b.symbol);
  if (sort.column === "direction") return sign * (directionRank(a) - directionRank(b)) || a.symbol.localeCompare(b.symbol);
  return sign * ((a.price ?? -1) - (b.price ?? -1));
}

export function StructureRadarCard({
  shariahFilter = "all",
  initialChip = "all",
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  initialChip?: StructureChip;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const [chip, setChip] = useState<StructureChip>(initialChip);
  const [sort, setSort] = useState<Sort | null>(null);
  const [showWatch, setShowWatch] = useState(false);
  const [rv3Timeframe, setRv3Timeframe] = useState<RisingValleyTimeframe>("daily");
  const [rv3Interval, setRv3Interval] = useState<LeaderInterval>("15m");
  const [rv3Query, setRv3Query] = useState("");
  const [rv3Lookup, setRv3Lookup] = useState<string | null>(null);
  const [rv3LookupError, setRv3LookupError] = useState<string | null>(null);
  const [followed, setFollowed] = useState(() => (typeof window === "undefined" ? [] : readFollowedCompanies()));
  const feed = useLiveFeedQuotes();
  const quoteSession = useQuoteSession();
  const fvg = useFvgRadar(true);
  const bos = useBosQuality(true);
  const amd = useAmdRadar(true);
  const loading = fvg.loading || bos.loading || amd.loading;
  const error = fvg.error ?? bos.error ?? amd.error;
  const signalWindow = intradayWindow();
  const allowRv3Confirm = rv3Timeframe === "daily" || signalWindow === "active";

  useEffect(() => {
    setFollowed(readFollowedCompanies());
  }, []);

  const maps = useMemo(() => {
    const pick = <T extends { symbol: string }>(rows: T[]) => {
      const map = new Map<string, T>();
      for (const row of rows) if (passesShariahFilter(row.symbol, shariahFilter) && !map.has(row.symbol)) map.set(row.symbol, row);
      return map;
    };
    return { fvg: pick(fvg.rows), bos: pick(bos.rows), amd: pick(amd.rows) };
  }, [fvg.rows, bos.rows, amd.rows, shariahFilter]);

  const retestKey = useMemo(
    () =>
      [...new Set([...maps.fvg.keys(), ...maps.amd.keys(), ...maps.bos.keys()])]
        .filter((symbol) => maps.bos.get(symbol)?.direction !== "bearish")
        .sort()
        .join(","),
    [maps],
  );
  const { bars: retestBars, settled: retestSettled } = useVolumeRetestBars(retestKey);

  const followedNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const company of followed) {
      if (passesShariahFilter(company.symbol, shariahFilter)) names.set(company.symbol, company.symbolName);
    }
    return names;
  }, [followed, shariahFilter]);

  const rv3Key = useMemo(
    () =>
      [...new Set([...maps.fvg.keys(), ...maps.bos.keys(), ...maps.amd.keys(), ...followedNames.keys()])]
        .filter((symbol) => passesShariahFilter(symbol, shariahFilter))
        .sort()
        .slice(0, 60)
        .join(","),
    [maps, followedNames, shariahFilter],
  );
  const rv3Book = useRisingValleys(rv3Key, rv3Timeframe, rv3Interval, allowRv3Confirm);
  const rv3Symbol = rv3Lookup ?? "";
  const rv3Probe = useRisingValleyProbe(rv3Symbol, rv3Timeframe, rv3Interval, allowRv3Confirm, chip === "rv3" && /^\d{4}$/.test(rv3Symbol));

  const allRows = useMemo(() => {
    const symbols = new Set([...maps.fvg.keys(), ...maps.bos.keys(), ...maps.amd.keys(), ...rv3Book.setups.keys()]);
    return [...symbols].map((symbol) =>
      buildRow(
        symbol,
        maps.fvg.get(symbol) ?? null,
        maps.bos.get(symbol) ?? null,
        maps.amd.get(symbol) ?? null,
        feed,
        retestBars.get(symbol),
        rv3Book.setups.get(symbol) ?? null,
        followedNames.get(symbol),
        canonicalCloseFields(quoteSession.quoteMap.get(symbol)),
      ),
    );
  }, [maps, feed, quoteSession, retestBars, rv3Book.setups, followedNames]);
  useEffect(() => {
    watchQuoteSymbols(allRows.map((row) => row.symbol));
  }, [allRows]);

  const prevReady = useRef(new Map<string, boolean>());
  const readyFiredAt = useRef(new Map<string, number>());
  useEffect(() => {
    if (loading || !retestSettled) return;
    const now = new Date();
    const fresh: StructureRow[] = [];
    for (const row of allRows) {
      const prior = prevReady.current.get(row.symbol);
      prevReady.current.set(row.symbol, row.ready);
      if (prior !== false || !row.ready) continue;
      const last = readyFiredAt.current.get(row.symbol) ?? 0;
      if (now.getTime() - last < READY_COOLDOWN_MS) continue;
      readyFiredAt.current.set(row.symbol, now.getTime());
      fresh.push(row);
    }
    if (fresh.length === 0) return;
    mergeAlertLog(fresh.map((row) => readyAlert(row, now)));
    const muted = window.localStorage.getItem("rizg-sound-muted") === "1";
    if (!muted && isAudioUnlocked() && document.visibilityState === "visible") playReadyChime();
  }, [allRows, loading, retestSettled]);

  const sourceCounts = useMemo(
    () => ({
      fvg: allRows.filter((row) => row.fvg).length,
      bos: allRows.filter((row) => row.bos).length,
      amd: allRows.filter((row) => row.amd).length,
    }),
    [allRows],
  );

  const filtered = useMemo(
    () =>
      allRows
        .filter((row) => {
          if (chip === "agree2") return row.count >= 2;
          if (chip === "bullish") return row.bullish;
          if (chip === "ready") return row.ready;
          if (chip === "quiet") return row.quiet;
          if (chip === "rv3") return row.rv3 != null;
          return true;
        })
        .sort((a, b) => compareRows(a, b, sort)),
    [allRows, chip, sort],
  );
  const safeRows = filtered.filter((row) => row.ready);
  const watchRows = filtered.filter((row) => !row.ready);
  if (!sort) watchRows.sort((a, b) => Number(b.bullish) - Number(a.bullish));
  const probeGate = useMemo(() => {
    if (!/^\d{4}$/.test(rv3Symbol)) return null;
    const quote = liveStockQuote(feed.stocks, rv3Symbol);
    const local = lastSuppressedReason(rv3Symbol);
    return symbolQuoteGate({
      bridge: quote,
      bridgeLive: feed.live || finalClosePrint(feed.receivedAt),
      receivedAt: feed.receivedAt,
      server: null,
      localReason: local && !ALERT_DEDUPE_REASONS.has(local) ? local : null,
    });
  }, [rv3Symbol, feed]);
  const rv3Visible = filtered;
  const rv3Diag = (() => {
    if (chip !== "rv3" || !rv3Lookup) return null;
    const gate = rv3GateReason(rv3Lookup, shariahFilter, probeGate);
    const diagnosis = rv3Probe.diagnosis ?? rv3Book.diagnoses.get(rv3Lookup) ?? null;
    const exclusion = gate
      ?? (probeGate?.alert_suppressed_reason ? `استبعاد quote_gate: ${probeGate.alert_suppressed_reason}` : null)
      ?? (probeGate && !quoteGateHealthy(probeGate) ? `استبعاد quote_gate: ${quoteGateLabel(probeGate)}` : null);
    const setup = diagnosis?.setup ?? null;
    const techStatus = risingValleyLookupStatus(setup, !setup);
    const reason = exclusion ?? diagnosis?.reason ?? (rv3Probe.settled ? "غير مكتمل" : "جارٍ الفحص…");
    const source = rv3Probe.source || rv3Book.sourceNote;
    return {
      techStatus,
      exclusion,
      reason,
      setup,
      source,
      title: [
        `${listedNameFor(rv3Lookup) || rv3Lookup} · ${techStatus}`,
        exclusion ?? reason,
        setup ? risingValleyTooltip(setup, source) : "",
        source ? `المصدر: ${source}` : "",
      ]
        .filter(Boolean)
        .join(" — "),
    };
  })();
  const closest =
    safeRows.length === 0
      ? allRows
          .filter((row) => row.bullish && !row.ready && row.count >= 2 && (row.fvg != null || row.amd != null))
          .map((row) => ({ row, gaps: structuralGaps(row).length, missing: missingConditions(row) }))
          .sort((a, b) => b.row.count - a.row.count || a.gaps - b.gaps || a.row.symbol.localeCompare(b.row.symbol))[0] ?? null
      : null;

  const toggleSort = (column: SortColumn) =>
    setSort((prev) => (prev?.column !== column ? { column, dir: "desc" } : prev.dir === "desc" ? { column, dir: "asc" } : null));

  const header = (column: SortColumn, label: string) => {
    const active = sort?.column === column ? sort.dir : null;
    return (
      <th aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"} className="px-2 py-2 font-semibold">
        <button type="button" onClick={() => toggleSort(column)} className="inline-flex items-center gap-1 hover:text-zinc-100">
          {label}
          <span className="text-[10px] text-zinc-500">{active === "asc" ? "▲" : active === "desc" ? "▼" : "↕"}</span>
        </button>
      </th>
    );
  };

  const renderTable = (rows: StructureRow[]) =>
    rows.length > 0 ? (
      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[640px] text-right text-xs">
          <thead className="border-b border-zinc-800 text-zinc-400">
            <tr>
              {header("company", "الشركة / الرمز")}
              {header("agreement", "التوافق")}
              {header("direction", "الاتجاه")}
              {header("price", "الحالي / منطقة الدخول")}
              <th className="px-2 py-2 font-semibold">الوقف / الهدف 1</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.symbol}
                onClick={() => onOpenSymbol?.({ symbol: row.symbol, name: row.name })}
                className={`cursor-pointer border-b border-zinc-800/60 hover:bg-zinc-800/40 ${row.bullish ? "" : "opacity-70"}`}
              >
                <td className="px-2 py-2">
                  <span className="flex items-center gap-2">
                    <span
                      title={row.gate ? quoteGateLabel(row.gate) : "—"}
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        !row.gate ? "bg-zinc-600" : quoteGateHealthy(row.gate) ? "bg-emerald-400" : row.gate.alert_suppressed_reason ? "bg-rose-400" : "bg-amber-400"
                      }`}
                    />
                    <span className="inline-flex items-center text-zinc-100">
                      {shortCompanyName(row.name)}
                      <PureCrescent symbol={row.symbol} />
                      <LossFlag symbol={row.symbol} />
                    </span>
                    <span className="font-mono tabular-nums text-zinc-400">{row.symbol}</span>
                    {row.rv3 ? (
                      <span
                        title={risingValleyTooltip(row.rv3, rv3Book.sourceNote)}
                        className={`rounded border px-1 text-[10px] font-semibold ${
                          row.rv3.state === "confirmed" ? "border-emerald-500/50 text-emerald-200" : "border-amber-500/50 text-amber-200"
                        }`}
                      >
                        {RV3_SHORT} · {risingValleyStateLabel(row.rv3.state)}
                      </span>
                    ) : null}
                  </span>
                </td>
                <td className="px-2 py-2">
                  <span className="flex flex-wrap items-center gap-1">
                    {(["fvg", "bos", "amd"] as Source[]).map((source) => {
                      const tone = !row[source]
                        ? "text-zinc-600"
                        : source === "bos" && row.bos?.direction === "bearish"
                          ? "bg-rose-500/20 text-rose-200"
                          : "bg-sky-500/20 text-sky-100";
                      return (
                        <span key={source} className={`rounded px-1 font-mono text-[10px] ${tone}`}>
                          {source === "bos" && row.bos ? (row.bos.direction === "bullish" ? "BOS↑" : "BOS↓") : source.toUpperCase()}
                        </span>
                      );
                    })}
                    <span className={`rounded border px-1 font-mono tabular-nums ${AGREEMENT_TONE[row.count]}`}>{row.count}/3</span>
                  </span>
                </td>
                <td className={`px-2 py-2 ${row.bullish ? "text-emerald-300" : "text-rose-300"}`}>
                  {directionLabel(row)}
                  {row.retest ? (
                    <span
                      title={`شمعة حجم RVOL ${row.retest.rvol}× · قمتها ارتكاز دعم · اختبارات ${row.retest.retests}`}
                      className={`mt-0.5 block text-[10px] ${row.pivotReady ? "font-semibold text-emerald-200" : "text-zinc-400"}`}
                    >
                      {row.pivotReady ? PIVOT_READY_LABEL : pivotStatusLabel(row.retest.status)} ·{" "}
                      <span className="font-mono tabular-nums">{fmt(row.retest.pivot)}</span>
                      {row.retest.retests > 0 ? <span className="font-mono tabular-nums"> ×{row.retest.retests}</span> : null}
                    </span>
                  ) : null}
                </td>
                <td className="px-2 py-2 font-mono tabular-nums">
                  {row.unsynced || row.price == null ? "—" : fmt(row.price)}
                  {row.unsynced ? <span className="ms-1 text-[10px] font-bold text-amber-200">غير متزامن</span> : null}
                  {!row.unsynced && row.outOfBand ? <span className="ms-1 text-[10px] font-bold text-amber-200">خارج نطاق ±10%</span> : null}
                  <span className="text-zinc-500"> / </span>
                  {row.zoneLow != null ? `${fmt(row.zoneLow)}–${fmt(row.zoneHigh)}` : "—"}
                </td>
                <td className="px-2 py-2 font-mono tabular-nums">
                  <span className="text-rose-300">{fmt(row.stop)}</span>
                  <span className="text-zinc-500"> / </span>
                  <span className="text-emerald-300">{fmt(row.target)}</span>
                  {row.retest?.breakoutLevel != null ? (
                    <span className="mt-0.5 block text-[10px] text-sky-200">
                      تأكيد الاختراق {fmt(row.retest.breakoutLevel)}
                      {row.retest.target != null ? <span className="text-zinc-400"> ← هدف هيكلي {fmt(row.retest.target)}</span> : null}
                    </span>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    ) : null;

  return (
    <div data-structure-radar className="flex min-w-0 max-w-full flex-col gap-4">
      <section className="rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-zinc-100 shadow-glow sm:p-6">
        <h2 className="text-center text-xl font-bold text-zinc-50">رادار السيولة والهيكل</h2>
        <div className="mt-2 flex flex-wrap justify-center gap-2 text-[11px] text-zinc-400">
          {(["fvg", "bos", "amd"] as Source[])
            .filter((source) => source !== "amd" || sourceCounts.amd > 0)
            .map((source) => (
              <span key={source} className="rounded border border-zinc-700 px-2 py-0.5 font-mono">
                {source.toUpperCase()} {sourceCounts[source]}
              </span>
            ))}
        </div>
        <div role="tablist" className="mt-3 flex flex-wrap justify-center gap-2">
          {CHIPS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={chip === item.id}
              title={item.id === "rv3" ? RV3_LABEL : undefined}
              onClick={() => setChip(item.id)}
              className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                chip === item.id ? "border-sky-400 bg-sky-500/20 text-sky-100" : "border-zinc-700 text-zinc-400 hover:border-zinc-500"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[11px]">
          <span className="inline-flex overflow-hidden rounded-full border border-zinc-700 font-bold">
            {(["daily", "intraday"] as RisingValleyTimeframe[]).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={rv3Timeframe === item}
                title={
                  item === "intraday" && rv3Book.insufficient
                    ? RV3_INSUFFICIENT
                    : item === "daily"
                      ? "شموع يومية · تيكرتشارت ثم ياهو .SR عند النقص"
                      : INTRADAY_WINDOW_LABEL[signalWindow]
                }
                onClick={() => setRv3Timeframe(item)}
                className={`px-2 py-1 ${rv3Timeframe === item ? "bg-sky-500/20 text-sky-50" : "text-zinc-400"}`}
              >
                {item === "daily" ? "يومي" : "لحظي"}
              </button>
            ))}
          </span>
          {rv3Timeframe === "intraday" ? (
            <span className="inline-flex overflow-hidden rounded-full border border-zinc-700 font-mono font-bold">
              {(["15m", "30m"] as LeaderInterval[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={rv3Interval === item}
                  onClick={() => setRv3Interval(item)}
                  className={`px-2 py-1 ${rv3Interval === item ? "bg-cyan-500/20 text-cyan-50" : "text-zinc-400"}`}
                >
                  {item}
                </button>
              ))}
            </span>
          ) : null}
          {rv3Timeframe === "intraday" && rv3Book.insufficient ? (
            <span title={RV3_INSUFFICIENT} className="rounded border border-amber-500/50 px-1.5 text-amber-200">
              {RV3_INSUFFICIENT}
            </span>
          ) : null}
          {chip === "rv3" ? (
            <form
              className="flex flex-wrap items-center justify-center gap-1"
              onSubmit={(event) => {
                event.preventDefault();
                const symbol = resolveLookupSymbol(rv3Query);
                if (!symbol) {
                  setRv3Lookup(null);
                  setRv3LookupError("اختر رمز تاسي أو اسم الشركة");
                  return;
                }
                setRv3LookupError(null);
                setRv3Lookup(symbol);
              }}
            >
              <input
                value={rv3Query}
                onChange={(event) => setRv3Query(event.target.value)}
                placeholder="رمز أو اسم السهم"
                aria-label="فحص سهم 3RV"
                list="rv3-tasi-symbols"
                className="w-40 rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1 text-center text-[11px] text-zinc-100"
              />
              <datalist id="rv3-tasi-symbols">
                {LISTED_COMPANIES.filter((item) => /^\d{4}$/.test(item.symbol)).map((item) => (
                  <option key={item.symbol} value={item.symbol}>
                    {item.name}
                  </option>
                ))}
              </datalist>
              <button type="submit" className="rounded-full border border-sky-500/40 bg-sky-500/10 px-3 py-1 text-[11px] font-semibold text-sky-100">
                {RV3_LOOKUP_LABEL}
              </button>
            </form>
          ) : null}
        </div>

        {error && allRows.length === 0 ? <p className="mt-4 text-center text-sm text-rose-300">{error}</p> : null}
        {loading && allRows.length === 0 ? <p className="mt-4 text-center text-sm text-zinc-400">جارٍ الفحص…</p> : null}
        {chip === "rv3" ? (
          <>
            <h3 className="mt-4 flex items-center gap-2 text-sm font-semibold text-sky-200">
              {RV3_LABEL} ({rv3Visible.length})
              <span className="rounded border border-amber-500/50 px-1.5 text-[10px] text-amber-200">مستقل عن الدخول الآمن</span>
            </h3>
            {rv3LookupError ? <p className="mt-2 text-center text-xs text-amber-200">{rv3LookupError}</p> : null}
            {rv3Diag && rv3Lookup ? (
              <div data-rv3-lookup title={rv3Diag.title} className="mt-2 rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-2 text-xs text-zinc-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 font-semibold">
                    {listedNameFor(rv3Lookup) || rv3Lookup}{" "}
                    <span className="font-mono tabular-nums text-zinc-400">{rv3Lookup}</span>
                  </p>
                  <div className="flex flex-wrap items-center gap-1">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                        rv3Diag.techStatus === "مكتمل"
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-100"
                          : rv3Diag.techStatus === "تهيؤ"
                            ? "border-amber-500/50 bg-amber-500/15 text-amber-100"
                            : "border-zinc-600 bg-zinc-800 text-zinc-300"
                      }`}
                    >
                      {rv3Diag.techStatus}
                    </span>
                    {rv3Diag.exclusion ? (
                      <span className="rounded-full border border-rose-500/50 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-100">
                        مستبعد
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-4 gap-1">
                  {(
                    [
                      ["الوقف L3", rv3Diag.setup?.stop, "text-rose-300"],
                      ["العنق", rv3Diag.setup?.neckline, "text-sky-200"],
                      ["T1", rv3Diag.setup?.t1, "text-emerald-300"],
                      ["T2", rv3Diag.setup?.t2, "text-emerald-200"],
                    ] as const
                  ).map(([label, value, tone]) => (
                    <div key={label} className="rounded-lg border border-zinc-800 px-1.5 py-1 text-center">
                      <p className="text-[10px] text-zinc-500">{label}</p>
                      <p dir="ltr" className={`font-mono text-[11px] font-bold tabular-nums ${tone}`}>
                        {value != null ? value.toFixed(2) : "—"}
                      </p>
                    </div>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
                  <span className="rounded-full border border-zinc-700 px-2 py-0.5">المصدر: {rv3Diag.source || "—"}</span>
                  {rv3Diag.exclusion ? <span className="text-rose-200">{rv3Diag.exclusion}</span> : null}
                  <button
                    type="button"
                    aria-label="إغلاق فحص السهم"
                    onClick={() => setRv3Lookup(null)}
                    className="rounded-full border border-zinc-700 px-2 py-0.5 text-zinc-300 hover:border-zinc-500"
                  >
                    إغلاق
                  </button>
                </div>
              </div>
            ) : null}
            <p className="mt-2 text-xs text-zinc-400">
              تهيؤ قبل إغلاق خط العنق. اختراق مؤكد يحتاج إغلاقاً فوق العنق مع تأكيد الحجم. الوقف الهيكلي تحت L3 والهدفان T1/T2 في التلميح. لا تنتقل إلى الدخول الآمن قبل التأكيد.
            </p>
            {rv3Timeframe === "intraday" ? (
              <p className="mt-1 text-[11px] text-zinc-500">{INTRADAY_WINDOW_LABEL[signalWindow]} · 09:30–10:00 تجهيز · 10:00–10:15 تذبذب افتتاح · 10:15–15:00 التأكيد مفعّل</p>
            ) : null}
            {!rv3Book.settled ? <p className="mt-2 text-center text-sm text-zinc-400">جارٍ قراءة القيعان…</p> : null}
            {rv3Book.settled && rv3Book.insufficient ? (
              <p title={RV3_INSUFFICIENT} className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-center text-sm text-amber-100">
                {RV3_INSUFFICIENT}
              </p>
            ) : null}
            {rv3Book.settled && !rv3Book.insufficient && rv3Visible.length === 0 ? (
              <p className="mt-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 text-center text-sm text-zinc-400">لا يوجد نموذج قيعان صاعدة ثلاث الآن.</p>
            ) : null}
            {renderTable(rv3Visible)}
          </>
        ) : chip === "quiet" ? (
          <>
            <h3 className="mt-4 flex items-center gap-2 text-sm font-semibold text-sky-200">
              تجميع هادئ ({filtered.length})
              <span className="rounded border border-amber-500/50 px-1.5 text-[10px] text-amber-200">مراقبة فقط</span>
            </h3>
            <p className="mt-2 text-xs text-zinc-400">
              تغيّر سعري ضمن ±{QUIET_MAX_CHANGE_PCT}% مع جاهزية هيكلية مبكرة (FVG وبدون BOS هابط). ليست تنبيه دخول ولا تنتقل إلى الدخول الآمن.
            </p>
            {!loading && filtered.length === 0 ? (
              <p className="mt-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 text-center text-sm text-zinc-400">لا توجد أسهم بتجميع هادئ الآن.</p>
            ) : null}
            {renderTable(filtered)}
            {filtered.length > 0 ? (
              <ul className="mt-2 space-y-1 text-[11px] text-zinc-500">
                {filtered.map((row) => (
                  <li key={row.symbol}>
                    <span className="font-mono tabular-nums">{row.symbol}</span> · ملاحظة تحقق: التغير{" "}
                    <span className="font-mono tabular-nums">{row.unsynced || row.changePct == null ? "—" : `${fmt(row.changePct)}%`}</span> · الحجم{" "}
                    <span className="font-mono tabular-nums">{row.volume?.toLocaleString("en-US") ?? "—"}</span> · الصفقات{" "}
                    <span className="font-mono tabular-nums">{row.trades?.toLocaleString("en-US") ?? "—"}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <>
        <h3 className="mt-4 text-sm font-semibold text-emerald-200">الدخول الآمن ({safeRows.length})</h3>
        {!loading && safeRows.length === 0 ? (
          <p className="mt-2 rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 text-center text-sm text-zinc-400">
            لا يوجد سهم يحقق شروط الدخول الآمن الآن: دخول مؤكد + (BOS صاعد بعد Sweep وتوافق 2/3، أو دخول FVG وAMD معاً بلا BOS هابط وتغير غير سالب، أو ارتكاز شمعة حجم مُختبَر 1–2 مرة مع ثبات فوقه) + بوابة السعر والتنبيه سليمة.
            {closest ? (
              <span className="mt-2 block text-xs text-zinc-300">
                أقرب سهم للتأهل — هيكلياً فقط، بانتظار تأكيد السعر والحجم اللحظي (ليس اختياراً لحظياً ولا تنبيه دخول):{" "}
                <span className="font-mono tabular-nums">{closest.row.symbol}</span> {shortCompanyName(closest.row.name)} ·{" "}
                <span className="font-mono tabular-nums">{closest.row.count}/3</span> ·{" "}
                <span className="text-amber-200">{closest.missing.join(" + ")}</span>
              </span>
            ) : null}
          </p>
        ) : null}
        {renderTable(safeRows)}

        {watchRows.length > 0 ? (
          <div className="mt-3 text-center">
            <button
              type="button"
              aria-expanded={showWatch}
              onClick={() => setShowWatch((prev) => !prev)}
              className="rounded-full border border-zinc-700 px-3 py-1 text-xs text-zinc-400 hover:border-zinc-500"
            >
              {showWatch ? "إخفاء الأسهم تحت المراقبة" : `عرض بقية الأسهم تحت المراقبة (${watchRows.length})`}
            </button>
          </div>
        ) : null}
        {showWatch ? renderTable(watchRows) : null}
          </>
        )}
      </section>
    </div>
  );
}
