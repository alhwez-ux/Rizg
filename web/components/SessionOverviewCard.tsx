"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { PureCrescent } from "@/components/PureCrescent";
import { useIchimokuFallback } from "@/hooks/useIchimokuFallback";
import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { useSessionOverview } from "@/hooks/useSessionOverview";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { ar } from "@/lib/ar";
import { quoteLinkAttrs } from "@/lib/quoteSession";
import { cachedDailySeries } from "@/lib/dailySeries";
import { ichimokuReading } from "@/lib/ichimoku";
import { ICT_TIMING_CHASE, ICT_TIMING_OK, ICT_TIMING_SYNC, ICT_TIMING_WAIT, type IctTimingResult } from "@/lib/ictTiming";
import { formatPercent, formatPrice } from "@/lib/liquidity";
import {
  OVERVIEW_REBOUND_DIP,
  OVERVIEW_REBOUND_FAKE,
  OVERVIEW_REBOUND_OPEN,
  OVERVIEW_REBOUND_TRUE,
  type OverviewAlertRow,
  type OverviewDeepLink,
  type OverviewReadyRow,
  type OverviewReboundLabel,
  type OverviewWatchRow,
} from "@/lib/sessionOverview";
import type { ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const HEAD =
  "grid min-h-9 items-center border-b border-zinc-500/70 bg-zinc-800 px-1 py-1.5 text-[10px] font-bold text-zinc-50";
const ROW = "grid min-h-11 items-center gap-0.5 border-b border-zinc-800/90 px-1 py-1.5 last:border-b-0";
const CELL = "min-w-0 px-0.5 text-center tabular-nums";
const LABEL = "hidden";

const READY_GRID =
  "min-w-[52rem] grid-cols-[minmax(5.5rem,1.5fr)_minmax(3.1rem,0.72fr)_minmax(3.1rem,0.7fr)_minmax(3.4rem,0.95fr)_minmax(4.4rem,1.05fr)_minmax(3.2rem,0.72fr)_minmax(3.1rem,0.68fr)_minmax(3.1rem,0.68fr)_minmax(3.1rem,0.68fr)_minmax(3.1rem,0.68fr)]";
const WATCH_GRID =
  "min-w-[36rem] grid-cols-[minmax(5.5rem,1.55fr)_minmax(3.2rem,0.75fr)_minmax(3.2rem,0.72fr)_minmax(4.2rem,1.15fr)_minmax(4.4rem,1.2fr)_minmax(3.4rem,0.8fr)]";
const ALERT_GRID =
  "min-w-[28rem] grid-cols-[minmax(5.5rem,1.55fr)_minmax(3.2rem,0.8fr)_minmax(4.4rem,1.35fr)_minmax(3.6rem,0.95fr)]";

const ICT_TONE: Record<IctTimingResult["status"], string> = {
  [ICT_TIMING_OK]: "border-emerald-400/50 bg-emerald-500/15 text-emerald-100",
  [ICT_TIMING_WAIT]: "border-amber-400/50 bg-amber-500/15 text-amber-100",
  [ICT_TIMING_CHASE]: "border-rose-400/50 bg-rose-500/15 text-rose-100",
  [ICT_TIMING_SYNC]: "border-zinc-600 bg-zinc-900/80 text-zinc-300",
};

const ICT_RANK: Record<IctTimingResult["status"], number> = {
  [ICT_TIMING_OK]: 4,
  [ICT_TIMING_WAIT]: 3,
  [ICT_TIMING_CHASE]: 2,
  [ICT_TIMING_SYNC]: 1,
};

type SortDir = "asc" | "desc";
type ReadySortColumn =
  | "identity"
  | "price"
  | "change"
  | "reason"
  | "ict"
  | "ichimoku"
  | "entry"
  | "target1"
  | "target2"
  | "stop";
type WatchSortColumn = "identity" | "price" | "change" | "status" | "level" | "alert";

interface TableSort<C extends string> {
  column: C;
  dir: SortDir;
}

function nextSort<C extends string>(current: TableSort<C> | null, column: C): TableSort<C> {
  if (current?.column !== column || current.dir === "desc") return { column, dir: "asc" };
  return { column, dir: "desc" };
}

function cmpText(left: string, right: string, dir: SortDir): number {
  const value = left.localeCompare(right, "ar");
  return dir === "asc" ? value : -value;
}

function cmpNum(left: number | null | undefined, right: number | null | undefined, dir: SortDir): number {
  const a = left != null && Number.isFinite(left) ? left : null;
  const b = right != null && Number.isFinite(right) ? right : null;
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return dir === "asc" ? a - b : b - a;
}

function ichimokuRank(symbol: string): number | null {
  const series = cachedDailySeries(symbol);
  const trend = series ? ichimokuReading(series.bars)?.trend ?? null : null;
  if (trend === "up") return 3;
  if (trend === "range") return 2;
  if (trend === "down") return 1;
  return null;
}

function IchimokuNote({ symbol }: { symbol: string }) {
  const reading = useIchimokuFallback(symbol, true);
  const trend = reading?.trend ?? null;
  const label = trend === "up" ? "صاعد" : trend === "down" ? "هابط" : trend === "range" ? "تذبذب" : "—";
  const tone = trend === "up" ? "followed-up" : trend === "down" ? "followed-down" : trend === "range" ? "text-orange-300" : "text-zinc-500";
  return (
    <span title={reading?.note || ar.overviewColIchimoku} className={`cursor-help whitespace-nowrap text-[10px] font-bold ${tone}`}>
      {label}
    </span>
  );
}

function ChangeText({ value }: { value: number | null }) {
  const tone = value == null ? "text-zinc-400" : value > 0 ? "followed-up" : value < 0 ? "followed-down" : "text-zinc-300";
  return (
    <span className={`whitespace-nowrap font-mono text-[11px] tabular-nums ${tone}`} dir="ltr">
      {value == null ? "—" : formatPercent(value, 2)}
    </span>
  );
}

function Badge({
  text,
  tone,
  title,
}: {
  text: string;
  tone: "ready" | "watch" | "alert" | "warn" | "mute";
  title?: string;
}) {
  const cls =
    tone === "ready"
      ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-100"
      : tone === "watch"
        ? "border-amber-400/40 bg-amber-500/10 text-amber-100"
        : tone === "warn"
          ? "border-rose-400/50 bg-rose-500/15 text-rose-100"
          : tone === "mute"
            ? "border-zinc-600 bg-zinc-900/80 text-zinc-300"
            : "border-rose-400/40 bg-rose-500/10 text-rose-100";
  return (
    <span
      title={title}
      className={`inline-flex max-w-full items-center whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none ${title ? "cursor-help" : ""} ${cls}`}
    >
      {text}
    </span>
  );
}

function reboundTone(label: OverviewReboundLabel): "ready" | "watch" | "warn" | "mute" {
  if (label === OVERVIEW_REBOUND_TRUE) return "ready";
  if (label === OVERVIEW_REBOUND_FAKE) return "warn";
  if (label === OVERVIEW_REBOUND_DIP) return "watch";
  return "mute";
}

function reboundRank(label: OverviewReboundLabel): number {
  if (label === OVERVIEW_REBOUND_TRUE) return 4;
  if (label === OVERVIEW_REBOUND_DIP) return 3;
  if (label === OVERVIEW_REBOUND_OPEN) return 2;
  if (label === OVERVIEW_REBOUND_FAKE) return 1;
  return 0;
}

function IctBadge({ result }: { result: IctTimingResult | undefined }) {
  const status = result?.status ?? ICT_TIMING_SYNC;
  return (
    <span
      title={result?.detail ?? status}
      className={`inline-flex max-w-full items-center whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none ${ICT_TONE[status]}`}
    >
      {status}
    </span>
  );
}

function Slot({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`${CELL} ${className}`}>
      <span className={LABEL}>{label}</span>
      <div className="flex min-w-0 items-center justify-center">{children}</div>
    </div>
  );
}

