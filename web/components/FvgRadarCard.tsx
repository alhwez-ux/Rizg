"use client";

import { useMemo } from "react";

import { BosQualityMark } from "@/components/BosQualityCard";
import { entryPriceClass } from "@/components/EntryPriceMark";
import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { useBosQuality } from "@/hooks/useBosQuality";
import { useFvgRadar } from "@/hooks/useFvgRadar";
import { ar } from "@/lib/ar";
import { fvgTargetNotice, type FvgRow, type FvgTargetKind } from "@/lib/fvgRadar";
import { formatCompact, formatPrice } from "@/lib/liquidity";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

export function FvgRadarCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = useFvgRadar(enabled);
  const { rows: bosRows } = useBosQuality(enabled);
  const bosSymbols = useMemo(() => new Set(bosRows.map((row) => row.symbol)), [bosRows]);
  const visible = useMemo(() => {
    const next = rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter));
    next.sort((a, b) => {
      if (a.status !== b.status) return a.status === "entry" ? -1 : 1;
      return a.symbol.localeCompare(b.symbol, "en");
    });
    return next;
  }, [rows, shariahFilter]);

  return (
    <section
      data-fvg-radar
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.fvgTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.fvgHint}</p>
      </div>
      {error && visible.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.fvgEmpty}</p>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
          {visible.map((row) => (
            <FvgCard key={row.symbol} row={row} bos={bosSymbols.has(row.symbol)} onOpen={onOpenSymbol} />
          ))}
        </div>
      )}
    </section>
  );
}

function FvgCard({
  row,
  bos,
  onOpen,
}: {
  row: FvgRow;
  bos?: boolean;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const ready = row.status === "entry";
  return (
    <article className="flex min-w-0 flex-col gap-3 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 text-center">
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0 max-w-full">
          <CompanyName symbol={row.symbol} name={row.name} />
        </button>
        <span
          data-fvg-status={row.status}
          className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold ${
            ready
              ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-100"
              : "border-amber-400/50 bg-amber-500/15 text-amber-100"
          }`}
        >
          {ready ? ar.fvgEntryReady : ar.fvgWatch}
        </span>
        {bos ? <BosQualityMark /> : null}
      </div>
      <p className="text-xs text-zinc-400">
        {ar.fvgLast}{" "}
        <span dir="ltr" className="font-mono font-bold text-zinc-100">
          {formatPrice(row.lastPrice)}
        </span>
      </p>
      <TargetNotice row={row} />
      <dl className="grid min-w-0 grid-cols-2 gap-2">
        <Level label={ar.fvgZone} value={`${formatPrice(row.fvgLow)} – ${formatPrice(row.fvgHigh)}`} tone="text-sky-100" />
        <Level
          label={row.entry == null ? ar.fvgEntry : ar.bosEntry}
          value={row.entry == null ? "—" : formatPrice(row.entry)}
          accent={row.entry != null}
        />
        <Level label={ar.fvgStop} value={row.stop == null ? "—" : formatPrice(row.stop)} tone="text-rose-200" />
        <Level
          label={ar.fvgTarget}
          value={row.target == null ? "—" : formatPrice(row.target)}
          hint={targetLabel(row.targetKind)}
          tone="text-emerald-200"
        />
      </dl>
    </article>
  );
}

function Level({
  label,
  value,
  hint,
  tone = "text-zinc-50",
  accent = false,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: string;
  accent?: boolean;
}) {
  return (
    <div
      data-entry-price={accent ? "" : undefined}
      className={
        accent
          ? `min-w-0 overflow-hidden rounded-xl border px-2 py-2 ${entryPriceClass}`
          : "min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/80 px-2 py-2"
      }
    >
      <dt className={`text-[11px] leading-snug ${accent ? "font-bold" : "text-zinc-500"}`}>{label}</dt>
      <dd className={`mt-1 break-words font-mono text-sm tabular-nums ${accent ? "font-black" : `font-bold ${tone}`}`} dir="ltr">
        {value}
      </dd>
      {hint ? <p className="mt-0.5 text-[10px] font-bold text-zinc-400">{hint}</p> : null}
    </div>
  );
}

function TargetNotice({ row }: { row: FvgRow }) {
  const notice = fvgTargetNotice(row);
  if (!notice || row.target == null) return null;
  const tone = notice.achieved
    ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-50"
    : notice.stopHit
      ? "border-rose-400/45 bg-rose-500/10 text-rose-50"
      : "border-amber-400/45 bg-amber-500/10 text-amber-50";
  return (
    <div
      data-fvg-target={notice.achieved ? "hit" : "pending"}
      data-fvg-stop={notice.stopHit ? "breached" : "clear"}
      className={`min-w-0 overflow-hidden rounded-xl border px-3 py-2 text-xs leading-5 ${tone}`}
    >
      <p className="font-bold">{notice.achieved ? ar.fvgTargetHit : ar.fvgTargetPending}</p>
      <p className="mt-0.5 break-words text-zinc-100">
        <span dir="ltr" className="font-mono font-bold tabular-nums">
          {formatPrice(row.lastPrice)}
        </span>
        {` ${ar.fvgTargetAgainst} `}
        <span dir="ltr" className="font-mono font-bold tabular-nums">
          {formatPrice(row.target)}
        </span>
      </p>
      {notice.achieved ? null : (
        <p className="break-words text-zinc-200">
          {ar.fvgTargetLeft}{" "}
          <span dir="ltr" className="font-mono font-bold tabular-nums">
            {formatCompact(notice.remaining)} ({formatCompact(notice.remainingPct)}%)
          </span>
        </p>
      )}
      {notice.stopHit ? <p className="font-bold text-rose-100">{ar.fvgStopBreached}</p> : null}
    </div>
  );
}

function targetLabel(kind: FvgTargetKind): string {
  if (kind === "pool") return ar.fvgPool;
  if (kind === "session") return ar.fvgSession;
  if (kind === "prior_high") return ar.fvgPriorHigh;
  return "";
}
