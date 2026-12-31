"use client";

import { useMemo, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { EntryPriceMark, entryPriceClass } from "@/components/EntryPriceMark";
import { useBosQuality } from "@/hooks/useBosQuality";
import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { canonicalCloseFields } from "@/lib/quoteSession";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { ar } from "@/lib/ar";
import type { BosDirection, BosRow } from "@/lib/bosQuality";
import { bosTargets } from "@/lib/bosTargets";
import { nextBosSort, orderBosRows, type BosSort, type BosSortColumn } from "@/lib/bosTableSort";
import { formatPrice } from "@/lib/liquidity";
import { priceToneClass } from "@/components/priceToneClass";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { bosPriceTone } from "@/lib/priceTone";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const CELL = "overflow-hidden border border-zinc-600 px-0 py-1 align-middle text-[10px] sm:px-1 sm:text-xs";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

const COLUMNS: { id: BosSortColumn; label: string }[] = [
  { id: "name", label: ar.followedColCompany },
  { id: "symbol", label: ar.followedColSymbol },
  { id: "price", label: ar.bosLast },
  { id: "entry", label: ar.bosEntry },
  { id: "sweep", label: ar.bosSweep },
  { id: "level", label: ar.bosLevel },
  { id: "close", label: ar.bosClose },
  { id: "target1", label: "هدف 1" },
  { id: "target2", label: "هدف 2" },
  { id: "direction", label: ar.mobileColTrend },
];

export function BosQualityMark() {
  return (
    <span
      data-bos-badge
      className="inline-flex max-w-full rounded-full border border-sky-400/50 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-100"
    >
      {ar.bosBadge}
    </span>
  );
}

export function BosQualityCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = useBosQuality(enabled);
  const [sort, setSort] = useState<BosSort | null>(null);
  const filtered = useMemo(
    () => rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [rows, shariahFilter],
  );
  const cards = useMemo(() => orderBosRows(filtered, null), [filtered]);
  const tableRows = useMemo(() => orderBosRows(filtered, sort), [filtered, sort]);

  return (
    <section
      data-bos-quality
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <style>{`
        [data-bos-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-bos-table] th, [data-bos-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
        [data-bos-table] th button { white-space: normal; }
      `}</style>
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.bosTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.bosHint}</p>
      </div>
      {error && filtered.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && filtered.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.bosEmpty}</p>
      ) : (
        <>
        <div className="grid min-w-0 grid-cols-1 gap-3 min-[720px]:hidden">
          {cards.map((row) => (
            <BosCard key={row.symbol} row={row} onOpen={onOpenSymbol} />
          ))}
        </div>
        <div className="hidden w-full min-w-0 max-w-full overflow-x-hidden min-[720px]:block">
          <table data-bos-table className="w-full max-w-full table-fixed border-collapse text-center">
            <colgroup>
              <col className="w-[13%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[11%]" />
              <col className="w-[9%]" />
              <col className="w-[12%]" />
              <col className="w-[10%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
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
                        onClick={() => setSort((current) => nextBosSort(current, column.id))}
                        className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[9px] font-bold leading-tight sm:text-[11px] ${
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
                <BosRowView key={row.symbol} row={row} onOpen={onOpenSymbol} />
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
  );
}

