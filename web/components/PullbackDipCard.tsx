"use client";

import { useEffect, useMemo, useState } from "react";

import { entryPriceClass } from "@/components/EntryPriceMark";
import { DataSkeleton } from "@/components/DataSkeleton";
import { IctTimingPill } from "@/components/IctTimingPill";
import { priceToneClass } from "@/components/priceToneClass";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { canonicalCloseFields, quoteLinkAttrs } from "@/lib/quoteSession";
import { useIctTiming } from "@/hooks/useIctTiming";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { usePullbackDip } from "@/hooks/usePullbackDip";
import { useStaleSnapshots } from "@/hooks/useStaleSnapshots";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { ar } from "@/lib/ar";
import { formatPrice } from "@/lib/liquidity";
import { liveStockQuote } from "@/lib/liveFeedQuote";
import {
  applyPullbackLivePrice,
  holdPullbackLevels,
  isSnatchQualified,
  pullbackPriceTone,
  pullbackReadiness,
  type PullbackLevelLock,
  type PullbackReadiness,
  type PullbackRow,
} from "@/lib/pullbackDip";
import { nextPullbackSort, orderPullbackRows, pullbackKindLabel, type PullbackSort, type PullbackSortColumn } from "@/lib/pullbackTableSort";
import { buildQuoteSession } from "@/lib/quoteSession";
import type { IctTimingResult } from "@/lib/ictTiming";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const CELL = "overflow-hidden border border-zinc-600 px-0 py-1 align-middle text-[10px] sm:px-1 sm:text-xs";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

const COLUMNS: { id: PullbackSortColumn; label: string }[] = [
  { id: "name", label: ar.followedColCompany },
  { id: "symbol", label: ar.followedColSymbol },
  { id: "price", label: ar.pullbackLast },
  { id: "entry", label: ar.pullbackEntry },
  { id: "stop", label: ar.pullbackStop },
  { id: "target1", label: ar.pullbackTarget1 },
  { id: "target2", label: ar.pullbackTarget2 },
  { id: "kind", label: ar.pullbackKind },
  { id: "ready", label: ar.pullbackReady },
];

const READY_LABEL: Record<PullbackReadiness, string> = {
  confirmed: ar.pullbackReadyNow,
  waiting: ar.pullbackReadyWait,
  target: ar.pullbackReadyTarget,
};

const READY_CLASS: Record<PullbackReadiness, string> = {
  confirmed: "text-emerald-300",
  waiting: "text-amber-200",
  target: "text-rose-200",
};

