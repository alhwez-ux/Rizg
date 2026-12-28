"use client";

import { useMemo } from "react";

import { CompanyName } from "@/components/CompanyName";
import { FinancialGradeBadge } from "@/components/GradeBadge";
import { DataSkeleton } from "@/components/DataSkeleton";
import { TradePlanLadder } from "@/components/TradePlanLadder";
import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import { signedClass } from "@/lib/market-tone";
import type { DailyOpportunitiesResponse, DailyOpportunityRow } from "@/lib/dailyOpportunities";
import { canonicalCloseFields, entryCloseConflict } from "@/lib/quoteSession";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { isValidLongPlan } from "@/lib/tradeGeometry";

function OpportunityCard({
  row,
  onOpen,
}: {
  row: DailyOpportunityRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const canonical = useCanonicalQuote(row.symbol);
  const fields = canonicalCloseFields(canonical);
  const last = fields.price ?? row.last_price;
  const close = fields.price ?? row.confirm_close ?? row.last_price;
  const change = fields.changePct ?? row.change_percent;
  const conflict = entryCloseConflict(row.entry_price, close, change);
  if (!isValidLongPlan(row.entry_price, row.target_price, row.stop_loss)) return null;
  return (
    <article className="flex h-full min-h-[220px] min-w-0 flex-col rounded-2xl border border-sky-500/25 bg-zinc-950/50 p-4 text-start">
      <div className="flex items-start justify-between gap-3">
        <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0 text-start">
          <span className="inline-flex flex-col items-start gap-1">
            <CompanyName symbol={row.symbol} name={row.name} align="start" />
            <FinancialGradeBadge symbol={row.symbol} />
          </span>
          {row.sector ? <p className="mt-0.5 text-xs text-zinc-500">{row.sector}</p> : null}
        </button>
        <span className="shrink-0 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-bold text-emerald-100 tabular-nums" dir="ltr">
          1:{row.reward_ratio.toFixed(1)}
        </span>
      </div>
      <p className="mt-2 min-h-[18px] text-[11px] text-sky-200/90">{row.setup}</p>
      <div className="mt-3">
        <TradePlanLadder entry={row.entry_price} stop={row.stop_loss} />
      </div>
      <p className="mt-3 min-h-[32px] text-[11px] leading-relaxed text-zinc-400">
        {ar.dailyLast}{" "}
        <span
          dir="ltr"
          className="inline-block min-w-[4.5rem] font-mono tabular-nums text-zinc-200"
          title={change != null ? `${change > 0 ? "+" : ""}${change.toFixed(2)}%` : undefined}
        >
          {last != null ? last.toFixed(2) : "—"}
        </span>
        {conflict ? (
          <span className="ms-1 text-[10px] font-bold text-amber-200" title="تعارض سعر الدخول مع الإغلاق النهائي">
            تعارض
          </span>
        ) : null}
        <span className="mx-1 text-zinc-600">·</span>
        {row.timeframe}
        {row.shariah_label ? (
          <>
            <span className="mx-1 text-zinc-600">·</span>
            {row.shariah_label}
          </>
        ) : null}
      </p>
      {row.reason ? <p className="mt-1 whitespace-normal break-words text-[11px] leading-relaxed text-zinc-500">{row.reason}</p> : null}
      {row.rebound_badge === ar.reboundCloseBadge ? (
        <div className="mt-3 whitespace-normal break-words" dir="rtl">
          <p className="whitespace-normal break-words text-sm font-bold leading-7 text-emerald-100">{row.rebound_badge}</p>
          <p className="mt-1 whitespace-normal break-words text-xs leading-6 text-zinc-200">
            {ar.reboundClosePrice}{" "}
            <span dir="ltr" className="font-mono font-bold tabular-nums">
              {exactPrice(close)}
            </span>
            {" · "}
            {ar.reboundPriorClose}{" "}
            <span dir="ltr" className="font-mono font-bold tabular-nums">
              {exactPrice(row.previous_close)}
            </span>
            {" · "}
            {ar.reboundChange}{" "}
            <span dir="ltr" className={`font-mono font-bold tabular-nums ${signedClass(change)}`}>
              {exactChange(change)}
            </span>
          </p>
        </div>
      ) : null}
    </article>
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

export function DailyOpportunitiesCard({
  payload,
  loading,
  error,
  shariahFilter = "all",
  onOpenSymbol,
}: {
  payload: DailyOpportunitiesResponse | null;
  loading?: boolean;
  error?: string | null;
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const rows = (payload?.data ?? []).filter((row) => passesShariahFilter(row.symbol, shariahFilter));
  const symbols = useMemo(() => rows.map((row) => row.symbol), [rows]);
  useTapeLastPrices(symbols);
  return (
    <section className="rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-5 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">
          {payload?.session_phase === "closed" || payload?.session_phase === "weekend" || payload?.session_phase === "auction"
            ? ar.dailyCloseTitle
            : ar.dailyTitle}
        </h2>
        <p className="mx-auto mt-1 max-w-2xl text-xs leading-relaxed text-zinc-400">{ar.dailyHint}</p>
        <p className="mt-2 min-h-4 text-[11px] text-zinc-500">{payload?.session_label || "\u00a0"}</p>
      </div>
      {error && rows.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && rows.length === 0 ? (
        <DataSkeleton kind="grid" rows={2} />
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.dailyEmpty}</p>
      ) : (
        <div className="grid grid-cols-1 items-stretch gap-4 text-start lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {error ? <p className="text-center text-xs text-zinc-500 md:col-span-2">{ar.liveTicksUpdating}</p> : null}
          {rows.map((row) => (
            <OpportunityCard key={row.symbol} row={row} onOpen={onOpenSymbol} />
          ))}
        </div>
      )}
      <p className="mt-4 text-xs leading-relaxed text-zinc-500">{payload?.hint || ar.dailyHint}</p>
    </section>
  );
}
