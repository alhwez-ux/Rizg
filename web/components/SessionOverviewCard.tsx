"use client";

import { useMemo } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { IctTimingPill } from "@/components/IctTimingPill";
import { useIchimokuFallback } from "@/hooks/useIchimokuFallback";
import { useSessionOverview } from "@/hooks/useSessionOverview";
import { ar } from "@/lib/ar";
import { formatIndexPoints } from "@/lib/indexStructure";
import { formatSessionDay } from "@/lib/lastUpdate";
import { formatPercent, formatPrice } from "@/lib/liquidity";
import { formatLiquidityAmount } from "@/lib/marketLiquidity";
import type { OverviewAlertRow, OverviewDeepLink, OverviewReadyRow, OverviewWatchRow } from "@/lib/sessionOverview";
import type { IctTimingResult } from "@/lib/ictTiming";
import type { ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

function IchimokuNote({ symbol }: { symbol: string }) {
  const reading = useIchimokuFallback(symbol, true);
  const trend = reading?.trend ?? null;
  const label = trend === "up" ? "صاعد" : trend === "down" ? "هابط" : trend === "range" ? "تذبذب" : "—";
  const tone = trend === "up" ? "followed-up" : trend === "down" ? "followed-down" : trend === "range" ? "text-orange-300" : "text-zinc-500";
  return (
    <span title={reading?.note || "الأشيميكو"} className={`cursor-help text-[10px] font-bold ${tone}`}>
      {label}
    </span>
  );
}

function ChangeCell({ value }: { value: number | null }) {
  const tone = value == null ? "text-zinc-400" : value > 0 ? "followed-up" : value < 0 ? "followed-down" : "text-zinc-300";
  return (
    <span className={`font-mono text-xs tabular-nums ${tone}`} dir="ltr">
      {value == null ? "—" : formatPercent(value, 2)}
    </span>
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
  const sessionLabel = formatSessionDay(book.sessionDate) ?? book.sessionDate;
  const liquidity = book.liquidity != null ? formatLiquidityAmount(book.liquidity) : null;
  const tasiChange = book.tasi.changePercent;
  const tasiTone = tasiChange == null ? "text-zinc-200" : tasiChange > 0 ? "followed-up" : tasiChange < 0 ? "followed-down" : "text-zinc-200";

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <section
      data-session-overview
      className="min-w-0 max-w-full space-y-4 overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-3 text-zinc-100 shadow-glow sm:p-5"
    >
      <div className="text-center">
        <h2 className="text-xl font-bold text-zinc-50">{ar.overviewTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{ar.overviewHint}</p>
      </div>

      <div
        data-overview-pulse
        className="flex w-full min-w-0 flex-wrap items-center justify-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950/70 px-2 py-2"
      >
        <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700 px-2 py-0.5 text-[11px] font-bold">
          {ar.tasiIndex}
          <span className={`font-mono tabular-nums ${tasiTone}`} dir="ltr">
            {book.tasi.value == null ? "—" : formatIndexPoints(book.tasi.value)}
          </span>
          <ChangeCell value={tasiChange} />
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700 px-2 py-0.5 text-[11px] font-bold">
          {ar.overviewLiquidity}
          <span className="font-mono tabular-nums text-zinc-100" dir="ltr">
            {liquidity ? `${liquidity.amount} ${liquidity.unit}` : "—"}
          </span>
        </span>
        <span className="inline-flex items-center gap-1 rounded-full border border-zinc-700 px-2 py-0.5 text-[11px] font-bold">
          {ar.overviewSession}
          <span className="font-mono tabular-nums text-zinc-100" dir="ltr">
            {sessionLabel}
          </span>
        </span>
        {book.tapeLate ? (
          <span className="rounded-full border border-amber-400/50 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-100">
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
          onClick={() => scrollTo("overview-alerts")}
          className="rounded-full border border-rose-400/40 bg-rose-500/10 px-2 py-0.5 text-[11px] font-bold text-rose-100"
        >
          {ar.overviewAlertCount}{" "}
          <span className="font-mono tabular-nums" dir="ltr">
            {book.alerts.length}
          </span>
        </button>
      </div>

      {book.error && book.ready.length === 0 && book.watch.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{book.error}</p>
      ) : null}

      <section id="overview-ready" data-overview-ready className="space-y-2">
        <h3 className="text-sm font-bold text-emerald-100">{ar.overviewReadyTitle}</h3>
        {book.loading ? (
          <DataSkeleton kind="table" rows={3} />
        ) : book.ready.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-800 px-3 py-6 text-center text-xs text-zinc-500">{ar.overviewReadyEmpty}</p>
        ) : (
          <ul className="space-y-2">
            {book.ready.map((row) => (
              <ReadyRow key={row.symbol} row={row} timing={book.ict.get(row.symbol)} onOpen={onOpenSymbol} />
            ))}
          </ul>
        )}
      </section>

      <section id="overview-watch" data-overview-watch className="space-y-2">
        <h3 className="text-sm font-bold text-amber-100">{ar.overviewWatchTitle}</h3>
        {book.watch.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-800 px-3 py-6 text-center text-xs text-zinc-500">{ar.overviewWatchEmpty}</p>
        ) : (
          <ul className="space-y-2">
            {book.watch.map((row) => (
              <WatchRow key={row.symbol} row={row} onOpen={onOpenSymbol} />
            ))}
          </ul>
        )}
      </section>

      <section id="overview-alerts" data-overview-alerts className="space-y-2">
        <h3 className="text-sm font-bold text-rose-100">{ar.overviewAlertTitle}</h3>
        {book.alerts.length === 0 ? (
          <p className="rounded-xl border border-dashed border-zinc-800 px-3 py-4 text-center text-xs text-zinc-500">{ar.overviewAlertEmpty}</p>
        ) : (
          <ul className="flex w-full min-w-0 flex-col gap-1.5">
            {book.alerts.map((row) => (
              <AlertRow key={row.symbol} row={row} onOpen={onOpenSymbol} onOpenSection={onOpenSection} />
            ))}
          </ul>
        )}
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
  const name = shortCompanyName(row.name) || row.name;
  return (
    <li className="grid min-w-0 grid-cols-2 gap-2 rounded-xl border border-emerald-500/20 bg-zinc-950/50 px-2 py-2 text-center sm:grid-cols-6">
      <button
        type="button"
        title={row.name}
        onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
        className="col-span-2 min-w-0 text-sm font-bold text-zinc-50 sm:col-span-1"
      >
        {name}
        <span className="mt-0.5 block font-mono text-[10px] tabular-nums text-zinc-400" dir="ltr">
          {row.symbol}
        </span>
      </button>
      <div>
        <p className="font-mono text-xs tabular-nums text-zinc-100" dir="ltr">
          {formatPrice(row.price)}
        </p>
        <ChangeCell value={row.changePct} />
      </div>
      <div className="flex flex-col items-center gap-1">
        <span className="rounded-full border border-emerald-400/40 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-bold text-emerald-100">
          {row.reason}
        </span>
        <IctTimingPill result={timing} />
      </div>
      <IchimokuNote symbol={row.symbol} />
      <p className="font-mono text-[10px] tabular-nums text-zinc-300" dir="ltr">
        {ar.overviewEntry} {row.entry == null ? "—" : formatPrice(row.entry)}
        <span className="mt-0.5 block">
          {ar.overviewStop} {row.stop == null ? "—" : formatPrice(row.stop)}
        </span>
      </p>
    </li>
  );
}

function WatchRow({
  row,
  onOpen,
}: {
  row: OverviewWatchRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const name = shortCompanyName(row.name) || row.name;
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/20 bg-zinc-950/50 px-2 py-2">
      <button
        type="button"
        title={row.name}
        onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
        className="min-w-0 text-sm font-bold text-zinc-50"
      >
        {name}{" "}
        <span className="font-mono text-[10px] tabular-nums text-zinc-400" dir="ltr">
          {row.symbol}
        </span>
      </button>
      <span className="font-mono text-xs tabular-nums text-zinc-100" dir="ltr">
        {formatPrice(row.price)}
      </span>
      <ChangeCell value={row.changePct} />
      <span className="rounded-full border border-amber-400/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-100">
        {row.reason}
      </span>
      <span className="font-mono text-[10px] tabular-nums text-zinc-300" dir="ltr">
        {row.triggerLabel}
      </span>
    </li>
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
  const name = useMemo(() => shortCompanyName(row.name) || row.name, [row.name]);
  return (
    <li
      className={`flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border px-2 py-1.5 ${
        row.tracked ? "border-rose-300/70 bg-rose-500/15" : "border-rose-500/25 bg-zinc-950/50"
      }`}
    >
      <button
        type="button"
        title={row.name}
        onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
        className="min-w-0 text-xs font-bold text-zinc-50"
      >
        {row.tracked ? <span className="me-1 text-[10px] text-rose-200">{ar.overviewTracked}</span> : null}
        {name}{" "}
        <span className="font-mono tabular-nums text-zinc-400" dir="ltr">
          {row.symbol}
        </span>
      </button>
      <ChangeCell value={row.changePct} />
      <span className="rounded-full border border-rose-400/40 px-1.5 py-0.5 text-[10px] font-bold text-rose-100">{row.reason}</span>
      <button
        type="button"
        onClick={() => onOpenSection?.(row.deepLink)}
        className="rounded-full border border-zinc-600 px-2 py-0.5 text-[10px] font-bold text-sky-200"
      >
        {ar.overviewOpenRadar}
      </button>
    </li>
  );
}
