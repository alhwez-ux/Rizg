"use client";

import { useMemo } from "react";

import { BosQualityMark } from "@/components/BosQualityCard";
import { EntryPriceMark } from "@/components/EntryPriceMark";
import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { useAmdRadar } from "@/hooks/useAmdRadar";
import { useBosQuality } from "@/hooks/useBosQuality";
import { ar } from "@/lib/ar";
import { amdTargetNotice, type AmdRow, type AmdTargetKind } from "@/lib/amdRadar";
import { formatCompact, formatPrice } from "@/lib/liquidity";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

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
      data-amd-radar
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.amdTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.amdHint}</p>
      </div>
      {error && visible.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.amdEmpty}</p>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
          {visible.map((row) => (
            <AmdCard key={row.symbol} row={row} bos={bosSymbols.has(row.symbol)} onOpen={onOpenSymbol} />
          ))}
        </div>
      )}
    </section>
  );
}

function AmdCard({
  row,
  bos,
  onOpen,
}: {
  row: AmdRow;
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
          data-amd-status={row.status}
          className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold ${
            ready
              ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-100"
              : "border-amber-400/50 bg-amber-500/15 text-amber-100"
          }`}
        >
          {ready ? ar.amdEntryReady : ar.amdWatch}
        </span>
        {bos ? <BosQualityMark /> : null}
      </div>
      <p className="text-xs text-zinc-400">
        {ar.amdLast}{" "}
        <span dir="ltr" className="font-mono font-bold text-zinc-100">
          {formatPrice(row.lastPrice)}
        </span>
      </p>
      {row.entry != null ? <EntryPriceMark label={ar.bosEntry} value={formatPrice(row.entry)} /> : null}
      <TargetNotice row={row} />
      <dl className="grid min-w-0 grid-cols-2 gap-2">
        <Level label={ar.amdRange} value={`${formatPrice(row.rangeLow)} – ${formatPrice(row.rangeHigh)}`} tone="text-sky-100" />
        <Level label={ar.amdSweep} value={formatPrice(row.sweep)} tone="text-amber-100" />
        <Level label={ar.amdBms} value={formatPrice(row.bms)} />
        <Level label={ar.amdZone} value={`${formatPrice(row.fvgLow)} – ${formatPrice(row.fvgHigh)}`} tone="text-sky-100" />
        <Level label={ar.amdStop} value={row.stop == null ? "—" : formatPrice(row.stop)} tone="text-rose-200" />
        <Level
          label={ar.amdTarget}
          value={row.target == null ? "—" : formatPrice(row.target)}
          hint={targetLabel(row.targetKind, row.rr)}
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
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: string;
}) {
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/80 px-2 py-2">
      <dt className="text-[11px] leading-snug text-zinc-500">{label}</dt>
      <dd className={`mt-1 break-words font-mono text-sm font-bold tabular-nums ${tone}`} dir="ltr">
        {value}
      </dd>
      {hint ? <p className="mt-0.5 break-words text-[10px] font-bold text-zinc-400">{hint}</p> : null}
    </div>
  );
}

function TargetNotice({ row }: { row: AmdRow }) {
  const notice = amdTargetNotice(row);
  if (!notice || row.target == null) return null;
  const tone = notice.achieved
    ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-50"
    : notice.stopHit
      ? "border-rose-400/45 bg-rose-500/10 text-rose-50"
      : "border-amber-400/45 bg-amber-500/10 text-amber-50";
  return (
    <div
      data-amd-target={notice.achieved ? "hit" : "pending"}
      data-amd-stop={notice.stopHit ? "breached" : "clear"}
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

function targetLabel(kind: AmdTargetKind, rr: number | null): string {
  const name = kind === "range" ? ar.amdRangeEdge : kind === "liquidity" ? ar.amdLiquidity : kind === "rr" ? ar.amdRrKind : "";
  const ratio = rr == null ? "" : `${formatCompact(rr)} : 1`;
  return [name, ratio].filter(Boolean).join(" · ");
}
