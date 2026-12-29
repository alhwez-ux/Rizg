"use client";

import { useMemo, useState } from "react";

import { FlowSplitPanel } from "@/components/FlowSplitPanel";
import { OpeningBreakoutStrip } from "@/components/OpeningBreakoutStrip";
import { useFlowSplit } from "@/hooks/useFlowSplit";
import { ar } from "@/lib/ar";
import type { FlowCandidate } from "@/lib/flowSplit";
import { guidanceBadgeClass, type FollowedGuidance } from "@/lib/followedGuidance";
import { discoverCompanyLabel, discoverFlowSize, orderDiscoverPinsByFlowSize, type DiscoverPin } from "@/lib/marketDiscover";
import type { OpeningBreakoutResponse } from "@/lib/openingBreakout";
import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

function visiblePins(rows: DiscoverPin[], filter: ShariahFilter): DiscoverPin[] {
  return rows.filter(
    (row) =>
      passesShariahFilter(row.symbol, filter) &&
      !isBlockedSymbol(row.symbol, undefined, row.name) &&
      !isDebtInstrument(row.symbol, row.name) &&
      !isFundName(row.name),
  );
}

function flowSizeClass(label: ReturnType<typeof discoverFlowSize>, side: "buy" | "sell"): string {
  if (label === "سيولة كبيرة") {
    return side === "sell"
      ? "border-rose-400/40 bg-rose-500/15 text-rose-100"
      : "border-emerald-400/40 bg-emerald-500/15 text-emerald-100";
  }
  if (label === "سيولة متوسطة") return "border-amber-300/40 bg-amber-400/15 text-amber-100";
  return "border-zinc-500/40 bg-zinc-500/10 text-zinc-200";
}

function DiscoverList({ title, rows, side }: { title: string; rows: DiscoverPin[]; side: "buy" | "sell" }) {
  const [sizeSort, setSizeSort] = useState<"asc" | "desc" | null>(null);
  const ordered = orderDiscoverPinsByFlowSize(rows, sizeSort);
  const mark = sizeSort === "desc" ? "↓" : sizeSort === "asc" ? "↑" : "↕";
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-black/20 p-3 text-center">
      <h3 className="text-sm font-bold text-zinc-50">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-zinc-500">{ar.discoverEmpty}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          <li className="flex min-w-0 justify-center sm:justify-end">
            <button
              type="button"
              onClick={() => setSizeSort((current) => (current === "desc" ? "asc" : current === "asc" ? null : "desc"))}
              aria-pressed={sizeSort != null}
              className="inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-bold text-zinc-100"
            >
              {ar.discoverFlowSize}
              <span aria-hidden="true">{mark}</span>
            </button>
          </li>
          {ordered.map((row) => {
            const size = discoverFlowSize(row.strength);
            return (
              <li
                key={row.symbol}
                className="min-w-0 space-y-1.5 rounded-xl border border-white/10 bg-zinc-950/40 px-2 py-2 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-center sm:gap-2 sm:space-y-0"
              >
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:contents">
                  <span className="min-w-0 truncate text-sm font-semibold text-zinc-100">{discoverCompanyLabel(row.symbol, row.name)}</span>
                  <span className="font-mono text-xs text-zinc-300" dir="ltr">
                    {row.symbol}
                  </span>
                </div>
                <div className="flex min-w-0 flex-wrap items-center justify-center gap-1.5 sm:contents">
                  <span
                    data-guidance={row.guidance}
                    className={`inline-flex items-center justify-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold leading-none ${guidanceBadgeClass(row.guidance as FollowedGuidance)}`}
                  >
                    {row.guidance}
                  </span>
                  <span
                    data-flow-size={size}
                    title={ar.discoverFlowSize}
                    className={`inline-flex items-center justify-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold leading-none ${flowSizeClass(size, side)}`}
                  >
                    {size}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function MarketDiscoverCard({
  buys,
  sells,
  lastSlot,
  nextSlot,
  pinned,
  shariahFilter,
  openingPayload,
  openingLoading,
  openingError,
  showOpening,
}: {
  buys: DiscoverPin[];
  sells: DiscoverPin[];
  lastSlot: string | null;
  nextSlot: string | null;
  pinned: boolean;
  shariahFilter: ShariahFilter;
  openingPayload: OpeningBreakoutResponse | null;
  openingLoading?: boolean;
  openingError?: string | null;
  showOpening: boolean;
}) {
  const buyRows = useMemo(() => visiblePins(buys, shariahFilter), [buys, shariahFilter]);
  const sellRows = useMemo(() => visiblePins(sells, shariahFilter), [sells, shariahFilter]);
  const flowCandidates = useMemo<FlowCandidate[]>(
    () => [
      ...buyRows.map((row) => ({
        symbol: row.symbol,
        name: row.name,
        inflow: row.strength,
        capturedBuy: row.strength >= 1_000_000,
      })),
      ...sellRows.map((row) => ({
        symbol: row.symbol,
        name: row.name,
        outflow: row.strength,
        capturedSell: row.strength >= 1_000_000,
      })),
    ],
    [buyRows, sellRows],
  );
  const flowSplit = useFlowSplit(flowCandidates, buyRows.length + sellRows.length > 0, shariahFilter);
  return (
    <section dir="rtl" className="mx-auto w-full min-w-0 max-w-3xl space-y-4 overflow-x-hidden text-center">
      <header className="min-w-0">
        <div className="flex min-w-0 flex-col items-center justify-center gap-2 sm:flex-row sm:flex-wrap">
          <h2 className="text-lg font-bold text-zinc-50">{ar.railDiscover}</h2>
          <div className="flex max-w-full min-w-0 flex-wrap items-center justify-center gap-2">
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] leading-5 text-zinc-300">
              <span className="text-zinc-400">{ar.discoverLast}</span>
              <span className="font-mono font-semibold text-zinc-100" dir="ltr">
                {lastSlot ?? "—"}
              </span>
            </span>
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] leading-5 text-zinc-300">
              <span className="text-zinc-400">{ar.discoverNext}</span>
              {pinned ? (
                <span className="font-semibold text-zinc-100">{ar.discoverPinned}</span>
              ) : (
                <span className="font-mono font-semibold text-zinc-100" dir="ltr">
                  {nextSlot ?? "—"}
                </span>
              )}
            </span>
          </div>
        </div>
        <p className="mx-auto mt-2 max-w-xl text-xs leading-6 text-zinc-400">{ar.discoverHint}</p>
      </header>
      <FlowSplitPanel reactive={flowSplit.reactive} accumulation={flowSplit.accumulation} outflow={flowSplit.outflow} />
      <DiscoverList title={ar.discoverSell} rows={sellRows} side="sell" />
      {showOpening ? (
        <OpeningBreakoutStrip payload={openingPayload} loading={openingLoading} error={openingError} shariahFilter={shariahFilter} />
      ) : null}
    </section>
  );
}
