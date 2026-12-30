"use client";

import { useMemo, useState, type ReactNode } from "react";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { useCorrectionRadar } from "@/hooks/useCorrectionRadar";
import { useCanonicalQuote, useQuoteSession } from "@/hooks/useQuoteSession";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { canonicalCloseFields, quoteLinkAttrs } from "@/lib/quoteSession";
import { ar } from "@/lib/ar";
import {
  sortCorrectionRows,
  type CorrectionKind,
  type CorrectionRadarRow,
  type CorrectionSort,
} from "@/lib/correctionRadar";
import { formatPrice } from "@/lib/liquidity";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

type FilterKind = CorrectionKind | "all";

const BADGE_TONE: Record<CorrectionKind, string> = {
  approach: "border-orange-400/50 bg-orange-500/15 text-orange-100",
  rebound: "border-emerald-400/50 bg-emerald-500/15 text-emerald-100",
};

const SORT_CLASS =
  "h-6 w-full max-w-[8.5rem] cursor-pointer rounded-md border border-zinc-700 bg-zinc-950 px-1 text-[10px] font-semibold text-zinc-200 outline-none focus:border-orange-400/70";

function ColumnSort({ label, children }: { label: string; children: ReactNode }) {
  return <span className="inline-flex max-w-full flex-wrap items-center gap-1">{label}{children}</span>;
}

function SortMenu({
  id,
  label,
  value,
  onChange,
  children,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <select id={id} aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={SORT_CLASS}>
      {children}
    </select>
  );
}

function ariaSort(sort: CorrectionSort, column: "company" | "price" | "alert"): "none" | "ascending" | "descending" {
  if (sort.column !== column) return "none";
  if (sort.column === "alert") return sort.mode === "desc" ? "descending" : "ascending";
  return sort.direction === "desc" ? "descending" : "ascending";
}

function AlertBadge({ row }: { row: CorrectionRadarRow }) {
  const label = row.signal_kind === "approach" ? ar.correctionApproach : ar.correctionRebound;
  return (
    <span className={`inline-block w-fit max-w-full whitespace-normal break-words rounded-full border px-2.5 py-1 text-center text-xs font-bold leading-5 ${BADGE_TONE[row.signal_kind]}`}>
      {label}
    </span>
  );
}

