"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import { DataCompletenessBadge } from "@/components/DataCompletenessBadge";
import { GuidanceBadge } from "@/components/GuidanceBadge";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { followedGuidance, GUIDANCE_CAUTIOUS_EXIT, GUIDANCE_FULL_EXIT, GUIDANCE_WATCH } from "@/lib/followedGuidance";
import { useConfirmedReading } from "@/lib/readingHold";
import {
  compareFollowedMetrics,
  nextFollowedSort,
  type FollowedSort,
  type FollowedSortColumn,
  type FollowedSortMetrics,
} from "@/lib/followedSort";
import { gradeBadgeClass } from "@/components/GradeBadge";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useHeldReport } from "@/hooks/useHeldReport";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { useLiveRadar } from "@/hooks/useLiveRadar";
import { clearRadarShownPrice, publishRadarShownPrice } from "@/hooks/useTapeLastPrices";
import { lastSuppressedReason } from "@/lib/alertEligibility";
import { liveStockQuote } from "@/lib/liveFeedQuote";
import { canonicalCloseFields, quoteDisplayReady, quoteLinkAttrs, quoteMapBridge, watchQuoteSymbols, type CanonicalQuote } from "@/lib/quoteSession";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";
import { quoteGateHealthy, quoteGateLabel, symbolQuoteGate } from "@/lib/quoteGate";
import { ar } from "@/lib/ar";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import { sectorRankForSymbol } from "@/lib/sectorOrder";
import { shortCompanyName } from "@/lib/shortCompanyName";
import { readFiredSurges, SURGE_EVENT } from "@/lib/surgeSession";
import { formatPercent, formatPrice } from "@/lib/liquidity";
import { outsideDailyBand } from "@/lib/canonicalScreenQuote";
import { fallbackExitForQuote, LIQUIDITY_EXIT_CRITICAL } from "@/lib/liquidityExitFallback";
import { PriceZoneFilterChips, PriceZoneHint } from "@/components/PriceZoneHint";
import {
  matchesPriceZoneFilter,
  readPriceZone,
  resistanceLevel,
  supportLevel,
  type PriceZoneFilter,
  type PriceZoneReading,
} from "@/lib/priceZone";
import type { LiveRadarReport } from "@/lib/liveRadar";
import { fetchRankingMatrix } from "@/lib/rankingMatrix";
import { classifyRankingRows, type FinancialGrade } from "@/lib/rankingGrade";
import { ICHIMOKU_SOURCE_TICKCHART, ichimokuDashTitle, useIchimokuFallback } from "@/hooks/useIchimokuFallback";
import { FOLLOWED_SOURCE, storeAnotherLot } from "@/lib/paperPortfolio";
import { isTasiLiveSession } from "@/lib/tasiClock";

export interface FollowedCompany {
  symbol: string;
  symbolName: string;
  nameLocked?: boolean;
}

const CELL = "px-1 py-1.5 text-center align-middle text-[12px]";
const NUM = `${CELL} whitespace-nowrap`;
const GRID_KEY = "rizg-followed-grid";

function useGridLines(): [boolean, () => void] {
  const [shown, setShown] = useState(true);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(GRID_KEY) === "0") setShown(false);
    } catch {
      /* the choice stays on for this visit */
    }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(GRID_KEY, shown ? "1" : "0");
    } catch {
      /* the choice stays for this visit */
    }
  }, [ready, shown]);
  return [shown, () => setShown((value) => !value)];
}

function money(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return ar.missingFromSource;
  return formatPrice(value);
}

const heldOpens = new Map<string, { day: string; value: number }>();
const heldHighs = new Map<string, number>();
const heldLows = new Map<string, number>();

function positivePrice(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function shownOpen(symbol: string, report: LiveRadarReport | null): number | null {
  const live = positivePrice(report?.session_open);
  const book = positivePrice(report?.book_open);
  const next = live ?? book;
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" });
  if (next != null) heldOpens.set(symbol, { day, value: next });
  const held = heldOpens.get(symbol);
  return next ?? (held?.day === day ? held.value : null);
}

const RANGE_BAND = 0.1;

function inSessionBand(value: number | null, price: number | null): number | null {
  if (value == null) return null;
  if (price == null) return value;
  if (value > price * (1 + RANGE_BAND) || value < price * (1 - RANGE_BAND)) return null;
  return value;
}

function shownExtreme(
  symbol: string,
  candidates: Array<number | null>,
  price: number | null,
  held: Map<string, number>,
  pick: "high" | "low",
): number | null {
  const accepted = candidates
    .map((value) => inSessionBand(value, price))
    .filter((value): value is number => value != null);
  const next = accepted.length ? (pick === "high" ? Math.max(...accepted) : Math.min(...accepted)) : null;
  const previous = inSessionBand(held.get(symbol) ?? null, price);
  const value =
    next == null ? previous : previous == null ? next : pick === "high" ? Math.max(next, previous) : Math.min(next, previous);
  if (value == null) {
    held.delete(symbol);
    return null;
  }
  held.set(symbol, value);
  return value;
}

function finitePercent(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) ? value : null;
}