function BosRowView({
  row,
  onOpen,
}: {
  row: BosRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const shownPrice = canonicalCloseFields(useCanonicalQuote(row.symbol)).price;
  const shown = shownPrice == null ? { ...row, lastPrice: Number.NaN } : { ...row, lastPrice: shownPrice };
  const bullish = shown.direction === "bullish";
  const tone = bullish ? "followed-up" : "followed-down";
  const name = shortCompanyName(shown.name) || shown.name;
  const targets = bosTargets(shown);
  const priceTone = bosPriceTone({ ...shown, target1: targets?.target1 ?? null });
  return (
    <tr data-bos-row={row.symbol} className="bg-zinc-950/40">
      <td data-bos-name className={CELL}>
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
      <td data-price-tone={priceTone ?? "none"} className={`${NUM} ${priceTone ? priceToneClass[priceTone] : ""}`} dir="ltr">
        {formatPrice(shown.lastPrice)}
        <StaleSnapshotBadge symbol={row.symbol} />
      </td>
      <td className={CELL}>
        <span
          data-entry-price
          dir="ltr"
          className={`inline-block max-w-full rounded border px-0.5 font-mono text-[9px] font-black tabular-nums leading-tight sm:text-xs ${entryPriceClass}`}
        >
          {formatPrice(row.bosClose)}
        </span>
      </td>
      <td className={`${NUM} text-sky-100`} dir="ltr">
        {formatPrice(row.sweep)}
      </td>
      <td className={NUM} dir="ltr">
        {formatPrice(row.bos)}
      </td>
      <td className={`${NUM} font-bold ${tone}`} dir="ltr">
        {formatPrice(row.bosClose)}
      </td>
      <td className={`${NUM} font-bold ${tone}`} dir="ltr">
        {targets ? formatPrice(targets.target1) : "—"}
      </td>
      <td className={`${NUM} font-bold ${tone}`} dir="ltr">
        {targets ? formatPrice(targets.target2) : "—"}
      </td>
      <td className={CELL}>
        <span data-bos-direction={row.direction} className={`text-[10px] font-bold sm:text-xs ${tone}`}>
          {directionLabel(row.direction)}
        </span>
      </td>
    </tr>
  );
}

function BosCard({
  row,
  onOpen,
}: {
  row: BosRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const shownPrice = canonicalCloseFields(useCanonicalQuote(row.symbol)).price;
  const shown = shownPrice == null ? { ...row, lastPrice: Number.NaN } : { ...row, lastPrice: shownPrice };
  const bullish = shown.direction === "bullish";
  const cardTargets = bosTargets(shown);
  const targetTone = bullish ? "followed-up" : "followed-down";
  return (
    <article className="flex min-w-0 flex-col gap-3 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 text-center">
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0 max-w-full">
          <CompanyName symbol={row.symbol} name={row.name} />
        </button>
        <BosQualityMark />
        <span
          data-bos-direction={row.direction}
          className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold ${
            bullish
              ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-100"
              : "border-rose-400/60 bg-rose-500/15 text-rose-100"
          }`}
        >
          {directionLabel(row.direction)}
        </span>
      </div>
      <p className="text-xs text-zinc-400">
        {ar.bosLast}{" "}
        <span dir="ltr" className="font-mono font-bold text-zinc-100">
          {formatPrice(shown.lastPrice)}
        </span>{" "}
        <StaleSnapshotBadge symbol={row.symbol} />
      </p>
      <EntryPriceMark label={ar.bosEntry} value={formatPrice(row.bosClose)} />
      <dl className="grid min-w-0 grid-cols-2 gap-2">
        <Level label={ar.bosSweep} value={formatPrice(row.sweep)} tone="text-sky-100" />
        <Level label={ar.bosLevel} value={formatPrice(row.bos)} />
        <Level label={ar.bosClose} value={formatPrice(row.bosClose)} tone={bullish ? "text-emerald-200" : "text-rose-200"} />
        <Level label="هدف 1" value={cardTargets ? formatPrice(cardTargets.target1) : "—"} tone={targetTone} />
        <Level label="هدف 2" value={cardTargets ? formatPrice(cardTargets.target2) : "—"} tone={targetTone} />
      </dl>
    </article>
  );
}

function Level({ label, value, tone = "text-zinc-50" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/80 px-2 py-2">
      <dt className="text-[11px] leading-snug text-zinc-500">{label}</dt>
      <dd className={`mt-1 break-words font-mono text-sm font-bold tabular-nums ${tone}`} dir="ltr">
        {value}
      </dd>
    </div>
  );
}

function directionLabel(direction: BosDirection): string {
  return direction === "bullish" ? ar.bosBull : ar.bosBear;
}
