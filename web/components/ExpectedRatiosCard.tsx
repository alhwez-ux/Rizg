"use client";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { ar } from "@/lib/ar";
import type { ExpectedRatioRow, ExpectedRatiosResponse } from "@/lib/expectedRatios";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

const MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

export function ExpectedRatiosCard({
  payload,
  loading,
  error,
  shariahFilter = "all",
  onOpenSymbol,
}: {
  payload: ExpectedRatiosResponse | null;
  loading?: boolean;
  error?: string | null;
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const rows = (payload?.data ?? []).filter((row) => passesShariahFilter(row.symbol, shariahFilter));
  const session = payload?.sessionDate ? arabicSessionDate(payload.sessionDate) : "";

  return (
    <section className="rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-5 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.expectedRatiosTitle}</h2>
        <p className="mx-auto mt-1 max-w-2xl text-xs leading-relaxed text-zinc-400">{ar.expectedRatiosHint}</p>
        <p className="mt-2 min-h-4 text-[11px] text-zinc-500">
          {payload?.sessionLabel || "\u00a0"}
          {session ? ` · إغلاق ${session}` : ""}
        </p>
      </div>
      {error && rows.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && rows.length === 0 ? (
        <DataSkeleton kind="grid" rows={2} />
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">
          {ar.expectedRatiosEmpty}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-3 text-start md:grid-cols-2">
          {rows.map((row) => (
            <RatioCard key={row.symbol} row={row} onOpen={onOpenSymbol} />
          ))}
        </div>
      )}
      <p className="mt-4 text-xs leading-relaxed text-zinc-500">{payload?.hint || ar.expectedRatiosHint}</p>
      <p className="mt-1 text-[11px] leading-5 text-zinc-500">{ar.disclaimer}</p>
    </section>
  );
}

function RatioCard({
  row,
  onOpen,
}: {
  row: ExpectedRatioRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  return (
    <article className="rounded-2xl border border-sky-500/25 bg-zinc-950/50 p-4 text-start">
      <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0 text-start">
        <CompanyName symbol={row.symbol} name={row.name} align="start" />
      </button>
      <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Metric label={ar.expectedRatiosConfidence} value={`${row.confidence}%`} tone="text-emerald-300" />
        <Metric label={ar.expectedRatiosGain} value={row.expectedLabel} tone="text-sky-200" />
        <Metric label={ar.expectedRatiosTrigger} value={row.triggerPrice} />
      </dl>
      {row.reason ? <p className="mt-3 text-xs leading-5 text-zinc-400">{row.reason}</p> : null}
    </article>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/40 px-3 py-2">
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd dir="ltr" className={`mt-1 text-start font-mono text-sm font-bold tabular-nums text-zinc-100 ${tone ?? ""}`}>
        {value}
      </dd>
    </div>
  );
}

function arabicSessionDate(iso: string): string {
  const [year, month, day] = iso.split("-").map((part) => Number(part));
  if (!year || !month || !day || month < 1 || month > 12) return iso;
  return `${day} ${MONTHS[month - 1]} ${year}`;
}
