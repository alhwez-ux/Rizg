"use client";

import { useState, type ReactNode } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { useIchimokuFallback } from "@/hooks/useIchimokuFallback";
import { useSessionOverview } from "@/hooks/useSessionOverview";
import { ar } from "@/lib/ar";
import { ICT_TIMING_CHASE, ICT_TIMING_OK, ICT_TIMING_SYNC, ICT_TIMING_WAIT, type IctTimingResult } from "@/lib/ictTiming";
import { formatPercent, formatPrice } from "@/lib/liquidity";
import type { OverviewAlertRow, OverviewDeepLink, OverviewReadyRow, OverviewWatchRow } from "@/lib/sessionOverview";
import type { ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const HEAD = "hidden min-h-8 items-center border-b border-zinc-700/80 bg-zinc-950/70 px-1.5 py-1 text-[10px] font-bold text-zinc-300 md:grid";
const ROW = "grid min-h-[3.25rem] items-center gap-1 border-b border-zinc-800/90 px-1.5 py-1.5 last:border-b-0 md:min-h-11";
const CELL = "min-w-0 px-0.5 text-center";
const LABEL = "mb-0.5 block text-[9px] font-bold text-zinc-500 md:hidden";

const READY_GRID = "grid-cols-1 md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)_minmax(0,1.35fr)_minmax(0,0.75fr)_minmax(0,1.05fr)]";
const WATCH_GRID = "grid-cols-1 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,0.9fr)]";
const ALERT_GRID = "grid-cols-1 md:grid-cols-[minmax(0,1.55fr)_minmax(0,0.8fr)_minmax(0,1.35fr)_minmax(0,0.95fr)]";

const ICT_TONE: Record<IctTimingResult["status"], string> = {
  [ICT_TIMING_OK]: "border-emerald-400/50 bg-emerald-500/15 text-emerald-100",
  [ICT_TIMING_WAIT]: "border-amber-400/50 bg-amber-500/15 text-amber-100",
  [ICT_TIMING_CHASE]: "border-rose-400/50 bg-rose-500/15 text-rose-100",
  [ICT_TIMING_SYNC]: "border-zinc-600 bg-zinc-900/80 text-zinc-300",
};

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

function Badge({ text, tone }: { text: string; tone: "ready" | "watch" | "alert" | "warn" }) {
  const cls =
    tone === "ready"
      ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-100"
      : tone === "watch"
        ? "border-amber-400/40 bg-amber-500/10 text-amber-100"
        : tone === "warn"
          ? "border-rose-400/50 bg-rose-500/15 text-rose-100"
          : "border-rose-400/40 bg-rose-500/10 text-rose-100";
  return (
    <span className={`inline-flex max-w-full items-center whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none ${cls}`}>
      {text}
    </span>
  );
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
      {children}
    </div>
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
      </span>
      <span className="whitespace-nowrap font-mono text-[10px] tabular-nums text-zinc-400" dir="ltr">
        {symbol}
      </span>
    </button>
  );
}

