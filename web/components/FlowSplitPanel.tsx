"use client";

import { useState } from "react";

import { PureCrescent } from "@/components/PureCrescent";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { ar } from "@/lib/ar";
import { formatMoney, formatPercent, formatPrice } from "@/lib/liquidity";
import type { FlowSplitRow } from "@/lib/flowSplit";
import { quoteLinkAttrs } from "@/lib/quoteSession";

type FlowTab = "reactive" | "accumulation" | "outflow";

const TABS: { id: FlowTab; label: string }[] = [
  { id: "reactive", label: ar.flowReactive },
  { id: "accumulation", label: ar.flowAccumulationWait },
  { id: "outflow", label: ar.flowOutflowWarn },
];

function metric(value: number | null, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return value.toFixed(digits);
}

function FlowRow({
  row,
  tab,
  onOpen,
}: {
  row: FlowSplitRow;
  tab: FlowTab;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const quote = useCanonicalQuote(row.symbol);
  const link = quoteLinkAttrs(quote);
  const changeClass = row.changePct == null ? "" : row.changePct > 0 ? "followed-up" : row.changePct < 0 ? "followed-down" : "";
  return (
    <li
      data-session-date={link["data-session-date"]}
      data-sync-status={row.unsynced ? "unsynced" : link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      className="min-w-0 space-y-1.5 rounded-xl border border-white/10 bg-zinc-950/40 px-2 py-2"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="min-w-0 truncate text-sm font-semibold text-zinc-100"
        >
          {row.name}
          <PureCrescent symbol={row.symbol} />
        </button>
        <span className="font-mono text-xs tabular-nums text-zinc-300" dir="ltr">
          {row.symbol}
        </span>
        <span className="font-mono text-xs tabular-nums text-zinc-100" dir="ltr">
          {row.unsynced || row.price == null ? "-" : formatPrice(row.price)}
        </span>
        <span className={`font-mono text-xs tabular-nums ${changeClass}`} dir="ltr">
          {row.unsynced || row.changePct == null ? "-" : formatPercent(row.changePct, 2)}
        </span>
        <UnsyncedPriceMark show={row.unsynced || row.price == null} />
      </div>
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-1.5 text-[10px] font-bold">
        {row.netFlow != null ? (
          <span className="rounded-full border border-white/15 px-2 py-0.5 font-mono tabular-nums text-zinc-200" dir="ltr">
            {formatMoney(row.netFlow)}
          </span>
        ) : null}
        {row.rvol != null ? (
          <span className="rounded-full border border-white/15 px-2 py-0.5 font-mono tabular-nums text-zinc-200" dir="ltr">
            RVOL {metric(row.rvol)}×
          </span>
        ) : null}
        {tab === "accumulation" ? (
          <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-amber-100">
            {ar.flowBreakoutWatch}
            {row.breakoutLevel != null ? (
              <span className="ms-1 font-mono tabular-nums" dir="ltr">
                {formatPrice(row.breakoutLevel)}
              </span>
            ) : null}
          </span>
        ) : null}
        {row.flippedOut ? (
          <span className="rounded-full border border-rose-400/50 bg-rose-500/20 px-2 py-0.5 text-rose-100">{ar.flowOutflowFlip}</span>
        ) : null}
        {row.unsynced ? (
          <span className="rounded-full border border-zinc-500/40 px-2 py-0.5 text-zinc-300">{ar.flowUnsynced}</span>
        ) : null}
        {row.outOfBand ? (
          <span className="rounded-full border border-zinc-500/40 px-2 py-0.5 text-zinc-300">{ar.flowBandGuard}</span>
        ) : null}
      </div>
    </li>
  );
}

export function FlowSplitPanel({
  reactive,
  accumulation,
  outflow,
  onOpenSymbol,
}: {
  reactive: FlowSplitRow[];
  accumulation: FlowSplitRow[];
  outflow: FlowSplitRow[];
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const [tab, setTab] = useState<FlowTab>("reactive");
  const rows = tab === "reactive" ? reactive : tab === "accumulation" ? accumulation : outflow;
  const empty =
    tab === "reactive" ? ar.flowReactiveEmpty : tab === "accumulation" ? ar.flowAccumulationEmpty : ar.flowOutflowEmpty;

  return (
    <section data-flow-split className="min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-black/20 p-3 text-center">
      <div role="tablist" className="flex flex-wrap justify-center gap-2">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
              tab === item.id ? "border-sky-400 bg-sky-500/20 text-sky-100" : "border-zinc-700 text-zinc-400 hover:border-zinc-500"
            }`}
          >
            {item.label}
            <span className="ms-1 font-mono tabular-nums">{item.id === "reactive" ? reactive.length : item.id === "accumulation" ? accumulation.length : outflow.length}</span>
          </button>
        ))}
      </div>
      {tab === "accumulation" ? <p className="mt-2 text-[11px] leading-5 text-zinc-400">{ar.flowAccumulationHint}</p> : null}
      <QuoteSyncHint pending={rows.some((row) => row.unsynced || row.price == null)} />
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-zinc-500">{empty}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <FlowRow key={row.symbol} row={row} tab={tab} onOpen={onOpenSymbol} />
          ))}
        </ul>
      )}
    </section>
  );
}
