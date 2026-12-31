"use client";

import { useMemo, useState } from "react";

import { entryPriceClass } from "@/components/EntryPriceMark";
import { DataSkeleton } from "@/components/DataSkeleton";
import { priceToneClass } from "@/components/priceToneClass";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { useAmdRadar } from "@/hooks/useAmdRadar";
import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { canonicalCloseFields } from "@/lib/quoteSession";
import { useBosQuality } from "@/hooks/useBosQuality";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { amdTargetNotice, type AmdRow, type AmdTargetKind } from "@/lib/amdRadar";
import { nextAmdSort, orderAmdRows, type AmdSort, type AmdSortColumn } from "@/lib/amdTableSort";
import { ar } from "@/lib/ar";
import { formatCompact, formatPrice } from "@/lib/liquidity";
import { amdPriceTone } from "@/lib/priceTone";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const BOS_LABEL = "BOS (كسر هيكل)";

const CELL = "overflow-hidden border border-zinc-600 px-0 py-1 align-middle text-[9px] leading-tight sm:px-0.5 sm:text-[11px]";
const NUM = `${CELL} font-mono tabular-nums`;

const COLUMNS: { id: AmdSortColumn; label: string }[] = [
  { id: "name", label: ar.followedColCompany },
  { id: "symbol", label: ar.followedColSymbol },
  { id: "price", label: ar.amdLast },
  { id: "phase", label: "الحالة" },
  { id: "range", label: ar.amdRange },
  { id: "sweep", label: ar.amdSweep },
  { id: "bms", label: ar.amdBms },
  { id: "zone", label: ar.amdZone },
  { id: "stop", label: ar.amdStop },
  { id: "target", label: ar.amdTarget },
  { id: "status", label: "حالة الهدف" },
];

