"use client";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { ar } from "@/lib/ar";
import type { ExpectedRatioRow, ExpectedRatiosResponse, OpeningSurpriseRow } from "@/lib/expectedRatios";
import { formatPrice } from "@/lib/liquidity";
import { signedClass } from "@/lib/market-tone";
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
  const surprises = (payload?.surprises ?? []).filter(
    (row) => passesShariahFilter(row.symbol, shariahFilter) && !rows.some((item) => item.symbol === row.symbol),
  );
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
      {error && rows.length === 0 && surprises.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && rows.length === 0 && surprises.length === 0 ? (
        <DataSkeleton kind="grid" rows={2} />
      ) : rows.length === 0 && surprises.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">
          {ar.expectedRatiosEmpty}
        </p>
      ) : (
        <div className="space-y-5">
          {rows.length > 0 ? (
            <div>
              {surprises.length > 0 ? (
                <h3 className="mb-3 text-sm font-bold text-sky-100">{ar.expectedRatiosPriorBadge}</h3>
              ) : null}
              <div className="grid grid-cols-1 items-stretch gap-4 text-start lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {rows.map((row) => (
                  <RatioCard key={row.symbol} row={row} onOpen={onOpenSymbol} />
                ))}
              </div>
            </div>
          ) : null}
          {surprises.length > 0 ? (
            <div>
              <h3 className="mb-3 text-sm font-bold text-amber-100">{ar.expectedRatiosSurpriseTitle}</h3>
              <div className="grid grid-cols-1 items-stretch gap-4 text-start lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {surprises.map((row) => (
                  <SurpriseCard key={row.symbol} row={row} onOpen={onOpenSymbol} />
                ))}
              </div>
            </div>
          ) : null}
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
    <article className="flex h-full min-w-0 flex-col rounded-2xl border border-sky-500/25 bg-zinc-950/50 p-4 text-start">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0 text-start">
          <CompanyName symbol={row.symbol} name={row.name} align="start" />
        </button>
        <span className="rounded-full border border-sky-400/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-100">
          {row.badge || ar.expectedRatiosPriorBadge}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2">
        <Metric label={ar.expectedRatiosReference} value={formatPrice(row.closePrice)} />
        <Metric label={ar.expectedRatiosTrigger} value={formatPrice(Number(row.triggerPrice))} tone="text-sky-100" />
        <Metric label={ar.expectedRatiosConfidence} value={`${row.confidence}%`} tone="text-emerald-300" />
        <Metric label={ar.expectedRatiosGain} value={row.expectedLabel} tone="text-sky-200" />
      </dl>
      {row.reboundBadge === ar.reboundCloseBadge ? (
        <div className="mt-3 whitespace-normal break-words" dir="rtl">
          <p className="whitespace-normal break-words text-sm font-bold leading-7 text-emerald-100">{row.reboundBadge}</p>
          <p className="mt-1 whitespace-normal break-words text-xs leading-6 text-zinc-200">
            {ar.reboundClosePrice}{" "}
            <span dir="ltr" className="font-mono font-bold tabular-nums">
              {exactPrice(row.closePrice)}
            </span>
            {" · "}
            {ar.reboundPriorClose}{" "}
            <span dir="ltr" className="font-mono font-bold tabular-nums">
              {exactPrice(row.previousClose)}
            </span>
            {" · "}
            {ar.reboundChange}{" "}
            <span dir="ltr" className={`font-mono font-bold tabular-nums ${signedClass(row.changePercent)}`}>
              {exactChange(row.changePercent)}
            </span>
          </p>
        </div>
      ) : null}
      {row.reason ? <p className="mt-3 whitespace-normal break-words text-xs leading-5 text-zinc-400">{row.reason}</p> : null}
    </article>
  );
}

function SurpriseCard({
  row,
  onOpen,
}: {
  row: OpeningSurpriseRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const move = `${row.changePercent > 0 ? "+" : ""}${row.changePercent.toFixed(2)}%`;
  const liquidity = row.liquidityMultiple == null ? "—" : `${row.liquidityMultiple.toFixed(1)}×`;
  return (
    <article className="flex h-full min-w-0 flex-col rounded-2xl border border-amber-400/30 bg-amber-500/5 p-4 text-start">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0 text-start">
          <CompanyName symbol={row.symbol} name={row.name} align="start" />
        </button>
        <span className="rounded-full border border-amber-300/40 bg-amber-400/10 px-2 py-0.5 text-[10px] font-bold text-amber-100">
          {row.badge || ar.expectedRatiosSurpriseTitle}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Metric label={ar.expectedRatiosLivePrice} value={formatPrice(row.lastPrice)} tone="text-amber-100" />
        <Metric label={ar.expectedRatiosSurge} value={move} tone={signedClass(row.changePercent)} />
        <Metric label={ar.expectedRatiosLiquidity} value={liquidity} />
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

function exactPrice(value: number | null): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—";
  return value.toFixed(2);
}

function exactChange(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}

function arabicSessionDate(iso: string): string {
  const [year, month, day] = iso.split("-").map((part) => Number(part));
  if (!year || !month || !day || month < 1 || month > 12) return iso;
  return `${day} ${MONTHS[month - 1]} ${year}`;
}
