"use client";

import { useEffect, useMemo, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { FinancialGradeBadge } from "@/components/GradeBadge";
import { DataSkeleton } from "@/components/DataSkeleton";
import { ar } from "@/lib/ar";
import { fetchDailyLiquidity, type DailyLiquidityRow, type LiquidityGrade } from "@/lib/dailyLiquidity";
import { formatMoney, formatPercent, formatPrice, formatVolume } from "@/lib/liquidity";
import { signedClass } from "@/lib/market-tone";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { sessionPollMs } from "@/lib/sessionPoll";
import { canonicalCloseFields, watchQuoteSymbols } from "@/lib/quoteSession";

const GRADE_TONE: Record<LiquidityGrade, string> = {
  A: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
  B: "border-sky-400/40 bg-sky-500/15 text-sky-200",
  C: "border-amber-400/40 bg-amber-500/15 text-amber-200",
  D: "border-rose-400/40 bg-rose-500/15 text-rose-200",
};

const GRADE_LABEL: Record<LiquidityGrade, string> = {
  A: ar.flowGradeA,
  B: ar.flowGradeB,
  C: ar.flowGradeC,
  D: ar.flowGradeD,
};

export function DailyLiquidityCard({
  onOpenSymbol,
  shariahFilter = "all",
}: {
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
  shariahFilter?: ShariahFilter;
}) {
  const [rows, setRows] = useState<DailyLiquidityRow[]>([]);
  const [isRevealed, setIsRevealed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [late, setLate] = useState(false);
  const [filter, setFilter] = useState<LiquidityGrade | "all">("all");
  const { isConnected } = useConnectionGuard();
  const quoteSession = useQuoteSession();

  const reveal = async () => {
    if (!isConnected) return;
    if (isRevealed) {
      setIsRevealed(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setRows(await fetchDailyLiquidity());
      setIsRevealed(true);
    } catch {
      setRows([]);
      setError(ar.flowDetectorError);
      setIsRevealed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isConnected || !isRevealed) return;
    let stopped = false;
    let timer = 0;
    const arm = () => {
      if (stopped) return;
      timer = window.setTimeout(() => {
        if (stopped) return;
        void fetchDailyLiquidity()
          .then((next) => {
            setRows(next);
            setError(null);
            setLate(false);
          })
          .catch(() => {
            if (!stopped) setLate(true);
          });
        arm();
      }, sessionPollMs(12_000));
    };
    arm();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [isConnected, isRevealed]);

  const visible = useMemo(
    () =>
      (filter === "all" ? rows : rows.filter((row) => row.grade === filter)).filter((row) =>
        passesShariahFilter(row.symbol, shariahFilter),
      ),
    [filter, rows, shariahFilter],
  );
  useEffect(() => {
    watchQuoteSymbols(visible.map((row) => row.symbol));
  }, [visible]);

  return (
    <section className="rounded-2xl border border-zinc-800/80 bg-tape-panel/90 p-5 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 flex flex-col items-center gap-4 border-b border-zinc-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-zinc-50">{ar.flowDetectorTitle}</h2>
          <p className="mt-1 text-xs text-zinc-500">{ar.flowDetectorHint}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            void reveal();
          }}
          disabled={loading}
          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-600 to-teal-600 px-8 py-3 text-sm font-bold text-white shadow-lg shadow-sky-900/30 transition hover:from-sky-500 hover:to-teal-500 disabled:opacity-50"
        >
          {loading ? ar.flowDetectorLoading : isRevealed ? ar.flowDetectorHide : ar.flowDetectorButton}
        </button>
      </div>

      {isRevealed ? (
        <div className="animate-fadeIn">
          {error ? (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              {error}
            </p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-zinc-500">{ar.flowDetectorEmpty}</p>
          ) : (
            <>
              {late ? <p className="mb-3 text-center text-xs text-zinc-500">{ar.liveTicksUpdating}</p> : null}
              <div className="mb-4 flex flex-wrap items-center justify-center gap-2">
                {(["all", "A", "B", "C", "D"] as const).map((grade) => {
                  const selected = filter === grade;
                  const label = grade === "all" ? ar.flowFilterAll : GRADE_LABEL[grade];
                  return (
                    <button
                      key={grade}
                      type="button"
                      onClick={() => setFilter(grade)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                        selected
                          ? "border-sky-400/50 bg-sky-500/20 text-sky-100"
                          : "border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="overflow-x-auto text-start">
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-800 text-xs text-zinc-500">
                      <th className="p-3 text-center font-medium">#</th>
                      <th className="p-3 text-center font-medium">{ar.tableColCompany}</th>
                      <th className="p-3 text-center font-medium">{ar.flowColGrade}</th>
                      <th className="p-3 text-center font-medium">{ar.flowColInflow}</th>
                      <th className="p-3 text-center font-medium">{ar.netFlow}</th>
                      <th className="p-3 text-center font-medium">{ar.lastPrice}</th>
                      <th className="p-3 text-center font-medium">{ar.heatmapColChange}</th>
                      <th className="p-3 text-center font-medium">{ar.rankingColVolume}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/60 text-sm">
                    {visible.map((row) => {
                      const fields = canonicalCloseFields(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase()));
                      const last = fields.price ?? row.last_price;
                      const change = fields.changePct ?? row.price_change_pct;
                      return (
                      <tr
                        key={row.symbol}
                        className="cursor-pointer transition-colors hover:bg-zinc-950/40"
                        onClick={() => onOpenSymbol?.({ symbol: row.symbol, name: row.name })}
                      >
                        <td className="p-3 text-center font-mono text-xs text-zinc-500" dir="ltr">
                          {row.rank}
                        </td>
                        <td className="p-3 text-center">
                          <span className="inline-flex flex-col items-center gap-1">
                            <CompanyName symbol={row.symbol} name={row.name} />
                            <FinancialGradeBadge symbol={row.symbol} />
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`inline-block rounded-lg border px-2.5 py-1 text-xs font-bold ${GRADE_TONE[row.grade]}`}
                          >
                            {GRADE_LABEL[row.grade]}
                          </span>
                        </td>
                        <td
                          className={`p-3 text-center font-mono ${row.inflow > 0 ? "num-up" : "num-flat"}`}
                          dir="ltr"
                        >
                          {formatMoney(row.inflow)}
                        </td>
                        <td
                          className={`p-3 text-center font-mono ${signedClass(row.net_flow)}`}
                          dir="ltr"
                        >
                          {formatMoney(row.net_flow)}
                        </td>
                        <td className="p-3 text-center font-mono font-semibold tabular-nums text-zinc-100" dir="ltr">
                          {formatPrice(last)}
                        </td>
                        <td
                          className={`p-3 text-center font-mono tabular-nums ${signedClass(change)}`}
                          dir="ltr"
                          title={fields.priorClosePct != null ? formatPercent(fields.priorClosePct, 2) : undefined}
                        >
                          {formatPercent(change, 2)}
                        </td>
                        <td className="p-3 text-center font-mono text-zinc-200" dir="ltr">
                          {row.volume ? formatVolume(row.volume) : "—"}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-zinc-800/50 bg-zinc-950/40 p-8 text-center text-sm text-zinc-400">
          {loading ? <DataSkeleton kind="table" rows={5} /> : ar.flowDetectorHidden}
        </div>
      )}
    </section>
  );
}

export default DailyLiquidityCard;
