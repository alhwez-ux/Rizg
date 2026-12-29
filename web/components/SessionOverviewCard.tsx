"use client";

import { useState } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { IctTimingPill } from "@/components/IctTimingPill";
import { useIchimokuFallback } from "@/hooks/useIchimokuFallback";
import { useSessionOverview } from "@/hooks/useSessionOverview";
import { ar } from "@/lib/ar";
import { formatPercent, formatPrice } from "@/lib/liquidity";
import type { OverviewAlertRow, OverviewDeepLink, OverviewReadyRow, OverviewWatchRow } from "@/lib/sessionOverview";
import type { IctTimingResult } from "@/lib/ictTiming";
import type { ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const TH = "border border-zinc-700/80 px-1 py-1 text-[10px] font-bold text-zinc-300";
const TD = "border border-zinc-800 px-1 py-1 align-middle text-[11px]";
const NUM = `${TD} whitespace-nowrap font-mono tabular-nums`;

function IchimokuNote({ symbol }: { symbol: string }) {
  const reading = useIchimokuFallback(symbol, true);
  const trend = reading?.trend ?? null;
  const label = trend === "up" ? "صاعد" : trend === "down" ? "هابط" : trend === "range" ? "تذبذب" : "—";
  const tone = trend === "up" ? "followed-up" : trend === "down" ? "followed-down" : trend === "range" ? "text-orange-300" : "text-zinc-500";
  return (
    <span title={reading?.note || "الأشيميكو"} className={`cursor-help whitespace-nowrap text-[10px] font-bold ${tone}`}>
      {label}
    </span>
  );
}

function ChangeCell({ value }: { value: number | null }) {
  const tone = value == null ? "text-zinc-400" : value > 0 ? "followed-up" : value < 0 ? "followed-down" : "text-zinc-300";
  return (
    <span className={`font-mono text-[11px] tabular-nums ${tone}`} dir="ltr">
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
    <span className={`inline-block max-w-full truncate whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none ${cls}`}>
      {text}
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
  const [alertsOpen, setAlertsOpen] = useState(false);

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <section
      data-session-overview
      className="min-w-0 max-w-full space-y-3 overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-3 text-zinc-100 shadow-glow sm:p-4"
    >
      <div className="text-center">
        <h2 className="text-lg font-bold text-zinc-50">{ar.overviewTitle}</h2>
      </div>

      <div data-overview-pulse className="flex w-full min-w-0 flex-wrap items-center justify-center gap-1.5">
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
          <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full min-w-[36rem] border-collapse text-center">
              <thead>
                <tr>
                  <th className={TH}>{ar.followedColCompany}</th>
                  <th className={TH}>{ar.followedColSymbol}</th>
                  <th className={TH}>{ar.followedLive}</th>
                  <th className={TH}>{ar.followedColChange}</th>
                  <th className={TH}>{ar.tradeBurstClass}</th>
                  <th className={TH}>ICT</th>
                  <th className={TH}>أشيموكو</th>
                  <th className={TH}>{ar.overviewEntry}</th>
                  <th className={TH}>{ar.overviewStop}</th>
                </tr>
              </thead>
              <tbody>
                {book.ready.map((row) => (
                  <ReadyRow key={row.symbol} row={row} timing={book.ict.get(row.symbol)} onOpen={onOpenSymbol} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section id="overview-watch" data-overview-watch className="space-y-1.5">
        <h3 className="text-sm font-bold text-amber-100">{ar.overviewWatchTitle}</h3>
        {book.watch.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-800 px-3 py-4 text-center text-xs text-zinc-500">{ar.overviewWatchEmpty}</p>
        ) : (
          <div className="w-full min-w-0 overflow-x-auto">
            <table className="w-full min-w-[32rem] border-collapse text-center">
              <thead>
                <tr>
                  <th className={TH}>{ar.followedColCompany}</th>
                  <th className={TH}>{ar.followedColSymbol}</th>
                  <th className={TH}>{ar.followedLive}</th>
                  <th className={TH}>{ar.followedColChange}</th>
                  <th className={TH}>{ar.tradeBurstClass}</th>
                  <th className={TH}>{ar.overviewEntry}</th>
                </tr>
              </thead>
              <tbody>
                {book.watch.map((row) => (
                  <WatchRow key={row.symbol} row={row} onOpen={onOpenSymbol} />
                ))}
              </tbody>
            </table>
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
            <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full min-w-[28rem] border-collapse text-center">
                <thead>
                  <tr>
                    <th className={TH}>{ar.followedColCompany}</th>
                    <th className={TH}>{ar.followedColSymbol}</th>
                    <th className={TH}>{ar.followedColChange}</th>
                    <th className={TH}>{ar.tradeBurstClass}</th>
                    <th className={TH}>{ar.overviewOpenRadar}</th>
                  </tr>
                </thead>
                <tbody>
                  {book.alerts.map((row) => (
                    <AlertRow key={row.symbol} row={row} onOpen={onOpenSymbol} onOpenSection={onOpenSection} />
                  ))}
                </tbody>
              </table>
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
  const name = shortCompanyName(row.name) || row.name;
  return (
    <tr className="bg-zinc-950/40">
      <td className={TD}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full truncate text-[11px] font-bold text-zinc-50"
        >
          {name}
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={NUM} dir="ltr">
        {formatPrice(row.price)}
      </td>
      <td className={TD}>
        <ChangeCell value={row.changePct} />
      </td>
      <td className={TD}>
        <Badge text={row.reason.split(" · ")[0] ?? row.reason} tone="ready" />
      </td>
      <td className={TD}>
        <IctTimingPill result={timing} />
      </td>
      <td className={TD}>
        <IchimokuNote symbol={row.symbol} />
      </td>
      <td className={NUM} dir="ltr">
        {row.entry == null ? "—" : formatPrice(row.entry)}
      </td>
      <td className={NUM} dir="ltr">
        {row.stop == null ? "—" : formatPrice(row.stop)}
      </td>
    </tr>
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
    <tr className="bg-zinc-950/40">
      <td className={TD}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full truncate text-[11px] font-bold text-zinc-50"
        >
          {name}
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={NUM} dir="ltr">
        {formatPrice(row.price)}
      </td>
      <td className={TD}>
        <ChangeCell value={row.changePct} />
      </td>
      <td className={TD}>
        <span className="inline-flex max-w-full flex-nowrap items-center justify-center gap-1">
          <Badge text={row.reason.split(" · ")[0] ?? row.reason} tone="watch" />
          {row.distributive ? <Badge text={ar.overviewDistributiveShort} tone="warn" /> : null}
        </span>
      </td>
      <td className={`${NUM} whitespace-nowrap`} dir="ltr">
        {row.triggerLabel}
      </td>
    </tr>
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
  const name = shortCompanyName(row.name) || row.name;
  return (
    <tr className={row.tracked ? "bg-rose-500/10" : "bg-zinc-950/40"}>
      <td className={TD}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full truncate text-[11px] font-bold text-zinc-50"
        >
          {row.tracked ? <span className="me-1 text-[10px] text-rose-200">{ar.overviewTracked}</span> : null}
          {name}
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={TD}>
        <ChangeCell value={row.changePct} />
      </td>
      <td className={TD}>
        <Badge text={row.reason.split(" · ")[0] ?? row.reason} tone="alert" />
      </td>
      <td className={TD}>
        <button
          type="button"
          onClick={() => onOpenSection?.(row.deepLink)}
          className="whitespace-nowrap rounded-full border border-zinc-600 px-2 py-0.5 text-[10px] font-bold text-sky-200"
        >
          {ar.overviewOpenRadar}
        </button>
      </td>
    </tr>
  );
}
