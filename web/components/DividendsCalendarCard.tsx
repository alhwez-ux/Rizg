"use client";

import { useMemo, useState } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { PureCrescent } from "@/components/PureCrescent";
import { ar } from "@/lib/ar";
import {
  formatRiyadhDate,
  formatRiyadhDateTime,
  isUpcomingEligibility,
  lastDividendsMeta,
  riyadhCalendarDate,
  type DividendRow,
} from "@/lib/dividends";
import { signedClass } from "@/lib/market-tone";

export function DividendsCalendarCard({
  rows,
  loading,
  error,
  hint,
  asOf,
  onOpen,
}: {
  rows: DividendRow[];
  loading?: boolean;
  error?: string | null;
  hint?: string;
  asOf?: string;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const today = riyadhCalendarDate();
  const upcoming = useMemo(
    () => rows.filter((row) => isUpcomingEligibility(row.eligibility_date, today)),
    [rows, today],
  );
  const archived = useMemo(
    () => rows.filter((row) => !isUpcomingEligibility(row.eligibility_date, today)),
    [rows, today],
  );
  const visible = archiveOpen ? [...upcoming, ...archived] : upcoming;
  const meta = lastDividendsMeta();
  const updatedAt = meta.updated_at;
  const sessionDate = asOf || meta.as_of || today;

  return (
    <section className="rounded-2xl border border-zinc-800/80 bg-tape-panel/90 p-5 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.dividendsTitle}</h2>
        <p className="mt-1 text-xs text-zinc-400">{ar.dividendsHint}</p>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
          {updatedAt ? (
            <p>
              {ar.dividendsUpdatedAt}{" "}
              <span className="tabular-nums" dir="ltr">
                {formatRiyadhDateTime(updatedAt)}
              </span>
            </p>
          ) : null}
          {sessionDate ? (
            <p>
              {ar.dividendsAsOf}{" "}
              <span className="tabular-nums" dir="ltr">
                {formatRiyadhDate(sessionDate)}
              </span>
            </p>
          ) : null}
        </div>
        {archived.length > 0 ? (
          <button
            type="button"
            onClick={() => setArchiveOpen((open) => !open)}
            className="mt-3 rounded-full border border-zinc-700 px-3 py-1 text-[11px] text-zinc-300 hover:border-zinc-500"
          >
            {archiveOpen ? ar.dividendsArchiveHide : ar.dividendsArchiveShow}
          </button>
        ) : null}
      </div>

      {error ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <DataSkeleton kind="table" rows={4} />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">
          {ar.dividendsEmpty}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-start text-sm">
            <thead>
              <tr className="border-b border-zinc-800 text-xs text-zinc-500">
                <th className="p-3 font-medium">{ar.dividendsColCompany}</th>
                <th className="p-3 font-medium">{ar.dividendsColSymbol}</th>
                <th className="p-3 font-medium">{ar.dividendsColCash}</th>
                <th className="p-3 font-medium">{ar.dividendsColEligibility}</th>
                <th className="p-3 font-medium">{ar.dividendsColPayment}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60">
              {visible.map((row) => {
                const expired = row.expired || !isUpcomingEligibility(row.eligibility_date, today);
                return (
                  <tr
                    key={`${row.symbol}-${row.eligibility_date}`}
                    className={`hover:bg-zinc-950/40 ${expired ? "opacity-70" : ""}`}
                  >
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
                        className="text-start font-semibold text-zinc-100 hover:text-emerald-300"
                      >
                        {row.name}
                        <PureCrescent symbol={row.symbol} />
                      </button>
                      <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
                        {row.sector ? <span>{row.sector}</span> : null}
                        {row.shariah_label ? (
                          <span
                            className={`rounded-full px-1.5 py-0.5 ${
                              row.shariah_label === "نقي"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-amber-500/15 text-amber-200"
                            }`}
                          >
                            {row.shariah_label}
                          </span>
                        ) : null}
                        {expired ? (
                          <span className="rounded-full bg-zinc-800 px-1.5 py-0.5 text-zinc-400">{ar.dividendsExpired}</span>
                        ) : null}
                      </p>
                    </td>
                    <td className="p-3 font-mono tabular-nums text-zinc-200" dir="ltr">
                      {row.symbol}
                    </td>
                    <td className={`p-3 font-mono tabular-nums font-semibold ${signedClass(row.cash_dividend)}`} dir="ltr">
                      {row.cash_dividend.toFixed(2)} {ar.dividendsCurrency}
                    </td>
                    <td className="p-3 font-mono tabular-nums text-amber-200" dir="ltr">
                      {formatRiyadhDate(row.eligibility_date)}
                      {row.days_to_eligibility === 0 ? (
                        <span className="ms-2 text-[11px] text-amber-100">{ar.dividendsToday}</span>
                      ) : null}
                    </td>
                    <td className="p-3 font-mono tabular-nums text-zinc-200" dir="ltr">
                      {formatRiyadhDate(row.payment_date)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-4 text-xs leading-relaxed text-zinc-500">{hint || ar.dividendsDropHint}</p>
    </section>
  );
}