function PlanNum({ value }: { value: number | null }) {
  return (
    <span className="whitespace-nowrap font-mono text-[10px] tabular-nums text-zinc-100" dir="ltr">
      {value == null ? "—" : formatPrice(value)}
    </span>
  );
}

function IdentityCell({
  name,
  symbol,
  tracked,
  onOpen,
}: {
  name: string;
  symbol: string;
  tracked?: boolean;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const short = shortCompanyName(name) || name;
  return (
    <button
      type="button"
      title={name}
      onClick={() => onOpen?.({ symbol, name })}
      className="flex w-full min-w-0 flex-col items-center justify-center gap-0.5 text-center"
    >
      <span className="w-full truncate text-[11px] font-bold text-zinc-50">
        {tracked ? <span className="me-1 text-[10px] text-rose-200">{ar.overviewTracked}</span> : null}
        {short}
        <PureCrescent symbol={symbol} />
      </span>
      <span className="whitespace-nowrap font-mono text-[10px] tabular-nums text-zinc-400" dir="ltr">
        {symbol}
      </span>
    </button>
  );
}

function SortHead<C extends string>({
  label,
  column,
  sort,
  onSort,
}: {
  label: string;
  column: C;
  sort: TableSort<C> | null;
  onSort: (column: C) => void;
}) {
  const active = sort?.column === column ? sort.dir : null;
  return (
    <button
      type="button"
      aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}
      onClick={() => onSort(column)}
      className={`${CELL} flex w-full flex-col items-center justify-center text-[10px] font-bold leading-tight ${
        active ? "text-sky-200" : "text-zinc-50"
      }`}
    >
      <span aria-hidden className="h-2 text-[8px] leading-none text-sky-300">
        {active === "asc" ? "▲" : active === "desc" ? "▼" : ""}
      </span>
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}

export function SessionOverviewCard({
  enabled,
  shariahFilter,
  trackedSymbols,
  onOpenSymbol,
  onOpenSection,
}: {
  enabled: boolean;
  shariahFilter: ShariahFilter;
  trackedSymbols: readonly string[];
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
  onOpenSection?: (section: OverviewDeepLink) => void;
}) {
  const book = useSessionOverview(enabled, shariahFilter, trackedSymbols);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [readySort, setReadySort] = useState<TableSort<ReadySortColumn> | null>(null);
  const [watchSort, setWatchSort] = useState<TableSort<WatchSortColumn> | null>(null);
  const seenReady = useRef<Set<string>>(new Set());
  const seededReady = useRef(false);
  const readyHighlightTimers = useRef<Map<string, number>>(new Map());
  const [highlightedReady, setHighlightedReady] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (book.loading) return;
    const symbols = book.ready.map((row) => row.symbol.trim().toUpperCase()).filter(Boolean);
    if (!seededReady.current) {
      if (symbols.length === 0) return;
      for (const symbol of symbols) seenReady.current.add(symbol);
      seededReady.current = true;
      return;
    }
    const newcomers = symbols.filter((symbol) => !seenReady.current.has(symbol));
    if (newcomers.length === 0) return;
    for (const symbol of newcomers) seenReady.current.add(symbol);
    setHighlightedReady((current) => {
      const next = new Set(current);
      for (const symbol of newcomers) next.add(symbol);
      return next;
    });
    for (const symbol of newcomers) {
      const prior = readyHighlightTimers.current.get(symbol);
      if (prior) window.clearTimeout(prior);
      const timer = window.setTimeout(() => {
        readyHighlightTimers.current.delete(symbol);
        setHighlightedReady((current) => {
          if (!current.has(symbol)) return current;
          const next = new Set(current);
          next.delete(symbol);
          return next;
        });
      }, 20_000);
      readyHighlightTimers.current.set(symbol, timer);
    }
  }, [book.loading, book.ready]);

  useEffect(() => {
    const timers = readyHighlightTimers.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const readyRows = useMemo(() => {
    if (!readySort) return book.ready;
    const dir = readySort.dir;
    return [...book.ready].sort((left, right) => {
      let value = 0;
      if (readySort.column === "identity") value = cmpText(left.name, right.name, dir);
      else if (readySort.column === "price") value = cmpNum(left.price, right.price, dir);
      else if (readySort.column === "change") value = cmpNum(left.changePct, right.changePct, dir);
      else if (readySort.column === "reason") value = cmpText(left.reason.split(" · ")[0] ?? left.reason, right.reason.split(" · ")[0] ?? right.reason, dir);
      else if (readySort.column === "ict") {
        value = cmpNum(ICT_RANK[book.ict.get(left.symbol)?.status ?? ICT_TIMING_SYNC], ICT_RANK[book.ict.get(right.symbol)?.status ?? ICT_TIMING_SYNC], dir);
      } else if (readySort.column === "ichimoku") value = cmpNum(ichimokuRank(left.symbol), ichimokuRank(right.symbol), dir);
      else if (readySort.column === "entry") value = cmpNum(left.entry, right.entry, dir);
      else if (readySort.column === "target1") value = cmpNum(left.target1, right.target1, dir);
      else if (readySort.column === "target2") value = cmpNum(left.target2, right.target2, dir);
      else if (readySort.column === "stop") value = cmpNum(left.stop, right.stop, dir);
      return value !== 0 ? value : left.symbol.localeCompare(right.symbol, "en");
    });
  }, [book.ict, book.ready, readySort]);

  const watchRows = useMemo(() => {
    if (!watchSort) return book.watch;
    const dir = watchSort.dir;
    return [...book.watch].sort((left, right) => {
      let value = 0;
      if (watchSort.column === "identity") value = cmpText(left.name, right.name, dir);
      else if (watchSort.column === "price") value = cmpNum(left.price, right.price, dir);
      else if (watchSort.column === "change") value = cmpNum(left.changePct, right.changePct, dir);
      else if (watchSort.column === "status") value = cmpNum(reboundRank(left.rebound), reboundRank(right.rebound), dir);
      else if (watchSort.column === "level") value = cmpNum(left.trigger, right.trigger, dir) || cmpText(left.triggerLabel, right.triggerLabel, dir);
      else if (watchSort.column === "alert") value = cmpNum(left.distributive ? 1 : 0, right.distributive ? 1 : 0, dir);
      return value !== 0 ? value : left.symbol.localeCompare(right.symbol, "en");
    });
  }, [book.watch, watchSort]);

  return (
    <section
      data-session-overview
      dir="rtl"
      className="min-w-0 max-w-full space-y-3 overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-3 text-zinc-100 shadow-glow sm:p-4"
    >
      <style>{`
        [data-ready-highlight="1"] .text-zinc-50,
        [data-ready-highlight="1"] .text-zinc-100,
        [data-ready-highlight="1"] .text-zinc-300,
        [data-ready-highlight="1"] .text-zinc-400,
        [data-ready-highlight="1"] .text-zinc-500 { color: #18181b; }
        [data-ready-highlight="1"] .followed-up { color: #065f46; }
        [data-ready-highlight="1"] .followed-down { color: #9f1239; }
        [data-ready-highlight="1"] .text-orange-300 { color: #9a3412; }
        [data-ready-highlight="1"] .text-emerald-100 { color: #064e3b; }
        [data-ready-highlight="1"] .text-amber-100 { color: #78350f; }
        [data-ready-highlight="1"] .text-rose-100 { color: #881337; }
        [data-theme="light"] [data-ready-highlight="1"] { background-color: #fde68a; color: #18181b; }
      `}</style>
      <div data-overview-pulse className="flex w-full min-w-0 flex-wrap items-center justify-center gap-1.5">
        {book.tapeLate ? (
          <span
            className="whitespace-nowrap rounded-full border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-100"
            title={book.tapeDiag}
            data-tape-diag={book.tapeDiag}
          >
            {ar.tapeLate}
          </span>
        ) : null}
        {book.tapeLate ? (
          <span className="max-w-full truncate font-mono text-[9px] text-amber-200/90" title={book.tapeDiag} dir="ltr">
            {book.tapeDiag}
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => scrollTo("overview-ready")}
          className="rounded-full border border-emerald-400/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-bold text-emerald-100"
        >
          {ar.overviewReadyCount}{" "}
          <span className="font-mono tabular-nums" dir="ltr">
            {book.ready.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => scrollTo("overview-watch")}
          className="rounded-full border border-amber-400/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-100"
        >
          {ar.overviewWatchCount}{" "}
          <span className="font-mono tabular-nums" dir="ltr">
            {book.watch.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            setAlertsOpen(true);
            scrollTo("overview-alerts");
          }}
          className="rounded-full border border-rose-400/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-bold text-rose-100"
        >
          {ar.overviewAlertCount}{" "}
          <span className="font-mono tabular-nums" dir="ltr">
            {book.alerts.length}
          </span>
        </button>
      </div>

      <QuoteSyncHint pending={book.tapeLate || (book.ready.length === 0 && book.watch.length === 0 && Boolean(book.error))} />

      {book.error && book.ready.length === 0 && book.watch.length === 0 ? (
        <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{book.error}</p>
      ) : null}

      <section id="overview-ready" data-overview-ready className="space-y-1.5">
        <h3 className="text-sm font-bold text-emerald-100">{ar.overviewReadyTitle}</h3>
        {book.loading ? (
          <DataSkeleton kind="table" rows={3} />
        ) : book.ready.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-800 px-3 py-4 text-center text-xs text-zinc-500">{ar.overviewReadyEmpty}</p>
        ) : (
          <div dir="rtl" className="w-full min-w-0 overflow-x-auto rounded-lg border border-zinc-700/80">
            <div className={`${HEAD} ${READY_GRID}`}>
              <SortHead label={ar.overviewColIdentity} column="identity" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColPrice} column="price" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColChange} column="change" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColReason} column="reason" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColIct} column="ict" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColIchimoku} column="ichimoku" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColEntry} column="entry" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColTarget1} column="target1" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColTarget2} column="target2" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColStop} column="stop" sort={readySort} onSort={(column) => setReadySort((current) => nextSort(current, column))} />
            </div>
            {readyRows.map((row) => (
              <ReadyRow
                key={row.symbol}
                row={row}
                timing={book.ict.get(row.symbol)}
                highlighted={highlightedReady.has(row.symbol.trim().toUpperCase())}
                onOpen={onOpenSymbol}
              />
            ))}
          </div>
        )}
      </section>

      <section id="overview-watch" data-overview-watch className="space-y-1.5">
        <h3 className="text-sm font-bold text-amber-100">{ar.overviewWatchTitle}</h3>
        {book.watch.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-800 px-3 py-4 text-center text-xs text-zinc-500">{ar.overviewWatchEmpty}</p>
        ) : (
          <div dir="rtl" className="w-full min-w-0 overflow-x-auto rounded-lg border border-zinc-700/80">
            <div className={`${HEAD} ${WATCH_GRID}`}>
              <SortHead label={ar.overviewColIdentity} column="identity" sort={watchSort} onSort={(column) => setWatchSort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColPrice} column="price" sort={watchSort} onSort={(column) => setWatchSort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColChange} column="change" sort={watchSort} onSort={(column) => setWatchSort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColStatus} column="status" sort={watchSort} onSort={(column) => setWatchSort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColLevel} column="level" sort={watchSort} onSort={(column) => setWatchSort((current) => nextSort(current, column))} />
              <SortHead label={ar.overviewColWarn} column="alert" sort={watchSort} onSort={(column) => setWatchSort((current) => nextSort(current, column))} />
            </div>
            {watchRows.map((row) => (
              <WatchRow key={row.symbol} row={row} onOpen={onOpenSymbol} />
            ))}
          </div>
        )}
      </section>

      <section id="overview-alerts" data-overview-alerts className="space-y-1.5">
        <button
          type="button"
          aria-expanded={alertsOpen}
          onClick={() => setAlertsOpen((open) => !open)}
          className="flex w-full items-center justify-between rounded-lg border border-rose-500/25 bg-zinc-950/40 px-2 py-1.5 text-sm font-bold text-rose-100"
        >
          <span>
            {ar.overviewAlertTitle}{" "}
            <span className="font-mono tabular-nums" dir="ltr">
              {book.alerts.length}
            </span>
          </span>
          <span className="text-[10px] font-bold text-zinc-400">{alertsOpen ? ar.overviewAlertsHide : ar.overviewAlertsShow}</span>
        </button>
        {alertsOpen ? (
          book.alerts.length === 0 ? (
            <p className="rounded-lg border border-dashed border-zinc-800 px-3 py-3 text-center text-xs text-zinc-500">{ar.overviewAlertEmpty}</p>
          ) : (
            <div dir="rtl" className="w-full min-w-0 overflow-x-auto rounded-lg border border-zinc-700/80">
              <div className={`${HEAD} ${ALERT_GRID}`}>
                <div className={CELL}>{ar.overviewColIdentity}</div>
                <div className={CELL}>{ar.followedColChange}</div>
                <div className={CELL}>{ar.overviewColAlert}</div>
                <div className={CELL}>{ar.overviewColAction}</div>
              </div>
              {book.alerts.map((row) => (
                <AlertRow key={row.symbol} row={row} onOpen={onOpenSymbol} onOpenSection={onOpenSection} />
              ))}
            </div>
          )
        ) : null}
      </section>
    </section>
  );
}