export function CorrectionRadarCard({
  shariahFilter = "all",
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error, late } = useCorrectionRadar();
  const [filter, setFilter] = useState<FilterKind>("all");
  const [sort, setSort] = useState<CorrectionSort>({ column: "feed" });
  const scoped = useMemo(
    () => rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [rows, shariahFilter],
  );
  const filtered = useMemo(
    () => (filter === "all" ? scoped : scoped.filter((row) => row.signal_kind === filter)),
    [filter, scoped],
  );
  const visible = useMemo(() => sortCorrectionRows(filtered, sort), [filtered, sort]);
  useTapeLastPrices(useMemo(() => scoped.map((row) => row.symbol), [scoped]));
  const quoteSession = useQuoteSession();
  const quotesPending = scoped.some((row) => canonicalCloseFields(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase())).unsynced);
  const approachCount = scoped.filter((row) => row.signal_kind === "approach").length;
  const reboundCount = scoped.filter((row) => row.signal_kind === "rebound").length;

  return (
    <section className="w-full min-w-0 max-w-full rounded-2xl border border-orange-500/20 bg-tape-panel/90 p-4 text-zinc-100 shadow-glow sm:p-5">
      <div className="mb-5 border-b border-zinc-800 pb-4 text-center">
        <h2 className="text-xl font-bold text-zinc-50">{ar.correctionTitle}</h2>
        <p className="mx-auto mt-1 max-w-2xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.correctionHint}</p>
        {payload ? (
          <p className="mt-2 text-[11px] text-zinc-500">
            {approachCount} {ar.correctionFilterApproach} · {reboundCount} {ar.correctionFilterRebound}
          </p>
        ) : null}
      </div>

      {error && rows.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && rows.length === 0 ? (
        <DataSkeleton kind="table" rows={5} />
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-center text-sm text-zinc-500">{ar.correctionEmpty}</p>
      ) : (
        <>
          {late ? <p className="mb-3 text-center text-xs text-zinc-500">{ar.liveTicksUpdating}</p> : null}
          <QuoteSyncHint pending={quotesPending} />
          <div className="mb-4 flex flex-wrap items-center justify-center gap-2">
            {(
              [
                ["all", ar.correctionFilterAll],
                ["approach", ar.correctionFilterApproach],
                ["rebound", ar.correctionFilterRebound],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setFilter(id)}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  filter === id
                    ? "border-orange-400/50 bg-orange-500/15 text-orange-100"
                    : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {visible.length === 0 ? (
            <p className="py-8 text-center text-sm text-zinc-500">{ar.correctionEmpty}</p>
          ) : (
            <div className="min-w-0 max-w-full">
              <table className="block w-full border-collapse text-start md:table">
                <thead className="block md:table-header-group">
                  <tr className="mb-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 border-b border-zinc-800 pb-3 text-xs text-zinc-500 md:table-row">
                    <th className="min-w-[9rem] flex-1 p-1 font-medium md:table-cell md:p-3" aria-sort={ariaSort(sort, "company")}>
                      <ColumnSort label={ar.correctionColCompany}>
                        <SortMenu
                          id="correction-company-sort"
                          label={ar.correctionSortCompany}
                          value={sort.column === "company" ? `${sort.by}-${sort.direction}` : ""}
                          onChange={(value) => {
                            if (!value) {
                              setSort({ column: "feed" });
                              return;
                            }
                            const [by, direction] = value.split("-") as ["name" | "ticker", "asc" | "desc"];
                            setSort({ column: "company", by, direction });
                          }}
                        >
                          <option value="">{ar.correctionSortIdle}</option>
                          <option value="name-asc">{ar.correctionSortNameAsc}</option>
                          <option value="name-desc">{ar.correctionSortNameDesc}</option>
                          <option value="ticker-asc">{ar.correctionSortTickerAsc}</option>
                          <option value="ticker-desc">{ar.correctionSortTickerDesc}</option>
                        </SortMenu>
                      </ColumnSort>
                    </th>
                    <th className="min-w-[9rem] flex-1 p-1 font-medium md:table-cell md:p-3" aria-sort={ariaSort(sort, "price")}>
                      <ColumnSort label={ar.correctionColPrice}>
                        <SortMenu
                          id="correction-price-sort"
                          label={ar.correctionSortPrice}
                          value={sort.column === "price" ? sort.direction : ""}
                          onChange={(value) => setSort(value === "asc" || value === "desc" ? { column: "price", direction: value } : { column: "feed" })}
                        >
                          <option value="">{ar.correctionSortIdle}</option>
                          <option value="desc">{ar.correctionSortPriceDesc}</option>
                          <option value="asc">{ar.correctionSortPriceAsc}</option>
                        </SortMenu>
                      </ColumnSort>
                    </th>
                    <th className="min-w-[9rem] flex-1 p-1 font-medium md:table-cell md:p-3" aria-sort={ariaSort(sort, "alert")}>
                      <ColumnSort label={ar.correctionColAlert}>
                        <SortMenu
                          id="correction-alert-sort"
                          label={ar.correctionSortLabel}
                          value={sort.column === "alert" ? sort.mode : "default"}
                          onChange={(value) => {
                            if (value === "group" || value === "asc" || value === "desc") setSort({ column: "alert", mode: value });
                            else if (sort.column === "alert") setSort({ column: "feed" });
                          }}
                        >
                          <option value="default">{ar.correctionSortDefault}</option>
                          <option value="group">{ar.correctionSortGroup}</option>
                          <option value="asc">{ar.correctionSortAsc}</option>
                          <option value="desc">{ar.correctionSortDesc}</option>
                        </SortMenu>
                      </ColumnSort>
                    </th>
                    <th className="min-w-[9rem] flex-1 p-1 font-medium md:table-cell md:p-3">{ar.correctionColReasons}</th>
                  </tr>
                </thead>
                <tbody className="block md:table-row-group">
                  {visible.map((row) => (
                    <CorrectionPriceRow key={row.symbol} row={row} onOpenSymbol={onOpenSymbol} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function CorrectionPriceRow({
  row,
  onOpenSymbol,
}: {
  row: CorrectionRadarRow;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const quote = useCanonicalQuote(row.symbol);
  const last = canonicalCloseFields(quote).price;
  const link = quoteLinkAttrs(quote);
  return (
    <tr
      key={row.symbol}
      data-session-date={link["data-session-date"]}
      data-sync-status={link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      className="block border-b border-zinc-800/80 py-3 text-start md:table-row md:py-0 md:align-top"
    >
      <td className="block pb-1 md:table-cell md:p-3">
        <button
          type="button"
          onClick={() => onOpenSymbol?.({ symbol: row.symbol, name: row.name })}
          className="max-w-full text-start"
        >
          <CompanyName symbol={row.symbol} name={row.name} align="start" />
        </button>
      </td>
      <td className="block whitespace-nowrap pb-2 font-mono text-sm tabular-nums text-zinc-100 md:table-cell md:p-3" dir="ltr">
        {last == null ? "-" : formatPrice(last)}
        <UnsyncedPriceMark show={last == null} />
      </td>
      <td className="block pb-2 md:table-cell md:p-3">
        <AlertBadge row={row} />
      </td>
      <td className="block text-xs leading-5 break-words text-zinc-400 md:table-cell md:p-3">{row.reasons.join(" · ")}</td>
    </tr>
  );
}
