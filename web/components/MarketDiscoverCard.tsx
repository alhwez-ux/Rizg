"use client";

import { OpeningBreakoutStrip } from "@/components/OpeningBreakoutStrip";
import { ar } from "@/lib/ar";
import { guidanceBadgeClass, type FollowedGuidance } from "@/lib/followedGuidance";
import type { DiscoverPin } from "@/lib/marketDiscover";
import type { OpeningBreakoutResponse } from "@/lib/openingBreakout";
import { isFundName } from "@/lib/purification";
import { isBlockedSymbol, isDebtInstrument, passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

function visiblePins(rows: DiscoverPin[], filter: ShariahFilter): DiscoverPin[] {
  return rows.filter(
    (row) =>
      passesShariahFilter(row.symbol, filter) &&
      !isBlockedSymbol(row.symbol, undefined, row.name) &&
      !isDebtInstrument(row.symbol, row.name) &&
      !isFundName(row.name),
  );
}

function DiscoverList({ title, rows }: { title: string; rows: DiscoverPin[] }) {
  return (
    <section className="min-w-0 overflow-hidden rounded-2xl border border-white/10 bg-black/20 p-3 text-center">
      <h3 className="text-sm font-bold text-zinc-50">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-3 text-xs text-zinc-500">{ar.discoverEmpty}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {rows.map((row) => (
            <li
              key={row.symbol}
              className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-xl border border-white/10 bg-zinc-950/40 px-2 py-2"
            >
              <span className="min-w-0 truncate text-sm font-semibold text-zinc-100">{shortCompanyName(row.name) || row.symbol}</span>
              <span className="font-mono text-xs text-zinc-300" dir="ltr">
                {row.symbol}
              </span>
              <span
                data-guidance={row.guidance}
                className={`inline-flex items-center justify-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold leading-none ${guidanceBadgeClass(row.guidance as FollowedGuidance)}`}
              >
                {row.guidance}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MarketDiscoverCard({
  buys,
  sells,
  shariahFilter,
  openingPayload,
  openingLoading,
  openingError,
  showOpening,
}: {
  buys: DiscoverPin[];
  sells: DiscoverPin[];
  shariahFilter: ShariahFilter;
  openingPayload: OpeningBreakoutResponse | null;
  openingLoading?: boolean;
  openingError?: string | null;
  showOpening: boolean;
}) {
  const buyRows = visiblePins(buys, shariahFilter);
  const sellRows = visiblePins(sells, shariahFilter);
  return (
    <section dir="rtl" className="mx-auto w-full min-w-0 max-w-3xl space-y-4 overflow-x-hidden text-center">
      <header>
        <h2 className="text-lg font-bold text-zinc-50">{ar.railDiscover}</h2>
        <p className="mx-auto mt-1 max-w-xl text-xs leading-6 text-zinc-400">{ar.discoverHint}</p>
      </header>
      <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
        <DiscoverList title={ar.discoverBuy} rows={buyRows} />
        <DiscoverList title={ar.discoverSell} rows={sellRows} />
      </div>
      {showOpening ? (
        <OpeningBreakoutStrip payload={openingPayload} loading={openingLoading} error={openingError} shariahFilter={shariahFilter} />
      ) : null}
    </section>
  );
}