function IchimokuMark({ trend, note, fallback = false }: { trend: "up" | "range" | "down" | null; note?: string; fallback?: boolean }) {
  const mark =
    trend === "up"
      ? { dot: "bg-[#22c55e]", label: "صاعد", tone: "followed-up" }
      : trend === "down"
        ? { dot: "bg-[#ef4444]", label: "هابط", tone: "followed-down" }
        : trend === "range"
          ? { dot: "bg-orange-400", label: "تذبذب", tone: "text-orange-300" }
          : null;
  if (!mark) {
    return note ? (
      <span title={note} aria-label={note} className="cursor-help border-b border-dotted border-zinc-500 text-zinc-400">
        —
      </span>
    ) : (
      <>—</>
    );
  }
  return (
    <span title={note} data-ichimoku-source={fallback ? "yahoo" : "tickerchart"} className="inline-flex items-center justify-center gap-1.5">
      <span aria-hidden className={`ichimoku-dot relative inline-block h-3 w-3 shrink-0 rounded-full ${mark.dot}`}>
        {fallback ? <span className="absolute -end-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-amber-300 ring-1 ring-zinc-950" /> : null}
      </span>
      <span className={`font-bold ${mark.tone}`}>{mark.label}</span>
    </span>
  );
}

function TrendArrow({ trend }: { trend: "up" | "down" | "range" }) {
  if (trend === "up") {
    return (
      <span data-trend="up" role="img" aria-label="صاعد" className="text-[20px] font-black leading-none followed-up">
        ↑
      </span>
    );
  }
  if (trend === "down") {
    return (
      <span data-trend="down" role="img" aria-label="هابط" className="text-[20px] font-black leading-none followed-down">
        ↓
      </span>
    );
  }
  return <span data-trend="range" role="img" aria-label="تذبذب" className="inline-block h-3.5 w-3.5 rounded-full bg-orange-500" />;
}