export function PullbackDipCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = usePullbackDip(enabled);
  const [sort, setSort] = useState<PullbackSort | null>(null);
  const [locks, setLocks] = useState<ReadonlyMap<string, PullbackLevelLock>>(() => readPullbackLocks());
  const symbols = useMemo(() => (enabled ? rows.map((row) => row.symbol) : []), [enabled, rows]);
  const livePrices = useTapeLastPrices(symbols);
  const stale = useStaleSnapshots();
  const liveFeed = useLiveFeedQuotes();
  const priced = useMemo(
    () =>
      rows.map((row) => {
        const quote = livePrices.get(row.symbol);
        return quote == null ? { ...row, lastPrice: Number.NaN } : applyPullbackLivePrice(row, quote);
      }),
    [livePrices, rows],
  );
  const quoted = useMemo(() => holdPullbackLevels(locks, priced).rows, [locks, priced]);
  const filtered = useMemo(
    () => quoted.filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [quoted, shariahFilter],
  );
  useEffect(() => {
    setLocks((current) => {
      const next = holdPullbackLevels(current, priced).locks;
      return samePullbackLocks(current, next) ? current : next;
    });
  }, [priced]);
  useEffect(() => {
    writePullbackLocks(locks);
  }, [locks]);
  const tableRows = useMemo(() => orderPullbackRows(filtered, sort), [filtered, sort]);
  const unsynced = useMemo(() => {
    const session = buildQuoteSession(liveFeed);
    const flags = new Map<string, boolean>();
    for (const row of filtered) {
      flags.set(
        row.symbol,
        canonicalCloseFields(session.quoteMap.get(row.symbol)).unsynced ||
          pullbackQuoteUnsynced(row, stale, liveFeed, session.quoteMap.get(row.symbol)?.lag === true),
      );
    }
    return flags;
  }, [filtered, liveFeed, stale]);
  const ictHints = useMemo(() => {
    const hints = new Map<string, { unsynced?: boolean }>();
    for (const row of filtered) hints.set(row.symbol, { unsynced: unsynced.get(row.symbol) === true });
    return hints;
  }, [filtered, unsynced]);
  const ictTiming = useIctTiming(
    useMemo(() => filtered.map((row) => row.symbol), [filtered]),
    enabled,
    ictHints,
  );

  return (
    <section
      data-pullback-dip
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <style>{`
        [data-pullback-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-pullback-table] th, [data-pullback-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
        [data-pullback-table] th button { white-space: normal; }
        [data-pullback-table] td[data-snatch-qualified="true"] {
          background: rgba(250, 204, 21, 0.22);
          color: #fde047;
          border-color: rgba(250, 204, 21, 0.75);
          box-shadow: inset -3px 0 0 #facc15;
        }
        [data-pullback-table] td[data-snatch-qualified="true"] button { color: #fde047; }
        [data-theme="light"] [data-pullback-table] td[data-snatch-qualified="true"] {
          background: rgba(250, 204, 21, 0.38);
          color: #854d0e;
          border-color: #ca8a04;
          box-shadow: inset -3px 0 0 #a16207;
        }
        [data-theme="light"] [data-pullback-table] td[data-snatch-qualified="true"] button { color: #854d0e; }
      `}</style>
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.pullbackTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.pullbackHint}</p>
      </div>
      {error && filtered.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && filtered.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.pullbackEmpty}</p>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-hidden">
          <QuoteSyncHint pending={[...unsynced.values()].some(Boolean)} />
          <table data-pullback-table className="w-full max-w-full table-fixed border-collapse text-center">
            <colgroup>
              <col className="w-[13%]" />
              <col className="w-[7%]" />
              <col className="w-[9%]" />
              <col className="w-[11%]" />
              <col className="w-[10%]" />
              <col className="w-[10%]" />
              <col className="w-[10%]" />
              <col className="w-[12%]" />
              <col className="w-[18%]" />
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((column) => {
                  const active = sort?.column === column.id ? sort.dir : null;
                  return (
                    <th
                      key={column.id}
                      aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"}
                      className="border border-zinc-600 px-0 py-1 align-middle"
                    >
                      <button
                        type="button"
                        onClick={() => setSort((current) => nextPullbackSort(current, column.id))}
                        className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[9px] font-bold leading-tight sm:text-[11px] ${
                          active ? "text-sky-200" : "text-zinc-300"
                        }`}
                      >
                        <span aria-hidden className="h-2 text-[8px] leading-none text-sky-300">
                          {active === "asc" ? "▲" : active === "desc" ? "▼" : ""}
                        </span>
                        <span>{column.label}</span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row) => (
                <PullbackRowView
                  key={row.symbol}
                  row={row}
                  unsynced={unsynced.get(row.symbol) === true}
                  timing={ictTiming.get(row.symbol)}
                  onOpen={onOpenSymbol}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Readiness({ row }: { row: PullbackRow }) {
  const readiness = pullbackReadiness(row);
  return (
    <span
      data-pullback-readiness={readiness}
      className={`whitespace-normal break-words text-[9px] font-bold leading-tight sm:text-[11px] ${READY_CLASS[readiness]}`}
    >
      {READY_LABEL[readiness]}
    </span>
  );
}

function PullbackRowView({
  row,
  unsynced,
  timing,
  onOpen,
}: {
  row: PullbackRow;
  unsynced: boolean;
  timing: IctTimingResult | undefined;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const tone = pullbackPriceTone(row);
  const qualified = isSnatchQualified(row, { unsynced });
  const name = shortCompanyName(row.name) || row.name;
  const companyTitle = qualified ? `${row.name} · ${ar.pullbackQualified}` : row.name;
  const quote = useCanonicalQuote(row.symbol);
  const link = quoteLinkAttrs(quote);
  return (
    <tr
      data-pullback-row={row.symbol}
      data-session-date={link["data-session-date"]}
      data-sync-status={unsynced ? "unsynced" : link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      className="bg-zinc-950/40"
    >
      <td className={CELL} data-snatch-qualified={qualified ? "true" : "false"}>
        <button
          type="button"
          title={companyTitle}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full min-w-0 whitespace-normal break-words text-[10px] font-bold leading-tight text-zinc-50 sm:text-xs"
        >
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
          {qualified ? (
            <span className="mt-0.5 block text-[8px] font-bold leading-none sm:text-[9px]">{ar.pullbackQualified}</span>
          ) : null}
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td data-price-tone={tone ?? "none"} className={`${NUM} ${tone ? priceToneClass[tone] : ""}`} dir="ltr">
        {unsynced || !Number.isFinite(row.lastPrice) ? "-" : formatPrice(row.lastPrice)}
        <UnsyncedPriceMark show={unsynced || !Number.isFinite(row.lastPrice)} />
        <StaleSnapshotBadge symbol={row.symbol} />
      </td>
      <td className={CELL}>
        <span
          data-entry-price
          dir="ltr"
          className={`inline-block max-w-full rounded border px-0.5 font-mono text-[9px] font-black tabular-nums leading-tight sm:text-xs ${entryPriceClass}`}
        >
          {formatPrice(row.entry)}
        </span>
      </td>
      <td className={`${NUM} followed-down`} dir="ltr">
        {formatPrice(row.stop)}
      </td>
      <td className={`${NUM} followed-up`} dir="ltr">
        {formatPrice(row.target1)}
      </td>
      <td className={`${NUM} followed-up`} dir="ltr">
        {formatPrice(row.target2)}
      </td>
      <td className={CELL}>
        <span data-pullback-kind={row.kind} className="whitespace-normal break-words text-[10px] font-bold leading-tight text-sky-100 sm:text-xs">
          {pullbackKindLabel(row.kind)}
        </span>
      </td>
      <td className={CELL}>
        <Readiness row={row} />
        <IctTimingPill result={timing} blocker={unsynced ? "غير متزامن" : null} />
      </td>
    </tr>
  );
}

function pullbackQuoteUnsynced(
  row: PullbackRow,
  stale: ReadonlyMap<string, string>,
  feed: ReturnType<typeof useLiveFeedQuotes>,
  lag: boolean,
): boolean {
  if (!Number.isFinite(row.lastPrice) || !(row.lastPrice > 0)) return true;
  if (lag) return true;
  const live = liveStockQuote(feed.stocks, row.symbol);
  if (stale.has(row.symbol) && !live) return true;
  if (live && live.price > 0 && Math.abs(live.price - row.lastPrice) >= 0.015) return true;
  return false;
}

const LOCK_KEY = "rizg-pullback-entry-locks";

function readPullbackLocks(): Map<string, PullbackLevelLock> {
  if (typeof sessionStorage === "undefined") return new Map();
  try {
    const raw = JSON.parse(sessionStorage.getItem(LOCK_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return new Map();
    const locks = new Map<string, PullbackLevelLock>();
    for (const item of raw) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [symbol, lock] = item as [unknown, Partial<PullbackLevelLock>];
      if (typeof symbol !== "string" || !lock || typeof lock.entry !== "number") continue;
      if (typeof lock.stop !== "number" || typeof lock.target1 !== "number" || typeof lock.target2 !== "number") continue;
      if (typeof lock.key !== "string") continue;
      locks.set(symbol, {
        key: lock.key,
        entry: lock.entry,
        stop: lock.stop,
        target1: lock.target1,
        target2: lock.target2,
        invalidated: lock.invalidated === true,
      });
    }
    return locks;
  } catch {
    return new Map();
  }
}

function writePullbackLocks(locks: ReadonlyMap<string, PullbackLevelLock>) {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(LOCK_KEY, JSON.stringify([...locks.entries()]));
  } catch {
    /* a private browser can keep the lock in memory for this visit */
  }
}

function samePullbackLocks(left: ReadonlyMap<string, PullbackLevelLock>, right: ReadonlyMap<string, PullbackLevelLock>): boolean {
  if (left.size !== right.size) return false;
  for (const [symbol, lock] of right) {
    const prior = left.get(symbol);
    if (
      !prior ||
      prior.key !== lock.key ||
      prior.invalidated !== lock.invalidated ||
      prior.entry !== lock.entry ||
      prior.stop !== lock.stop ||
      prior.target1 !== lock.target1 ||
      prior.target2 !== lock.target2
    ) {
      return false;
    }
  }
  return true;
}