export function AmdRadarCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = useAmdRadar(enabled);
  const { rows: bosRows } = useBosQuality(enabled);
  const bosSymbols = useMemo(() => new Set(bosRows.map((row) => row.symbol)), [bosRows]);
  const [sort, setSort] = useState<AmdSort | null>(null);
  const filtered = useMemo(
    () => rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [rows, shariahFilter],
  );
  const tableRows = useMemo(() => orderAmdRows(filtered, sort), [filtered, sort]);
  useTapeLastPrices(useMemo(() => filtered.map((row) => row.symbol), [filtered]));

  return (
    <section
      data-amd-radar
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <style>{`
        [data-amd-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-amd-table] th, [data-amd-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
        [data-amd-table] th button { white-space: normal; }
      `}</style>
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.amdTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.amdHint}</p>
      </div>
      {error && filtered.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && filtered.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.amdEmpty}</p>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-hidden">
          <table data-amd-table className="w-full max-w-full table-fixed border-collapse text-center">
            <colgroup>
              <col className="w-[12%]" />
              <col className="w-[7%]" />
              <col className="w-[8%]" />
              <col className="w-[7%]" />
              <col className="w-[11%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[12%]" />
              <col className="w-[8%]" />
              <col className="w-[8%]" />
              <col className="w-[10%]" />
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((column) => {
                  const active = sort?.column === column.id ? sort.dir : null;
                  return (
                    <th
                      key={column.id}
                      aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}
                      className="border border-zinc-600 px-0 py-1 align-middle"
                    >
                      <button
                        type="button"
                        onClick={() => setSort((current) => nextAmdSort(current, column.id))}
                        className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[8px] font-bold leading-tight sm:text-[10px] ${
                          active ? "text-sky-200" : "text-zinc-300"
                        }`}
                      >
                        <span aria-hidden className="h-2 text-[8px] leading-none text-sky-300">
                          {active === "asc" ? "▲" : active === "desc" ? "▼" : ""}
                        </span>
                        <span>{column.label}</span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row) => (
                <AmdRowView key={row.symbol} row={row} bos={bosSymbols.has(row.symbol)} onOpen={onOpenSymbol} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function AmdRowView({
  row,
  bos,
  onOpen,
}: {
  row: AmdRow;
  bos?: boolean;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const shownPrice = canonicalCloseFields(useCanonicalQuote(row.symbol)).price;
  const shown = shownPrice == null ? { ...row, lastPrice: Number.NaN } : shownPrice === row.lastPrice ? row : { ...row, lastPrice: shownPrice };
  const notice = amdTargetNotice(shown);
  const achieved = notice?.achieved === true;
  const ready = row.status === "entry";
  const name = shortCompanyName(row.name) || row.name;
  const tone = amdPriceTone(shown);
  const hint = targetHint(row.targetKind, row.rr);
  return (
    <tr data-amd-row={row.symbol} className="bg-zinc-950/40">
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full min-w-0 whitespace-normal break-words text-[9px] font-bold leading-tight text-zinc-50 sm:text-[11px]"
        >
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
        </button>
        {bos ? (
          <span
            data-bos-badge
            title={BOS_LABEL}
            className="mt-0.5 inline-flex max-w-full whitespace-normal rounded-full border border-sky-400/50 bg-sky-500/15 px-1 text-[8px] font-bold leading-tight text-sky-100"
          >
            {BOS_LABEL}
          </span>
        ) : null}
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td data-price-tone={tone ?? "none"} className={`${NUM} ${tone ? priceToneClass[tone] : ""}`} dir="ltr">
        {formatPrice(shown.lastPrice)}
        <StaleSnapshotBadge symbol={row.symbol} />
      </td>
      <td className={CELL}>
        <span data-amd-status={row.status} className={`font-bold ${ready ? "followed-up" : "text-amber-100"}`}>
          {ready ? ar.amdEntryReady : ar.amdWatch}
        </span>
      </td>
      <td className={`${CELL} whitespace-normal text-sky-100`} dir="ltr">
        <span className="font-mono tabular-nums">{formatPrice(row.rangeLow)}</span>
        <span className="px-0.5">–</span>
        <span className="font-mono tabular-nums">{formatPrice(row.rangeHigh)}</span>
      </td>
      <td className={`${NUM} text-amber-100`} dir="ltr">
        {formatPrice(row.sweep)}
      </td>
      <td className={NUM} dir="ltr">
        {formatPrice(row.bms)}
      </td>
      <td className={`${CELL} whitespace-normal text-sky-100`} dir="ltr">
        {row.entry != null ? (
          <span
            data-entry-price
            className={`mb-0.5 inline-block max-w-full rounded border px-0.5 font-mono text-[8px] font-black tabular-nums leading-tight sm:text-[10px] ${entryPriceClass}`}
          >
            {formatPrice(row.entry)}
          </span>
        ) : null}
        <span className="block font-mono tabular-nums">{formatPrice(row.fvgLow)}</span>
        <span className="block font-mono tabular-nums">{formatPrice(row.fvgHigh)}</span>
      </td>
      <td className={row.stop == null ? CELL : `${NUM} followed-down`} dir={row.stop == null ? undefined : "ltr"}>
        {row.stop == null ? "—" : formatPrice(row.stop)}
      </td>
      <td className={`${NUM} followed-up`} dir="ltr">
        {row.target == null ? "—" : formatPrice(row.target)}
        {hint ? <span className="mt-0.5 block whitespace-normal text-[8px] font-bold leading-tight text-zinc-400">{hint}</span> : null}
      </td>
      <td className={CELL}>
        <p
          data-amd-target={notice == null ? "none" : achieved ? "hit" : "pending"}
          data-amd-stop={notice?.stopHit ? "breached" : "clear"}
          className={`whitespace-normal break-words font-bold leading-tight ${
            achieved ? "followed-up" : notice?.stopHit ? "followed-down" : "text-amber-100"
          }`}
        >
          {notice == null ? "—" : achieved ? ar.fvgTargetHit : ar.fvgTargetPending}
        </p>
        {notice?.stopHit ? <p className="mt-0.5 whitespace-normal break-words text-[8px] font-bold followed-down">{ar.fvgStopBreached}</p> : null}
      </td>
    </tr>
  );
}

function targetHint(kind: AmdTargetKind, rr: number | null): string {
  const name = kind === "range" ? ar.amdRangeEdge : kind === "liquidity" ? ar.amdLiquidity : kind === "rr" ? ar.amdRrKind : "";
  const ratio = rr == null ? "" : `${formatCompact(rr)} : 1`;
  return [name, ratio].filter(Boolean).join(" · ");
}
