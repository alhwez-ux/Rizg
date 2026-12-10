"use client";

import { useMemo, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { useReversalRadar } from "@/hooks/useReversalRadar";
import { ar } from "@/lib/ar";
import { formatPrice } from "@/lib/liquidity";
import type { LiquidityMark, ReversalCheck, ReversalRow, ReversalTimeframe } from "@/lib/reversalRadar";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

const LIQUIDITY_TONE: Record<LiquidityMark, string> = {
  confirmed: "border-emerald-400/60 bg-emerald-500/15 text-emerald-100",
  thin: "border-zinc-600 bg-zinc-900 text-zinc-300",
  anomalous: "border-rose-400/60 bg-rose-500/15 text-rose-100",
  absent: "border-zinc-700 bg-zinc-950 text-zinc-400",
};

export function ReversalRadarCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = useReversalRadar(enabled);
  const [frame, setFrame] = useState<ReversalTimeframe>("daily");
  const visible = useMemo(
    () => rows.filter((row) => row.timeframe === frame && passesShariahFilter(row.symbol, shariahFilter)),
    [frame, rows, shariahFilter],
  );

  return (
    <section data-reversal-radar className="min-w-0 max-w-full overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.reversalTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.reversalHint}</p>
      </div>
      <div className="mb-4 flex flex-wrap items-center justify-center gap-1.5" role="group" aria-label={ar.reversalTitle}>
        {(
          [
            ["daily", ar.reversalDaily],
            ["4h", ar.reversal4h],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-reversal-frame={id}
            aria-pressed={frame === id}
            onClick={() => setFrame(id)}
            className={`rounded-full border px-3 py-1 text-[12px] font-bold ${
              frame === id ? "border-sky-300 bg-sky-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-200"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {error && visible.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.reversalEmpty}</p>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
          {visible.map((row) => (
            <ReversalCard key={`${row.timeframe}-${row.symbol}`} row={row} onOpen={onOpenSymbol} />
          ))}
        </div>
      )}
    </section>
  );
}

function ReversalCard({
  row,
  onOpen,
}: {
  row: ReversalRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const status = row.stopHit
    ? ar.reversalStopHit
    : row.entryReady
      ? ar.reversalEntryReady
      : row.exitReady
        ? ar.reversalExitReady
        : row.partialReady
          ? ar.reversalPartialReady
          : ar.reversalWatch;
  const statusTone = row.stopHit || row.exitReady
    ? "border-rose-400/60 bg-rose-500/15 text-rose-100"
    : row.entryReady
      ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-100"
      : "border-amber-400/50 bg-amber-500/15 text-amber-100";
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 text-center">
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0">
          <CompanyName symbol={row.symbol} name={row.name} />
        </button>
        <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold ${statusTone}`}>{status}</span>
        <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold ${LIQUIDITY_TONE[row.liquidity]}`}>
          {liquidityLabel(row.liquidity)}
        </span>
      </div>
      <p className="text-xs text-zinc-400">
        RSI <span dir="ltr">{row.rsi.toFixed(1)}</span>
        {" · "}
        EMA 200 <span dir="ltr">{formatPrice(row.ema200)}</span>
      </p>
      <CheckList title={ar.reversalEntryTitle} checks={row.entryChecks} />
      <CheckList title={ar.reversalExitTitle} checks={row.exitChecks} />
      {row.partialReady ? <p className="text-xs font-bold text-amber-100">{row.partialLabel || ar.reversalPartialReady}</p> : null}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Level label={ar.reversalStop} value={row.stop == null ? "—" : formatPrice(row.stop)} />
        <Level label={ar.reversalBreakeven} value={row.breakeven == null ? "—" : formatPrice(row.breakeven)} />
        <Level label={ar.reversalLast} value={formatPrice(row.lastPrice)} />
      </dl>
    </article>
  );
}

function CheckList({ title, checks }: { title: string; checks: ReversalCheck[] }) {
  if (!checks.length) return null;
  return (
    <div className="min-w-0">
      <p className="mb-1 text-[11px] font-black text-zinc-300">{title}</p>
      <ul className="flex min-w-0 flex-wrap justify-center gap-1">
        {checks.map((check) => (
          <li
            key={check.id}
            className={`max-w-full rounded-full border px-2 py-1 text-[11px] font-bold leading-snug ${
              check.met ? "border-emerald-400/50 bg-emerald-500/10 text-emerald-100" : "border-zinc-700 bg-zinc-900 text-zinc-400"
            }`}
          >
            {check.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Level({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-900/80 px-2 py-2">
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd className="mt-1 font-mono text-sm font-bold tabular-nums text-zinc-50" dir="ltr">
        {value}
      </dd>
    </div>
  );
}

function liquidityLabel(mark: LiquidityMark): string {
  if (mark === "confirmed") return ar.reversalLiquidityConfirmed;
  if (mark === "anomalous") return ar.reversalLiquidityFake;
  if (mark === "thin") return ar.reversalLiquidityThin;
  return ar.reversalLiquidityAbsent;
}
