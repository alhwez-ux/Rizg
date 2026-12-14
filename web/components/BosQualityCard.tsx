"use client";

import { useMemo } from "react";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { useBosQuality } from "@/hooks/useBosQuality";
import { ar } from "@/lib/ar";
import type { BosDirection, BosRow } from "@/lib/bosQuality";
import { formatPrice } from "@/lib/liquidity";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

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
  const visible = useMemo(() => {
    const next = rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter));
    next.sort((a, b) => {
      if (a.direction !== b.direction) return a.direction === "bullish" ? -1 : 1;
      return a.symbol.localeCompare(b.symbol, "en");
    });
    return next;
  }, [rows, shariahFilter]);

  return (
    <section
      data-bos-quality
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.bosTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.bosHint}</p>
      </div>
      {error && visible.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.bosEmpty}</p>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
          {visible.map((row) => (
            <BosCard key={row.symbol} row={row} onOpen={onOpenSymbol} />
          ))}
        </div>
      )}
    </section>
  );
}

function BosCard({
  row,
  onOpen,
}: {
  row: BosRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const bullish = row.direction === "bullish";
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
          {formatPrice(row.lastPrice)}
        </span>
      </p>
      <p
        data-bos-entry
        className="inline-flex max-w-full flex-wrap items-baseline justify-center gap-x-2 self-center rounded-xl border border-[#a16207] bg-[#f6c445] px-3 py-1.5 text-[#1c1404]"
      >
        <span className="text-[11px] font-bold leading-none">{ar.bosEntry}</span>
        <span dir="ltr" className="font-mono text-base font-black tabular-nums leading-none">
          {formatPrice(row.bosClose)}
        </span>
      </p>
      <dl className="grid min-w-0 grid-cols-2 gap-2">
        <Level label={ar.bosInducement} value={formatPrice(row.inducement)} tone="text-amber-100" />
        <Level label={ar.bosSweep} value={formatPrice(row.sweep)} tone="text-sky-100" />
        <Level label={ar.bosLevel} value={formatPrice(row.bos)} />
        <Level
          label={ar.bosClose}
          value={formatPrice(row.bosClose)}
          tone={bullish ? "text-emerald-200" : "text-rose-200"}
        />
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
