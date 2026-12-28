"use client";

import { useMemo } from "react";

import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import { formatMoney, formatPercent, formatPrice, formatVolume } from "@/lib/liquidity";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import { signedClass } from "@/lib/market-tone";
import { canonicalCloseFields } from "@/lib/quoteSession";
import { EXPLOSIVE_WATCH_FLAG, HIDDEN_ACCUM_FLAG, type UnderWatchRow } from "@/lib/underWatch";

export function UnderWatchSection({
  rows,
  loading,
  onClose,
}: {
  rows: UnderWatchRow[];
  loading?: boolean;
  onClose?: () => void;
}) {
  const symbols = useMemo(() => rows.map((row) => row.symbol), [rows]);
  useTapeLastPrices(symbols);
  return (
    <section className="rounded-2xl border border-amber-500/25 bg-gradient-to-b from-amber-500/10 to-tape-panel/90 p-5 text-center shadow-[0_0_36px_rgba(245,158,11,0.08)] sm:p-6">
      <div className="mb-4 flex flex-col items-center gap-2">
        <p className="flex items-center justify-center gap-2 text-xl font-bold text-zinc-50">
          <WatchPulse
            explosive={rows.some((row) => row.explosive)}
            hidden={rows.some((row) => row.hidden_accumulation)}
          />
          {ar.underWatchTitle}
        </p>
        <p className="text-xs text-zinc-400">{ar.underWatchHint}</p>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-zinc-700 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition hover:border-amber-300 hover:text-amber-100"
          >
            {ar.underWatchClose}
          </button>
        ) : null}
      </div>

      {loading && rows.length === 0 ? (
        <p className="py-8 text-sm text-zinc-500">{ar.liveRadarLoading}</p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-sm text-zinc-500">
          {ar.underWatchEmpty}
        </p>
      ) : (
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {rows.map((row) => (
            <UnderWatchCard key={row.symbol} row={row} />
          ))}
        </div>
      )}
    </section>
  );
}

export function UnderWatchBanner({
  count,
  active = false,
  onOpen,
}: {
  count: number;
  active?: boolean;
  onOpen?: () => void;
}) {
  if (count <= 0) return null;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onOpen}
      className={`flex w-full items-center justify-center gap-2 rounded-2xl border px-4 py-3 text-sm font-semibold shadow-[0_0_24px_rgba(245,158,11,0.12)] transition ${
        active
          ? "border-amber-200 bg-amber-400/25 text-amber-50"
          : "border-amber-400/40 bg-amber-500/10 text-amber-100 hover:border-amber-300 hover:bg-amber-500/20"
      }`}
    >
      <span className="inline-flex animate-rocketPulse text-lg" aria-hidden="true">
        🚀
      </span>
      {ar.underWatchTitle}
      <span className="rounded-full bg-amber-400/20 px-2 py-0.5 font-mono text-xs text-amber-50">{count}</span>
    </button>
  );
}

function UnderWatchCard({ row }: { row: UnderWatchRow }) {
  const title = displayCompanyTitle(row.symbol, row.name);
  const fields = canonicalCloseFields(useCanonicalQuote(row.symbol));
  const price = fields.price ?? row.price;
  const change = fields.changePct ?? row.change_percent;
  const explosive = row.explosive || row.flag === EXPLOSIVE_WATCH_FLAG;
  const hidden = row.hidden_accumulation || row.flag === HIDDEN_ACCUM_FLAG;
  return (
    <article
      className={`h-full min-w-0 rounded-2xl border p-4 text-start ${
        explosive
          ? "border-amber-400/50 bg-amber-500/10 shadow-[0_0_22px_rgba(245,158,11,0.16)]"
          : hidden
            ? "border-indigo-400/50 bg-indigo-500/10 shadow-[0_0_22px_rgba(99,102,241,0.18)]"
            : "border-sky-500/30 bg-sky-500/5"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-start">
          <p className="flex items-center gap-2 font-mono text-lg font-semibold text-zinc-50">
            <WatchPulse explosive={explosive} hidden={hidden} />
            {row.symbol}
          </p>
          {title ? <p className="mt-0.5 break-words text-xs text-zinc-400">{title}</p> : null}
        </div>
        {hidden ? (
          <HiddenAccumBadge />
        ) : (
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
              explosive
                ? "border-amber-400/50 bg-amber-500/20 text-amber-100"
                : "border-sky-400/40 bg-sky-500/15 text-sky-100"
            }`}
          >
            {explosive ? ar.underWatchExplosive : ar.underWatchFlag}
          </span>
        )}
      </div>

      <div className="mt-3 flex items-baseline justify-between gap-3">
        <p dir="ltr" className="font-mono text-xl tabular-nums text-zinc-100">
          {formatPrice(price)}
        </p>
        <p dir="ltr" className={`text-sm tabular-nums ${signedClass(change)}`} title={fields.priorClosePct != null ? formatPercent(fields.priorClosePct, 2) : undefined}>
          {formatPercent(change, 2)}
        </p>
      </div>

      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-400">
        <span>
          {ar.netFlow}{" "}
          <span dir="ltr" className={`font-mono ${signedClass(row.net_flow)}`}>
            {formatMoney(row.net_flow ?? 0)}
          </span>
        </span>
        {row.volume_ratio != null ? (
          <span>
            {ar.underWatchVolume}{" "}
            <span dir="ltr" className="font-mono text-amber-200">
              {row.volume_ratio.toFixed(1)}×
            </span>
          </span>
        ) : null}
        {row.volume != null ? (
          <span>
            {formatVolume(row.volume)}
          </span>
        ) : null}
      </p>
    </article>
  );
}

export function HiddenAccumBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-indigo-400/50 bg-indigo-500/20 px-2.5 py-1 text-[11px] font-bold text-indigo-100 shadow-[0_0_14px_rgba(99,102,241,0.28)] ${className}`}
    >
      <span aria-hidden="true">🔍💼</span>
      {ar.underWatchHidden}
    </span>
  );
}

export function WatchPulse({ explosive = false, hidden = false }: { explosive?: boolean; hidden?: boolean }) {
  const mark = explosive ? "🚀" : hidden ? "🔍" : "⚡";
  const motion = explosive ? "animate-rocketPulse" : hidden ? "animate-lightningPulse" : "animate-lightningPulse";
  return (
    <span className={`inline-flex ${motion} text-base`} aria-hidden="true">
      {mark}
    </span>
  );
}