function PriceCell({ price, changePct }: { price: number | null; changePct: number | null }) {
  return (
    <div className="flex min-w-0 flex-col items-center justify-center gap-0.5">
      <span className="whitespace-nowrap font-mono text-[11px] tabular-nums text-zinc-100" dir="ltr">
        {formatPrice(price)}
      </span>
      <ChangeText value={changePct} />
    </div>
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

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <section
      data-session-overview
      dir="rtl"
      className="min-w-0 max-w-full space-y-3 overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-3 text-zinc-100 shadow-glow sm:p-4"
    >
      <div className="text-center">
        <h2 className="text-lg font-bold text-zinc-50">{ar.overviewTitle}</h2>
      </div>

      <div data-overview-pulse className="flex w-full min-w-0 flex-wrap items-center justify-center gap-1.5">
        {book.tapeLate ? (
          <span className="whitespace-nowrap rounded-full border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-100">
            {ar.tapeLate}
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
          <div dir="rtl" className="w-full min-w-0 overflow-hidden rounded-lg border border-zinc-800">
            <div className={`${HEAD} ${READY_GRID}`}>
              <div className={CELL}>{ar.overviewColIdentity}</div>
              <div className={CELL}>{ar.overviewColPrice}</div>
              <div className={CELL}>{ar.overviewColReasonIct}</div>
              <div className={CELL}>{ar.overviewColIchimoku}</div>
              <div className={CELL}>{ar.overviewColPlan}</div>
            </div>
            {book.ready.map((row) => (
              <ReadyRow key={row.symbol} row={row} timing={book.ict.get(row.symbol)} onOpen={onOpenSymbol} />
            ))}
          </div>
        )}
      </section>

      <section id="overview-watch" data-overview-watch className="space-y-1.5">
        <h3 className="text-sm font-bold text-amber-100">{ar.overviewWatchTitle}</h3>
        {book.watch.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-800 px-3 py-4 text-center text-xs text-zinc-500">{ar.overviewWatchEmpty}</p>
        ) : (
          <div dir="rtl" className="w-full min-w-0 overflow-hidden rounded-lg border border-zinc-800">
            <div className={`${HEAD} ${WATCH_GRID}`}>
              <div className={CELL}>{ar.overviewColIdentity}</div>
              <div className={CELL}>{ar.overviewColPrice}</div>
              <div className={CELL}>{ar.overviewColStatus}</div>
              <div className={CELL}>{ar.overviewColWarn}</div>
            </div>
            {book.watch.map((row) => (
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
            <div dir="rtl" className="w-full min-w-0 overflow-hidden rounded-lg border border-zinc-800">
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
  onOpen,
}: {
  row: OverviewReadyRow;
  timing: IctTimingResult | undefined;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  return (
    <div dir="rtl" className={`${ROW} ${READY_GRID} bg-zinc-950/40`}>
      <Slot label={ar.overviewColIdentity}>
        <IdentityCell name={row.name} symbol={row.symbol} onOpen={onOpen} />
      </Slot>
      <Slot label={ar.overviewColPrice}>
        <PriceCell price={row.price} changePct={row.changePct} />
      </Slot>
      <Slot label={ar.overviewColReasonIct}>
        <div className="flex min-w-0 flex-col items-center justify-center gap-1">
          <Badge text={row.reason.split(" · ")[0] ?? row.reason} tone="ready" />
          <IctBadge result={timing} />
        </div>
      </Slot>
      <Slot label={ar.overviewColIchimoku}>
        <IchimokuNote symbol={row.symbol} />
      </Slot>
      <Slot label={ar.overviewColPlan}>
        <div className="flex min-w-0 flex-col items-center justify-center gap-0.5 font-mono text-[10px] tabular-nums text-zinc-200" dir="ltr">
          <span className="whitespace-nowrap">
            {ar.overviewEntry} {row.entry == null ? "—" : formatPrice(row.entry)}
          </span>
          <span className="whitespace-nowrap">
            {ar.overviewStop} {row.stop == null ? "—" : formatPrice(row.stop)}
          </span>
        </div>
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
  return (
    <div dir="rtl" className={`${ROW} ${WATCH_GRID} bg-zinc-950/40`}>
      <Slot label={ar.overviewColIdentity}>
        <IdentityCell name={row.name} symbol={row.symbol} onOpen={onOpen} />
      </Slot>
      <Slot label={ar.overviewColPrice}>
        <PriceCell price={row.price} changePct={row.changePct} />
      </Slot>
      <Slot label={ar.overviewColStatus}>
        <div className="flex min-w-0 flex-col items-center justify-center gap-1">
          <Badge text={row.reason.split(" · ")[0] ?? row.reason} tone="watch" />
          <span className="max-w-full truncate whitespace-nowrap font-mono text-[10px] tabular-nums text-zinc-300" dir="ltr" title={row.triggerLabel}>
            {row.triggerLabel}
          </span>
        </div>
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
