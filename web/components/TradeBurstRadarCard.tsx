"use client";

import { useMemo, useState } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { IctTimingPill } from "@/components/IctTimingPill";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { useIctTiming } from "@/hooks/useIctTiming";
import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { useTradeBurstRadar } from "@/hooks/useTradeBurstRadar";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { ar } from "@/lib/ar";
import { quoteLinkAttrs } from "@/lib/quoteSession";
import { formatPercent, formatPrice } from "@/lib/liquidity";
import type { IctTimingResult } from "@/lib/ictTiming";
import type { ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";
import {
  nextTradeBurstClassSort,
  orderTradeBurstRows,
  TRADE_BURST_LABEL,
  type TradeBurstClass,
  type TradeBurstClassSort,
  type TradeBurstRow,
} from "@/lib/tradeBurstRadar";

const CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[10px] sm:px-1 sm:text-xs";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

const CLASS_TONE: Record<TradeBurstClass, string> = {
  confirmed: "border-emerald-400/50 bg-emerald-500/15 text-emerald-100",
  watch: "border-amber-400/50 bg-amber-500/15 text-amber-100",
  distributive: "border-rose-400/50 bg-rose-500/15 text-rose-100",
};

function metric(value: number | null, digits = 2, suffix = ""): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}${suffix}`;
}

export function TradeBurstRadarCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { rows, loading, error, live, asOf } = useTradeBurstRadar(enabled, shariahFilter);
  const [classSort, setClassSort] = useState<TradeBurstClassSort | null>(null);
  const ordered = useMemo(() => orderTradeBurstRows(rows, classSort), [classSort, rows]);
  const ictHints = useMemo(() => {
    const hints = new Map<string, { unsynced?: boolean; vwap?: number | null }>();
    for (const row of rows) hints.set(row.symbol, { unsynced: row.unsynced, vwap: row.vwapProxy });
    return hints;
  }, [rows]);
  const ictTiming = useIctTiming(
    useMemo(() => rows.map((row) => row.symbol), [rows]),
    enabled,
    ictHints,
  );

  return (
    <section
      data-trade-burst
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-amber-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <style>{`
        [data-trade-burst-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-trade-burst-table] th, [data-trade-burst-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
      `}</style>
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.tradeBurstTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{ar.tradeBurstHint}</p>
        <p className="mt-1 text-[11px] text-zinc-500">
          {live ? ar.tradeBurstLive : ar.tradeBurstCached}
          {asOf ? ` · ${asOf}` : ""}
        </p>
      </div>
      {error && rows.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading ? (
        <DataSkeleton kind="table" rows={4} />
      ) : rows.length === 0 ? (
        <>
          <QuoteSyncHint pending={!live} />
          <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.tradeBurstEmpty}</p>
        </>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-hidden">
          <QuoteSyncHint pending={rows.some((row) => row.unsynced || row.price == null)} />
          <table data-trade-burst-table className="w-full max-w-full table-fixed border-collapse text-center">
            <colgroup>
              <col className="w-[16%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[8%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[8%]" />
              <col className="w-[11%]" />
              <col className="w-[14%]" />
            </colgroup>
            <thead>
              <tr className="text-[9px] font-bold text-zinc-300 sm:text-[11px]">
                <th className="border border-zinc-600 px-0.5 py-1">{ar.followedColCompany}</th>
                <th className="border border-zinc-600 px-0.5 py-1">{ar.followedColSymbol}</th>
                <th className="border border-zinc-600 px-0.5 py-1">{ar.followedLive}</th>
                <th className="border border-zinc-600 px-0.5 py-1">{ar.followedColChange}</th>
                <th className="border border-zinc-600 px-0.5 py-1">RVOL</th>
                <th className="border border-zinc-600 px-0.5 py-1">{ar.tradeBurstRate}</th>
                <th className="border border-zinc-600 px-0.5 py-1">{ar.tradeBurstAvg}</th>
                <th className="border border-zinc-600 px-0.5 py-1">{ar.tradeBurstBuy}</th>
                <th
                  className="border border-zinc-600 px-0.5 py-1"
                  aria-sort={classSort === "asc" ? "ascending" : classSort === "desc" ? "descending" : "none"}
                >
                  <button
                    type="button"
                    onClick={() => setClassSort((current) => nextTradeBurstClassSort(current))}
                    className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[8px] font-bold leading-tight sm:text-[10px] ${
                      classSort ? "text-sky-200" : "text-zinc-300"
                    }`}
                  >
                    <span aria-hidden className="h-2 text-[8px] leading-none text-sky-300">
                      {classSort === "asc" ? "▲" : classSort === "desc" ? "▼" : ""}
                    </span>
                    <span>{ar.tradeBurstClass}</span>
                  </button>
                </th>
                <th className="border border-zinc-600 px-0.5 py-1">{ar.tradeBurstNote}</th>
              </tr>
            </thead>
            <tbody>
              {ordered.map((row) => (
                <TradeBurstRowView key={row.symbol} row={row} timing={ictTiming.get(row.symbol)} onOpen={onOpenSymbol} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function TradeBurstRowView({
  row,
  timing,
  onOpen,
}: {
  row: TradeBurstRow;
  timing: IctTimingResult | undefined;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const name = shortCompanyName(row.name) || row.name;
  const quote = useCanonicalQuote(row.symbol);
  const link = quoteLinkAttrs(quote);
  const changeClass = row.changePct == null ? "" : row.changePct > 0 ? "followed-up" : row.changePct < 0 ? "followed-down" : "";
  return (
    <tr
      data-trade-burst-row={row.symbol}
      data-session-date={link["data-session-date"]}
      data-sync-status={row.unsynced ? "unsynced" : link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      className="bg-zinc-950/40"
    >
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full min-w-0 whitespace-normal break-words text-[10px] font-bold leading-tight text-zinc-50 sm:text-xs"
        >
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={NUM} dir="ltr">
        {row.unsynced || row.price == null ? "-" : formatPrice(row.price)}
        <UnsyncedPriceMark show={row.unsynced || row.price == null} />
        <StaleSnapshotBadge symbol={row.symbol} />
      </td>
      <td className={`${NUM} ${changeClass}`} dir="ltr">
        {row.unsynced || row.changePct == null ? "-" : formatPercent(row.changePct, 2)}
      </td>
      <td className={NUM} dir="ltr">
        {metric(row.rvol, 2, "×")}
      </td>
      <td className={NUM} dir="ltr">
        {metric(row.tradesPerMin, 1)}
      </td>
      <td className={NUM} dir="ltr">
        {row.avgTradeValue == null ? "—" : Math.round(row.avgTradeValue).toLocaleString("en-US")}
      </td>
      <td className={NUM} dir="ltr">
        {row.buyShare == null ? "—" : `${Math.round(row.buyShare * 100)}%`}
      </td>
      <td className={CELL}>
        <span className={`inline-block max-w-full whitespace-normal break-words rounded-full border px-1.5 py-0.5 text-[9px] font-bold leading-tight sm:text-[10px] ${CLASS_TONE[row.klass]}`}>
          {TRADE_BURST_LABEL[row.klass]}
        </span>
      </td>
      <td className={CELL}>
        <span className="whitespace-normal break-words text-[9px] leading-tight text-zinc-400 sm:text-[10px]">
          {row.unsynced ? "غير متزامن" : row.fallbacks[0] ?? "—"}
        </span>
        <IctTimingPill
          result={timing}
          blocker={row.unsynced ? "غير متزامن" : row.klass === "distributive" ? "تحذير: انفجار تصريفي" : null}
        />
      </td>
    </tr>
  );
}