function ReadyRow({
  row,
  timing,
  highlighted = false,
  onOpen,
}: {
  row: OverviewReadyRow;
  timing: IctTimingResult | undefined;
  highlighted?: boolean;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const link = quoteLinkAttrs(useCanonicalQuote(row.symbol));
  return (
    <div
      dir="rtl"
      data-ready-row={row.symbol}
      data-ready-highlight={highlighted ? "1" : undefined}
      data-session-date={link["data-session-date"]}
      data-sync-status={row.unsynced ? "unsynced" : link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      className={`${ROW} ${READY_GRID} transition-colors duration-700 ${
        highlighted ? "bg-yellow-200 text-zinc-950" : "bg-zinc-950/40"
      }`}
    >
      <Slot label={ar.overviewColIdentity}>
        <IdentityCell name={row.name} symbol={row.symbol} onOpen={onOpen} />
      </Slot>
      <Slot label={ar.overviewColPrice}>
        <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-zinc-100" dir="ltr">
          {row.unsynced || row.price == null ? "-" : formatPrice(row.price)}
        </span>
        <UnsyncedPriceMark show={row.unsynced || row.price == null} />
      </Slot>
      <Slot label={ar.overviewColChange}>
        <ChangeText value={row.unsynced ? null : row.changePct} />
      </Slot>
      <Slot label={ar.overviewColReason}>
        <Badge text={row.reason.split(" · ")[0] ?? row.reason} tone="ready" />
      </Slot>
      <Slot label={ar.overviewColIct}>
        <IctBadge result={timing} />
      </Slot>
      <Slot label={ar.overviewColIchimoku}>
        <IchimokuNote symbol={row.symbol} />
      </Slot>
      <Slot label={ar.overviewColEntry}>
        <PlanNum value={row.entry} />
      </Slot>
      <Slot label={ar.overviewColTarget1}>
        <PlanNum value={row.target1} />
      </Slot>
      <Slot label={ar.overviewColTarget2}>
        <PlanNum value={row.target2} />
      </Slot>
      <Slot label={ar.overviewColStop}>
        <PlanNum value={row.stop} />
      </Slot>
    </div>
  );
}

function WatchRow({
  row,
  onOpen,
}: {
  row: OverviewWatchRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const link = quoteLinkAttrs(useCanonicalQuote(row.symbol));
  return (
    <div
      dir="rtl"
      data-session-date={link["data-session-date"]}
      data-sync-status={row.unsynced ? "unsynced" : link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      className={`${ROW} ${WATCH_GRID} bg-zinc-950/40`}
    >
      <Slot label={ar.overviewColIdentity}>
        <IdentityCell name={row.name} symbol={row.symbol} onOpen={onOpen} />
      </Slot>
      <Slot label={ar.overviewColPrice}>
        <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-zinc-100" dir="ltr">
          {row.unsynced || row.price == null ? "-" : formatPrice(row.price)}
        </span>
        <UnsyncedPriceMark show={row.unsynced || row.price == null} />
      </Slot>
      <Slot label={ar.overviewColChange}>
        <ChangeText value={row.unsynced ? null : row.changePct} />
      </Slot>
      <Slot label={ar.overviewColStatus}>
        {row.rebound === "—" ? (
          <span className="cursor-help text-[10px] text-zinc-500" title={row.reboundTitle}>
            —
          </span>
        ) : (
          <Badge text={row.rebound} tone={reboundTone(row.rebound)} title={`${row.reboundTitle} · ${row.reason}`} />
        )}
      </Slot>
      <Slot label={ar.overviewColLevel}>
        <span className="max-w-full truncate whitespace-nowrap font-mono text-[10px] tabular-nums text-zinc-300" dir="ltr" title={row.triggerLabel}>
          {row.triggerLabel}
        </span>
      </Slot>
      <Slot label={ar.overviewColWarn}>
        {row.distributive ? <Badge text={ar.overviewDistributiveShort} tone="warn" /> : <span className="text-[10px] text-zinc-600">—</span>}
      </Slot>
    </div>
  );
}

function AlertRow({
  row,
  onOpen,
  onOpenSection,
}: {
  row: OverviewAlertRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
  onOpenSection?: (section: OverviewDeepLink) => void;
}) {
  return (
    <div dir="rtl" className={`${ROW} ${ALERT_GRID} ${row.tracked ? "bg-rose-500/10" : "bg-zinc-950/40"}`}>
      <Slot label={ar.overviewColIdentity}>
        <IdentityCell name={row.name} symbol={row.symbol} tracked={row.tracked} onOpen={onOpen} />
      </Slot>
      <Slot label={ar.followedColChange}>
        <ChangeText value={row.changePct} />
      </Slot>
      <Slot label={ar.overviewColAlert}>
        <Badge text={row.reason.split(" · ")[0] ?? row.reason} tone="alert" />
      </Slot>
      <Slot label={ar.overviewColAction}>
        <button
          type="button"
          onClick={() => onOpenSection?.(row.deepLink)}
          className="whitespace-nowrap rounded-full border border-zinc-600 px-2 py-0.5 text-[10px] font-bold text-sky-200"
        >
          {ar.overviewOpenRadar}
        </button>
      </Slot>
    </div>
  );
}