function quoteStamp(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const moment = new Date(value);
  if (Number.isNaN(moment.getTime())) return undefined;
  const stamp = moment.toLocaleString("en-GB", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
  return `${ar.quoteAsOf} ${stamp}`;
}

function percentTone(value: number | null | undefined): "up" | "down" | "flat" {
  if (value == null || !Number.isFinite(value) || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

function toneClass(tone: "up" | "down" | "flat" | "mixed" | "none"): string {
  if (tone === "up") return "followed-up";
  if (tone === "down") return "followed-down";
  if (tone === "mixed") return "text-orange-300";
  return "text-zinc-100";
}

const GRADE_TTL_MS = 10 * 60_000;
let gradeCache: { at: number; grades: Map<string, FinancialGrade> } | null = null;
let gradeLoad: Promise<Map<string, FinancialGrade>> | null = null;

/** One A–E map for قائمة الأسهم and أسهم المتابعة: the catalogue's classification over the full ranking matrix. */
function loadClassificationGrades(): Promise<Map<string, FinancialGrade>> {
  if (gradeCache && Date.now() - gradeCache.at < GRADE_TTL_MS) return Promise.resolve(gradeCache.grades);
  gradeLoad ??= fetchRankingMatrix()
    .then((payload) => {
      const graded = new Map<string, FinancialGrade>();
      for (const row of classifyRankingRows(payload.data ?? [])) graded.set(row.symbol.trim().toUpperCase(), row.financial_grade);
      if (graded.size) gradeCache = { at: Date.now(), grades: graded };
      return graded;
    })
    .finally(() => {
      gradeLoad = null;
    });
  return gradeLoad;
}

function useClassificationGrades(): Map<string, FinancialGrade> {
  const { isConnected } = useConnectionGuard();
  const [grades, setGrades] = useState<Map<string, FinancialGrade>>(() => gradeCache?.grades ?? new Map());

  useEffect(() => {
    if (!isConnected) return;
    let alive = true;
    loadClassificationGrades()
      .then((graded) => {
        if (alive && graded.size) setGrades(graded);
      })
      .catch(() => {
        /* the last grades stay */
      });
    return () => {
      alive = false;
    };
  }, [isConnected]);

  return grades;
}

function GradeMark({ grade }: { grade: FinancialGrade | null }) {
  if (!grade) return null;
  return (
    <span
      className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md border px-1 font-mono text-[11px] font-black leading-none ${gradeBadgeClass(grade)}`}
    >
      {grade}
    </span>
  );
}

function Cell({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <td className={`${CELL} ${className}`}>{children}</td>;
}

function clickedGridLine(target: EventTarget | null, clientX: number, clientY: number): boolean {
  if (!(target instanceof Element)) return false;
  const cell = target.closest("th, td");
  if (!cell) return false;
  const rect = cell.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const edge = 7;
  return x <= edge || y <= edge || rect.width - x <= edge || rect.height - y <= edge;
}

function useSessionSurges(): Set<string> {
  const [symbols, setSymbols] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    const refresh = () => setSymbols(readFiredSurges());
    refresh();
    window.addEventListener(SURGE_EVENT, refresh);
    return () => window.removeEventListener(SURGE_EVENT, refresh);
  }, []);
  return symbols;
}

function FollowedStockRow({
  company,
  grade,
  surge,
  startDelay = 0,
  swiped,
  onOpen,
  onRemove,
  onAdd,
  addPlacement = "always",
  inlineRemove = false,
  onMetrics,
  onZone,
  mapped,
}: {
  company: FollowedCompany;
  grade: FinancialGrade | null;
  surge: boolean;
  startDelay?: number;
  swiped: () => boolean;
  onOpen: (company: { symbol: string; name: string }) => void;
  onRemove: (symbol: string) => void;
  onAdd?: (company: { symbol: string; name: string }) => void;
  addPlacement?: "always" | "mobile";
  inlineRemove?: boolean;
  onMetrics: (symbol: string, metrics: FollowedSortMetrics) => void;
  onZone: (symbol: string, zone: PriceZoneReading["zone"]) => void;
  mapped: CanonicalQuote | null;
}) {
  const [armed, setArmed] = useState(startDelay <= 0);
  useEffect(() => {
    if (startDelay <= 0) return;
    const timer = window.setTimeout(() => setArmed(true), startDelay);
    return () => window.clearTimeout(timer);
  }, [startDelay]);
  const { data, loading } = useLiveRadar(armed ? company.symbol : "");
  const report = useHeldReport(company.symbol, data?.analysis ?? null);
  const liveFeed = useLiveFeedQuotes();
  /** The 127.0.0.1:4000 store stays canonical when stale; the header freshness badge carries the stale/closed tag. */
  const tape = liveStockQuote(liveFeed.stocks, company.symbol);
  const fields = canonicalCloseFields(mapped);
  const verified = quoteDisplayReady(mapped) && !fields.unsynced;
  const bridge = verified ? quoteMapBridge(mapped, null) : null;
  const link = quoteLinkAttrs(mapped);
  useEffect(() => {
    publishRadarShownPrice(company.symbol, fields.price);
  }, [company.symbol, fields.price]);
  useEffect(() => () => clearRadarShownPrice(company.symbol), [company.symbol]);

  const name = company.nameLocked
    ? company.symbolName.trim()
    : shortCompanyName(displayCompanyTitle(company.symbol, company.symbolName) || company.symbolName || company.symbol);
  const pending = loading && !report;
  const dash = "—";
  const unsyncedDash = "-";
  /** Price cells stay on - until the verified quoteMap close resolves. */
  const pricePending = !verified;
  const openPrice = verified ? fields.open : null;
  const currentPrice = verified ? fields.price : null;
  const highPrice = verified && mapped?.high != null && mapped.high > 0 ? mapped.high : null;
  const lowPrice = verified && mapped?.low != null && mapped.low > 0 ? mapped.low : null;
  /** Displayed النسبة is official day-over-day; open-relative stays in the tooltip only. */
  const changePercent = finitePercent(fields.changePct);
  const priorClosePct = finitePercent(fields.priorClosePct);
  const openPct = finitePercent(fields.openPct);
  const drawdownPct =
    currentPrice != null && highPrice != null && highPrice > 0 && currentPrice < highPrice
      ? ((highPrice - currentPrice) / highPrice) * 100
      : currentPrice != null && highPrice != null
        ? 0
        : null;
  const drawdownTitle =
    drawdownPct != null && drawdownPct > 0 ? `${ar.sessionDrawdown} -${drawdownPct.toFixed(2)}%` : null;
  const priorCloseTitle =
    openPct != null ? `من الافتتاح ${formatPercent(openPct, 2)}` : priorClosePct != null ? `${ar.followedColChange} ${formatPercent(priorClosePct, 2)}` : null;
  const quoteTitle = [
    mapped?.feed ?? "TC",
    quoteStamp(mapped?.asOf ?? report?.quoted_at),
    priorCloseTitle,
    drawdownTitle,
    mapped?.sessionDate ?? link["data-session-date"],
    link["data-sync-status"],
    !verified ? ar.quoteSyncRetry : null,
    !verified ? "غير متزامن" : null,
    outsideDailyBand(changePercent, company.symbol) ? "مراجعة مرجع" : null,
  ]
    .filter(Boolean)
    .join(" · ") || undefined;
  const quoteGate = symbolQuoteGate({
    bridge,
    bridgeLive: liveFeed.live && verified && mapped?.lag !== true,
    receivedAt: mapped?.asOf ?? liveFeed.receivedAt,
    server: report?.quote_gate,
    localReason: lastSuppressedReason(company.symbol),
  });
  const serverIchimoku =
    report?.ichimoku_trend === "up" || report?.ichimoku_trend === "range" || report?.ichimoku_trend === "down" ? report.ichimoku_trend : null;
  const ichimokuFallback = useIchimokuFallback(company.symbol, armed && !pending && serverIchimoku == null);
  const rawIchimoku = serverIchimoku ?? ichimokuFallback?.trend ?? null;
  const ichimokuNote = serverIchimoku != null ? ICHIMOKU_SOURCE_TICKCHART : ichimokuFallback?.note;
  const ichimokuOnFallback = serverIchimoku == null && ichimokuFallback?.fallback === true;
  const ichimoku = useConfirmedReading(`cloud:${company.symbol}`, rawIchimoku);
  const ichimokuDash = ichimokuDashTitle({
    armed,
    startDelay,
    radarPending: pending || !armed,
    serverTrend: report?.ichimoku_trend ?? null,
    fallback: ichimokuFallback,
  });
  const rawGuidance = report ? followedGuidance(report) : null;
  const guidance = useConfirmedReading(`guide:${company.symbol}`, rawGuidance);
  const stopped = currentPrice != null && report?.stop_loss != null && currentPrice <= report.stop_loss;
  const exiting = guidance === GUIDANCE_FULL_EXIT || guidance === GUIDANCE_CAUTIOUS_EXIT || report?.exit === true;
  const emergency = Boolean(tape && fallbackExitForQuote(tape)?.title === LIQUIDITY_EXIT_CRITICAL);
  const criticalAlert = stopped || exiting || Boolean(report?.trap) || emergency;
  const zone = criticalAlert
    ? readPriceZone(currentPrice, [])
    : readPriceZone(currentPrice, [
        supportLevel(currentPrice, lowPrice, "قاع الجلسة"),
        supportLevel(currentPrice, report?.book_low, "دعم التأرجح"),
        supportLevel(currentPrice, report?.stop_loss, "وقف الخسارة"),
        supportLevel(currentPrice, report?.session_vwap ?? report?.vwap, "متوسط الجلسة"),
        resistanceLevel(currentPrice, highPrice, "قمة الجلسة"),
        resistanceLevel(currentPrice, report?.book_high, "مقاومة التأرجح"),
        resistanceLevel(currentPrice, report?.target_price, "الهدف"),
        resistanceLevel(currentPrice, report?.session_vwap ?? report?.vwap, "متوسط الجلسة"),
      ]);
  useEffect(() => {
    onMetrics(company.symbol, { grade, change: changePercent, ichimoku, guidance });
  }, [changePercent, company.symbol, grade, guidance, ichimoku, onMetrics]);
  useEffect(() => {
    onZone(company.symbol, zone.zone);
  }, [company.symbol, onZone, zone.zone]);
  const namePress = useRef(0);
  const priceTone = percentTone(changePercent);
  const changeTone = priceTone;
  const rowMark = surge ? "surge" : guidance === GUIDANCE_WATCH ? "watch" : undefined;
  const openRow = () => onOpen({ symbol: company.symbol, name });
  const onRowClick = (event: MouseEvent<HTMLTableRowElement>) => {
    if (swiped()) return;
    if (clickedGridLine(event.target, event.clientX, event.clientY)) return;
    openRow();
  };

  return (
    <tr
      data-followed-row={company.symbol}
      data-session-date={link["data-session-date"]}
      data-sync-status={link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      tabIndex={0}
      onClick={onRowClick}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openRow();
        }
      }}
      className="cursor-pointer transition hover:bg-sky-500/10 focus-visible:bg-sky-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
    >
      <td
        className={CELL}
        onClick={(event) => {
          event.stopPropagation();
          if (swiped()) return;
          const now = Date.now();
          if (now - namePress.current <= 450) {
            namePress.current = 0;
            if (currentPrice != null) storeAnotherLot({ symbol: company.symbol, name, price: currentPrice }, null, FOLLOWED_SOURCE);
            return;
          }
          namePress.current = now;
          window.setTimeout(() => {
            if (namePress.current !== now) return;
            openRow();
          }, 460);
        }}
      >
        <span className="inline-flex max-w-full items-center justify-center gap-1">
          {onAdd ? (
            <button
              type="button"
              data-followed-add={company.symbol}
              data-add-placement={addPlacement}
              aria-label={`${ar.catalogueAddWatch} ${name}`}
              title={ar.catalogueAddWatch}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onAdd({ symbol: company.symbol, name });
              }}
              onDoubleClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-emerald-300/80 bg-emerald-500/25 text-[15px] font-black leading-none text-emerald-50"
            >
              +
            </button>
          ) : null}
          {inlineRemove ? (
            <button
              type="button"
              data-followed-inline-remove={company.symbol}
              aria-label={`${ar.followedRemove} ${name}`}
              title={ar.followedRemove}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onRemove(company.symbol);
              }}
              onDoubleClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => event.stopPropagation()}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-rose-300/80 bg-rose-500/25 text-[16px] font-black leading-none text-rose-50"
            >
              -
            </button>
          ) : null}
          <span
            data-company-mark={rowMark}
            data-name-locked={company.nameLocked ? "1" : undefined}
            className={`min-w-0 text-[12px] font-bold text-zinc-50 ${company.nameLocked ? "break-words" : ""}`}
            title={company.nameLocked ? name : ar.portfolioDoubleAdd}
          >
            {name}
          </span>
          <PureCrescent symbol={company.symbol} />
          <LossFlag symbol={company.symbol} />
        </span>
      </td>
      <Cell>
        <GradeMark grade={grade} />
      </Cell>
      <td className={`${NUM} font-mono font-semibold text-zinc-300`}>
        <span dir="ltr">{company.symbol}</span>
      </td>
      <td
        className={`${NUM} font-mono font-semibold tabular-nums text-zinc-100`}
        title={quoteTitle}
        data-quote-source={mapped?.feed ?? "TC"}
        data-quote-asof={mapped?.asOf ?? ""}
      >
        <span dir="ltr">{pricePending ? unsyncedDash : money(openPrice)}</span>
      </td>
      <td
        className={`${NUM} font-mono font-semibold tabular-nums ${toneClass(priceTone)}`}
        title={quoteTitle}
        data-quote-source={mapped?.feed ?? "TC"}
        data-quote-asof={mapped?.asOf ?? ""}
      >
        <PriceZoneHint reading={pricePending ? readPriceZone(null, []) : zone} override={criticalAlert}>
          <span dir="ltr" data-followed-price={currentPrice ?? ""}>{pricePending ? unsyncedDash : money(currentPrice)}</span>
        </PriceZoneHint>
        {!verified ? (
          <UnsyncedPriceMark show />
        ) : outsideDailyBand(changePercent, company.symbol) ? (
          <span
            data-quote-band={company.symbol}
            title="مراجعة مرجع"
            className="ms-1 inline-block max-w-[7.5rem] truncate align-middle text-[9px] font-bold leading-none text-amber-200"
          >
            مراجعة مرجع
          </span>
        ) : quoteGate ? (
          <span
            data-quote-gate={company.symbol}
            data-price-source={quoteGate.price_source}
            data-age-sec={quoteGate.age_sec ?? ""}
            data-prev-close-used={quoteGate.prev_close_used ?? ""}
            data-alert-suppressed-reason={quoteGate.alert_suppressed_reason ?? ""}
            title={quoteGateLabel(quoteGate)}
            aria-label={quoteGateLabel(quoteGate)}
            className={`ms-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full align-middle ${quoteGateHealthy(quoteGate) ? "bg-emerald-400" : "bg-amber-400"}`}
          />
        ) : null}
      </td>
      <td
        className={`${NUM} font-mono font-semibold tabular-nums ${toneClass(changeTone)}`}
        title={quoteTitle}
        data-quote-source={mapped?.feed ?? "TC"}
        data-quote-asof={mapped?.asOf ?? ""}
      >
        <span dir="ltr" className="tabular-nums">{pricePending ? unsyncedDash : changePercent == null ? ar.missingFromSource : formatPercent(changePercent, 2)}</span>
      </td>
      <td
        className={`${NUM} font-mono font-semibold tabular-nums text-zinc-100`}
        title={quoteTitle}
        data-quote-source={mapped?.feed ?? "TC"}
        data-quote-asof={mapped?.asOf ?? ""}
      >
        <span dir="ltr">{pricePending ? unsyncedDash : money(highPrice)}</span>
      </td>
      <td
        className={`${NUM} font-mono font-semibold tabular-nums text-zinc-100`}
        title={quoteTitle}
        data-quote-source={mapped?.feed ?? "TC"}
        data-quote-asof={mapped?.asOf ?? ""}
      >
        <span dir="ltr">{pricePending ? unsyncedDash : money(lowPrice)}</span>
      </td>
      <Cell>
        <span data-ichimoku-desktop>
          {pending || !armed ? (
            <span title={ichimokuDash} aria-label={ichimokuDash} className="cursor-help border-b border-dotted border-zinc-500 text-zinc-400">
              {dash}
            </span>
          ) : (
            <IchimokuMark
              trend={ichimoku === "up" || ichimoku === "down" || ichimoku === "range" ? ichimoku : null}
              note={ichimoku === "up" || ichimoku === "down" || ichimoku === "range" ? ichimokuNote : ichimokuDash}
              fallback={ichimokuOnFallback}
            />
          )}
        </span>
      </Cell>
      <td data-trend-column className={CELL}>
        <span data-trend-mobile title={pending || !armed || (ichimoku !== "up" && ichimoku !== "down" && ichimoku !== "range") ? ichimokuDash : ichimokuNote}>
          {pending || !armed ? (
            dash
          ) : ichimoku !== "up" && ichimoku !== "down" && ichimoku !== "range" ? (
            <span title={ichimokuDash} aria-label={ichimokuDash} className="cursor-help border-b border-dotted border-zinc-500 text-zinc-400">
              —
            </span>
          ) : (
            <TrendArrow trend={ichimoku} />
          )}
        </span>
      </td>
      <td data-guidance-cell className={`${CELL} min-w-0 max-w-full`}>
        {pending || !report ? (
          dash
        ) : (
          <span className="flex min-w-0 max-w-full flex-col items-center gap-0.5">
            <GuidanceBadge report={report} symbol={company.symbol} />
            <DataCompletenessBadge symbol={company.symbol} report={report} />
          </span>
        )}
      </td>
      <Cell>
        <button
          type="button"
          aria-label={`${ar.followedRemove} ${name}`}
          onClick={(event) => {
            event.stopPropagation();
            onRemove(company.symbol);
          }}
          onKeyDown={(event) => event.stopPropagation()}
          className="inline-flex items-center rounded-full border border-rose-400/70 px-2 py-0.5 text-[11px] font-bold text-rose-100 transition hover:border-rose-200 hover:bg-rose-500/20 hover:text-white"
        >
          {ar.followedRemove}
        </button>
      </Cell>
    </tr>
  );
}

function SortHeader({
  label,
  column,
  sort,
  onSort,
  title,
  mobileLabel,
}: {
  label: string;
  column: FollowedSortColumn;
  sort: FollowedSort | null;
  onSort: (column: FollowedSortColumn) => void;
  title?: string;
  mobileLabel?: string;
}) {
  const dir = sort?.column === column ? sort.dir : null;
  return (
    <th className={CELL} aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"} data-sort-column={column}>
      <button
        type="button"
        title={title}
        onClick={(event) => {
          event.stopPropagation();
          onSort(column);
        }}
        className="mx-auto flex w-full max-w-full flex-col items-center justify-center leading-none"
      >
        <span aria-hidden className="h-2 text-[8px] leading-none text-sky-300">
          {dir === "asc" ? "▲" : dir === "desc" ? "▼" : ""}
        </span>
        <span>
          <span data-col-desktop>{label}</span>
          {mobileLabel ? <span data-col-mobile>{mobileLabel}</span> : null}
        </span>
      </button>
    </th>
  );
}

function metricsForSort(symbol: string, metrics: FollowedSortMetrics | undefined): FollowedSortMetrics {
  return {
    grade: metrics?.grade ?? null,
    change: metrics?.change ?? null,
    ichimoku: metrics?.ichimoku ?? null,
    guidance: metrics?.guidance ?? null,
    sectorRank: sectorRankForSymbol(symbol),
  };
}

export function FollowedStocksBoard({
  companies,
  emptyLabel,
  onOpen,
  onRemove,
  onRemoveAll,
  onAdd,
  addPlacement = "always",
  mobileColumns = "followed",
  pace = false,
  sectorSort = false,
}: {
  companies: FollowedCompany[];
  emptyLabel: string;
  onOpen: (company: { symbol: string; name: string }) => void;
  onRemove: (symbol: string) => void;
  onRemoveAll?: () => void;
  onAdd?: (company: { symbol: string; name: string }) => void;
  /** Desktop followed rows hide the button. Catalogue rows keep it in the company cell. */
  addPlacement?: "always" | "mobile";
  /** Phone tables use a different column set. Desktop always shows the full table. */
  mobileColumns?: "catalogue" | "followed";
  pace?: boolean;
  /** Company-column click sorts every row by the Tadawul sector sequence. */
  sectorSort?: boolean;
}) {
  const [sessionLive, setSessionLive] = useState(() => isTasiLiveSession());
  const [gridLines, toggleGridLines] = useGridLines();
  const grades = useClassificationGrades();
  const surges = useSessionSurges();
  const quoteSession = useQuoteSession();
  useEffect(() => {
    watchQuoteSymbols(companies.map((company) => company.symbol));
  }, [companies]);
  useEffect(() => {
    const clearHolds = () => {
      heldOpens.clear();
      heldHighs.clear();
      heldLows.clear();
    };
    window.addEventListener(SESSION_REFRESHED_EVENT, clearHolds);
    return () => window.removeEventListener(SESSION_REFRESHED_EVENT, clearHolds);
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => setSessionLive(isTasiLiveSession()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const closeHeader = sessionLive ? ar.followedLive : ar.followedColClose;
  const quotesPending = companies.some((company) => canonicalCloseFields(quoteSession.quoteMap.get(company.symbol.trim().toUpperCase())).unsynced);
  const [sort, setSort] = useState<FollowedSort | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [zoneFilter, setZoneFilter] = useState<PriceZoneFilter>("all");
  const metricsRef = useRef(new Map<string, FollowedSortMetrics>());
  const zonesRef = useRef(new Map<string, PriceZoneReading["zone"]>());
  const [metricVersion, setMetricVersion] = useState(0);
  const [zoneVersion, setZoneVersion] = useState(0);
  const frame = useRef(0);
  const reportMetrics = useCallback((symbol: string, metrics: FollowedSortMetrics) => {
    const key = symbol.trim().toUpperCase();
    const previous = metricsRef.current.get(key);
    if (
      previous &&
      previous.grade === metrics.grade &&
      previous.change === metrics.change &&
      previous.ichimoku === metrics.ichimoku &&
      previous.guidance === metrics.guidance
    ) {
      return;
    }
    metricsRef.current.set(key, metrics);
    if (frame.current) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = 0;
      setMetricVersion((value) => value + 1);
    });
  }, []);
  useEffect(() => () => window.cancelAnimationFrame(frame.current), []);
  const reportZone = useCallback((symbol: string, zone: PriceZoneReading["zone"]) => {
    const key = symbol.trim().toUpperCase();
    if (zonesRef.current.get(key) === zone) return;
    zonesRef.current.set(key, zone);
    setZoneVersion((value) => value + 1);
  }, []);
  const ordered = useMemo(() => {
    const indexed = companies.map((company, index) => ({ company, index }));
    const ranked = !sort
      ? indexed
      : [...indexed].sort((left, right) => {
          const compared = compareFollowedMetrics(
            sort.column,
            sort.dir,
            metricsForSort(left.company.symbol, metricsRef.current.get(left.company.symbol.trim().toUpperCase())),
            metricsForSort(right.company.symbol, metricsRef.current.get(right.company.symbol.trim().toUpperCase())),
          );
          return compared || left.index - right.index;
        });
    if (zoneFilter === "all" || mobileColumns !== "followed") return ranked;
    return ranked.filter(({ company }) => {
      const zone = zonesRef.current.get(company.symbol.trim().toUpperCase());
      return zone == null || matchesPriceZoneFilter(zone, zoneFilter);
    });
  }, [companies, metricVersion, mobileColumns, sort, zoneFilter, zoneVersion]);
  const gesture = useRef({ x: 0, y: 0, moved: false });
  const notePointer = (event: ReactPointerEvent) => {
    gesture.current = { x: event.clientX, y: event.clientY, moved: false };
  };
  const trackPointer = (event: ReactPointerEvent) => {
    const dx = Math.abs(event.clientX - gesture.current.x);
    const dy = Math.abs(event.clientY - gesture.current.y);
    if (dx > 10 || dy > 10) gesture.current.moved = true;
  };
  const swiped = () => gesture.current.moved;
  const toggleSort = (column: FollowedSortColumn) => {
    if (swiped()) return;
    setSort((current) => nextFollowedSort(current, column));
  };

  return (
    <section
      className="min-w-0 max-w-full space-y-3 overflow-x-hidden text-start"
      data-followed-board
      data-followed-screen="single"
      data-board={mobileColumns}
      data-grid={gridLines ? "on" : "off"}
      onPointerDown={notePointer}
      onPointerMove={trackPointer}
    >
      {companies.length === 0 ? (
        <p className="text-center text-sm text-zinc-500">{emptyLabel}</p>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-hidden">
          <QuoteSyncHint pending={quotesPending} />
          {mobileColumns === "followed" ? (
            <div className="mb-2 flex justify-center">
              <PriceZoneFilterChips value={zoneFilter} onChange={setZoneFilter} />
            </div>
          ) : null}
          {mobileColumns === "followed" && zoneFilter !== "all" && ordered.length === 0 ? (
            <p className="mb-2 text-center text-sm text-zinc-500">
              {zoneFilter === "support" ? "لا توجد أسماء قرب دعم ضمن النطاق" : "لا توجد أسماء قرب مقاومة ضمن النطاق"}
            </p>
          ) : null}
          {confirmClear && onRemoveAll ? (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
              <div
                role="alertdialog"
                aria-modal="true"
                aria-label={ar.followedRemoveAllAsk}
                className="flex max-w-sm flex-wrap items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-950 px-4 py-3 text-center shadow-lg"
              >
                <p className="w-full text-[14px] font-bold text-rose-100">{ar.followedRemoveAllAsk}</p>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    onRemoveAll();
                  }}
                  className="rounded-full bg-rose-600 px-3 py-1 text-[12px] font-bold text-white"
                >
                  {ar.followedRemoveAllYes}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="rounded-full border border-zinc-600 px-3 py-1 text-[12px] font-bold text-zinc-200"
                >
                  {ar.followedRemoveAllNo}
                </button>
              </div>
            </div>
          ) : null}
          <table
            className="w-full min-w-0 max-w-full table-fixed border-collapse text-center"
            onClick={(event) => {
              if (swiped()) return;
              if (!clickedGridLine(event.target, event.clientX, event.clientY)) return;
              event.preventDefault();
              event.stopPropagation();
              toggleGridLines();
            }}
          >
            <colgroup>
              <col className="w-[11%]" />
              <col className="w-[8%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[8%]" />
              <col className="w-[8%]" />
              <col className="w-[8%]" />
              <col className="w-[11%]" />
              <col className="w-[12%]" />
              <col className="w-[8%]" />
            </colgroup>
            <thead>
              <tr className="text-[11px] font-bold text-zinc-300">
                {sectorSort ? (
                  <SortHeader
                    label={ar.followedColCompany}
                    column="sector"
                    sort={sort}
                    onSort={toggleSort}
                    title={ar.followedSortSector}
                    mobileLabel={ar.mobileColCompanies}
                  />
                ) : (
                  <th className={CELL}>
                    <span data-col-desktop>{ar.followedColCompany}</span>
                    <span data-col-mobile>{ar.mobileColCompanies}</span>
                  </th>
                )}
                <SortHeader label={ar.followedColGrade} column="grade" sort={sort} onSort={toggleSort} />
                <th className={CELL}>
                  <span data-col-desktop>{ar.followedColSymbol}</span>
                  <span data-col-mobile>{ar.mobileColSymbol}</span>
                </th>
                <th className={CELL}>
                  <span data-col-desktop>{ar.followedColOpen}</span>
                  <span data-col-mobile>{ar.followedOpen}</span>
                </th>
                <th className={CELL}>
                  <span data-col-desktop>{closeHeader}</span>
                  <span data-col-mobile>{ar.followedLive}</span>
                </th>
                <SortHeader label={ar.followedColChange} column="change" sort={sort} onSort={toggleSort} />
                <th className={CELL}>{ar.followedColHigh}</th>
                <th className={CELL}>{ar.followedColLow}</th>
                <SortHeader label={ar.followedColIchimoku} column="ichimoku" sort={sort} onSort={toggleSort} />
                <th data-trend-column className={CELL}>
                  {ar.mobileColTrend}
                </th>
                <SortHeader label={ar.followedColDirection} column="guidance" sort={sort} onSort={toggleSort} />
                <th className={CELL}>
                  {onRemoveAll ? (
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      onPointerDown={(event) => {
                        event.stopPropagation();
                        setConfirmClear(true);
                      }}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setConfirmClear(true);
                      }}
                      className="w-full min-w-0 cursor-pointer whitespace-normal rounded-md border border-rose-400/80 bg-rose-600/30 px-0.5 py-1 text-center text-[11px] font-bold leading-4 text-rose-50"
                    >
                      {ar.followedRemoveAll}
                    </button>
                  ) : (
                    ar.followedRemove
                  )}
                </th>
              </tr>
            </thead>
            <tbody>
              {ordered.map(({ company, index }) => (
                <FollowedStockRow
                  key={company.symbol}
                  company={company}
                  grade={grades.get(company.symbol.trim().toUpperCase()) ?? null}
                  surge={surges.has(company.symbol.trim().toUpperCase())}
                  startDelay={pace ? Math.min(index * 150, 30_000) : 0}
                  swiped={swiped}
                  onOpen={onOpen}
                  onRemove={onRemove}
                  onAdd={onAdd}
                  addPlacement={addPlacement}
                  inlineRemove={mobileColumns === "followed"}
                  onMetrics={reportMetrics}
                  onZone={reportZone}
                  mapped={quoteSession.quoteMap.get(company.symbol.trim().toUpperCase()) ?? null}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
