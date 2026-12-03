"use client";

import { useMemo } from "react";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { useIntradayScalp } from "@/hooks/useIntradayScalp";
import { ar } from "@/lib/ar";
import { alignScalpRow, type IntradayScalpRow } from "@/lib/intradayScalp";
import { formatPrice } from "@/lib/liquidity";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

const STAGE_TONE: Record<IntradayScalpRow["stage"], string> = {
  early: "border-zinc-600 bg-zinc-900 text-zinc-200",
  active: "border-emerald-400/50 bg-emerald-500/15 text-emerald-100",
  stretched: "border-amber-400/50 bg-amber-500/15 text-amber-100",
};

export function IntradayScalpCard({
  shariahFilter = "all",
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = useIntradayScalp();
  const scoped = useMemo(
    () => rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [rows, shariahFilter],
  );
  const symbols = useMemo(() => scoped.map((row) => row.symbol), [scoped]);
  const livePrices = useTapeLastPrices(symbols);
  const visible = useMemo(
    () => scoped.map((row) => alignScalpRow(row, livePrices.get(row.symbol))),
    [livePrices, scoped],
  );

  return (
    <section className="rounded-2xl border border-cyan-500/20 bg-tape-panel/90 p-5 text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 border-b border-zinc-800 pb-4 text-center">
        <h2 className="text-xl font-bold text-zinc-50">{ar.scalpTitle}</h2>
        <p className="mx-auto mt-1 max-w-2xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.scalpHint}</p>
      </div>

      {error && visible.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <DataSkeleton kind="table" rows={4} />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-center text-sm text-zinc-500">
          {payload?.sessionPhase && payload.sessionPhase !== "open" ? payload.hint || ar.scalpClosed : ar.scalpEmpty}
        </p>
      ) : (
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {visible.map((row) => (
            <article key={row.symbol} className="flex h-full min-w-0 flex-col rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpenSymbol?.({ symbol: row.symbol, name: row.name })}
                  className="min-w-0 text-start"
                >
                  <CompanyName symbol={row.symbol} name={row.name} align="start" />
                </button>
                <div className="text-end">
                  <p className="text-[11px] text-zinc-500">{ar.scalpScore}</p>
                  <p className="font-mono text-lg font-bold tabular-nums text-cyan-200" dir="ltr">
                    {row.score}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold text-zinc-100">
                  {ar.scalpWaves}: <span dir="ltr">{row.waveCount}</span>
                </p>
                <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${STAGE_TONE[row.stage]}`}>
                  {row.stageLabel}
                </span>
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                {ar.scalpUpWaves} <span dir="ltr">{row.upWaves}</span>
                {" · "}
                {ar.scalpDownWaves} <span dir="ltr">{row.downWaves}</span>
                {" · "}
                {ar.scalpRange} <span dir="ltr">{row.rangePct.toFixed(2)}%</span>
              </p>

              <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                <Level label={ar.scalpEntry} value={formatPrice(row.entry)} />
                <Level label={ar.scalpTarget} value={formatPrice(row.target)} />
                <Level label={ar.scalpStop} value={formatPrice(row.stop)} />
              </dl>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function Level({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 px-2 py-2">
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd className="mt-1 font-mono text-sm font-bold tabular-nums text-zinc-50" dir="ltr">
        {value}
      </dd>
    </div>
  );
}
