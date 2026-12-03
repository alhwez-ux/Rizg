"use client";

import { useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { ar } from "@/lib/ar";
import { formatPrice } from "@/lib/liquidity";
import type { OpeningBreakoutResponse, OpeningBreakoutRow } from "@/lib/openingBreakout";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

export function OpeningBreakoutStrip({
  payload,
  loading,
  error,
  shariahFilter = "all",
  onOpenSymbol,
}: {
  payload: OpeningBreakoutResponse | null;
  loading?: boolean;
  error?: string | null;
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const [open, setOpen] = useState(false);
  const rows = (payload?.data ?? []).filter((row) => passesShariahFilter(row.symbol, shariahFilter));
  const confirmed = rows.filter((row) => row.status === "اختراق مؤكد").length;
  const active = payload?.active === true;

  return (
    <section className="w-full rounded-2xl border border-amber-500/25 bg-tape-panel/90 text-zinc-100 shadow-glow">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-start"
      >
        <span>
          <span className="block text-sm font-bold text-zinc-50">{ar.openingAlertTitle}</span>
          <span className="mt-0.5 block text-[11px] text-zinc-400">
            {active ? payload?.windowLabel || "09:30–10:00" : ar.openingAlertIdle}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          {confirmed > 0 ? (
            <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
              {confirmed} اختراق مؤكد
            </span>
          ) : null}
          <span className="text-xs text-zinc-400">{open ? ar.openingAlertCollapse : ar.openingAlertExpand}</span>
        </span>
      </button>
      {open ? (
        <div className="space-y-3 border-t border-zinc-800 px-4 py-3 text-start">
          <p className="text-[11px] leading-5 text-zinc-400">{ar.openingAlertHint}</p>
          {error && rows.length === 0 ? (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</p>
          ) : loading && rows.length === 0 ? (
            <p className="text-sm text-zinc-500">{ar.openingAlertEmpty}</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-zinc-500">{active ? ar.openingAlertEmpty : ar.openingAlertIdle}</p>
          ) : (
            <ul className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {rows.map((row) => (
                <AlertRow key={row.symbol} row={row} onOpen={onOpenSymbol} />
              ))}
            </ul>
          )}
          <p className="text-[11px] leading-5 text-zinc-500">{ar.disclaimer}</p>
        </div>
      ) : null}
    </section>
  );
}

function AlertRow({
  row,
  onOpen,
}: {
  row: OpeningBreakoutRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  return (
    <li className="h-full min-w-0 rounded-xl border border-zinc-800/80 bg-zinc-950/40 px-3 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0 text-start">
          <CompanyName symbol={row.symbol} name={row.name} align="start" />
        </button>
        <StatusBadge status={row.status} />
      </div>
      <dl className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Price label={ar.openingTrigger} value={row.triggerPrice} />
        <Price label={ar.openingLast} value={row.lastPrice != null ? formatPrice(row.lastPrice) : "—"} />
      </dl>
      <p className="mt-2 text-[11px] leading-5 text-zinc-300">{row.volumeLabel}</p>
      <p className="text-[11px] leading-5 text-zinc-400">{row.liquidityLabel}</p>
      {row.detail ? <p className="mt-1 text-[11px] leading-5 text-zinc-500">{row.detail}</p> : null}
    </li>
  );
}

function Price({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd dir="ltr" className="mt-0.5 text-start font-mono text-sm font-bold tabular-nums text-zinc-100">
        {value}
      </dd>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === "اختراق مؤكد"
      ? "bg-emerald-500/15 text-emerald-300"
      : status === "اختراق بضعف سيولة"
        ? "bg-amber-500/15 text-amber-200"
        : status === "تراجع دون المستوى"
          ? "bg-rose-500/15 text-rose-200"
          : "bg-zinc-800 text-zinc-300";
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${tone}`}>{status}</span>;
}
