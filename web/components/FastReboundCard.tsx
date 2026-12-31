"use client";

import { useEffect, useMemo, useState } from "react";

import { entryPriceClass } from "@/components/EntryPriceMark";
import { DataSkeleton } from "@/components/DataSkeleton";
import { priceToneClass } from "@/components/priceToneClass";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { quoteLinkAttrs } from "@/lib/quoteSession";
import { useFastRebound } from "@/hooks/useFastRebound";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { ar } from "@/lib/ar";
import {
  applyFastReboundLivePrice,
  fastReboundClassLabel,
  fastReboundOhlcTone,
  fastReboundPriceTone,
  fastReboundSessionsLabel,
  holdFastReboundLevels,
  visibleFastReboundRows,
  type FastReboundFilter,
  type FastReboundLevelLock,
  type FastReboundRow,
} from "@/lib/fastRebound";
import { nextFastReboundSort, orderFastReboundRows, type FastReboundSort, type FastReboundSortColumn } from "@/lib/fastReboundTableSort";
import { guidanceBadgeClass } from "@/lib/followedGuidance";
import { formatPrice } from "@/lib/liquidity";
import type { ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const CELL = "overflow-hidden border border-zinc-600 px-0 py-1 align-middle text-[9px] leading-tight sm:px-0.5 sm:text-[11px]";
const NUM = `${CELL} font-mono tabular-nums`;

const COLUMNS: { id: FastReboundSortColumn; label: string }[] = [
  { id: "name", label: ar.followedColCompany },
  { id: "symbol", label: ar.followedColSymbol },
  { id: "class", label: ar.fastReboundClass },
  { id: "score", label: ar.fastReboundScore },
  { id: "range", label: ar.fastReboundRange },
  { id: "ready", label: ar.fastReboundReady },
  { id: "guidance", label: ar.fastReboundGuidance },
  { id: "entry", label: ar.fastReboundEntry },
  { id: "price", label: ar.fastReboundLast },
];

const FILTERS: { id: FastReboundFilter; label: string }[] = [
  { id: "all", label: ar.fastReboundFilterAll },
  { id: "strong", label: ar.fastReboundFilterStrong },
];

const READY_CLASS = {
  confirmed: "text-emerald-300",
  near: "text-sky-200",
  stable: "text-amber-200",
  waiting: "text-zinc-400",
} as const;

export function FastReboundCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = useFastRebound(enabled);
  const [sort, setSort] = useState<FastReboundSort | null>(null);
  const [mode, setMode] = useState<FastReboundFilter>("all");
  const [locks, setLocks] = useState<ReadonlyMap<string, FastReboundLevelLock>>(() => readLocks());
  const symbols = useMemo(() => (enabled ? rows.map((row) => row.symbol) : []), [enabled, rows]);
  const livePrices = useTapeLastPrices(symbols);
  const priced = useMemo(
    () =>
      rows.map((row) => {
        const quote = livePrices.get(row.symbol);
        return quote == null ? { ...row, lastPrice: Number.NaN } : applyFastReboundLivePrice(row, quote);
      }),
    [livePrices, rows],
  );
  const quoted = useMemo(() => holdFastReboundLevels(locks, priced).rows, [locks, priced]);
  const focused = useMemo(() => visibleFastReboundRows(quoted, mode, shariahFilter), [mode, quoted, shariahFilter]);
  useEffect(() => {
    setLocks((current) => {
      const next = holdFastReboundLevels(current, priced).locks;
      return sameLocks(current, next) ? current : next;
    });
  }, [priced]);
  useEffect(() => {
    writeLocks(locks);
  }, [locks]);
  const tableRows = useMemo(() => orderFastReboundRows(focused, sort), [focused, sort]);
  const eligibleCount = useMemo(() => visibleFastReboundRows(quoted, "all", shariahFilter).length, [quoted, shariahFilter]);

  return (
    <section
      data-fast-rebound
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <style>{`
        [data-fast-rebound-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-fast-rebound-table] th, [data-fast-rebound-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
        [data-fast-rebound-table] th button { white-space: normal; }
      `}</style>
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.fastReboundTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.fastReboundHint}</p>
        <div className="mx-auto mt-3 flex max-w-full flex-wrap items-center justify-center gap-1.5">
          {FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              data-fast-rebound-filter={item.id}
              aria-pressed={mode === item.id}
              onClick={() => setMode(item.id)}
              className={`max-w-full rounded-full border px-2.5 py-1 text-[11px] font-bold leading-none sm:text-xs ${
                mode === item.id ? "border-sky-300/60 bg-sky-400/20 text-sky-50" : "border-zinc-700 bg-zinc-950/40 text-zinc-300"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {error && eligibleCount === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && eligibleCount === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : tableRows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">
          {mode === "strong" && eligibleCount > 0 ? ar.fastReboundStrongEmpty : ar.fastReboundEmpty}
        </p>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-hidden">
          <QuoteSyncHint pending={tableRows.some((row) => !Number.isFinite(row.lastPrice) || !(row.lastPrice > 0))} />
          <table data-fast-rebound-table className="w-full max-w-full table-fixed border-collapse text-center">
            <colgroup>
              <col className="w-[16%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[10%]" />
              <col className="w-[11%]" />
              <col className="w-[13%]" />
              <col className="w-[12%]" />
              <col className="w-[11%]" />
              <col className="w-[10%]" />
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
                        onClick={() => setSort((current) => nextFastReboundSort(current, column.id))}
                        className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[8px] font-bold leading-tight sm:text-[10px] ${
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
                <FastReboundRowView key={row.symbol} row={row} onOpen={onOpenSymbol} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function FastReboundRowView({
  row,
  onOpen,
}: {
  row: FastReboundRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const tone = fastReboundPriceTone(row);
  const ohlc = tone ? null : fastReboundOhlcTone(row);
  const name = shortCompanyName(row.name) || row.name;
  const klass = fastReboundClassLabel(row.symbol, row.shariahStatus);
  const scoreClass = row.score > 0 ? "num-up" : "num-flat";
  const quote = useCanonicalQuote(row.symbol);
  const link = quoteLinkAttrs(quote);
  const unsynced = !Number.isFinite(row.lastPrice) || !(row.lastPrice > 0);
  return (
    <tr
      data-fast-rebound-row={row.symbol}
      data-session-date={link["data-session-date"]}
      data-sync-status={unsynced ? "unsynced" : link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      className="bg-zinc-950/40"
    >
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full min-w-0 whitespace-normal break-words text-[9px] font-bold leading-tight text-zinc-50 sm:text-[11px]"
        >
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={`${CELL} font-bold ${klass === "نقية" ? "text-emerald-300" : klass === "مختلطة" ? "text-amber-200" : "text-zinc-400"}`}>
        {klass}
      </td>
      <td className={CELL}>
        <span dir="ltr" className={`block font-mono text-[10px] font-black tabular-nums sm:text-xs ${scoreClass}`}>
          {Math.round(row.score)}
        </span>
        <span className="mt-0.5 block whitespace-normal break-words text-[8px] leading-tight text-zinc-400 sm:text-[10px]">
          {fastReboundSessionsLabel(row.recoverySessions)}
        </span>
      </td>
      <td className={CELL}>
        <span className="block whitespace-normal break-words font-bold text-zinc-100">{row.rangeLabel}</span>
        <span dir="ltr" className={`mt-0.5 block font-mono tabular-nums ${row.rangePct > 0 ? "num-up" : "num-flat"}`}>
          {row.rangePct.toFixed(2)}%
        </span>
      </td>
      <td className={CELL}>
        <span
          data-fast-rebound-readiness={row.readiness}
          className={`whitespace-normal break-words font-bold ${READY_CLASS[row.readiness]}`}
        >
          {row.readinessLabel}
        </span>
      </td>
      <td className={CELL}>
        {row.guidance ? (
          <span
            data-guidance={row.guidance}
            className={`inline-flex max-w-full whitespace-normal break-words rounded-full border px-1 py-0.5 text-[8px] font-bold leading-tight sm:text-[10px] ${guidanceBadgeClass(row.guidance)}`}
          >
            {row.guidance}
          </span>
        ) : (
          "—"
        )}
      </td>
      <td className={CELL}>
        {row.entry != null ? (
          <span
            data-entry-price
            dir="ltr"
            className={`inline-block max-w-full rounded border px-0.5 font-mono text-[8px] font-black tabular-nums leading-tight sm:text-[10px] ${entryPriceClass}`}
          >
            {formatPrice(row.entry)}
          </span>
        ) : (
          "—"
        )}
      </td>
      <td
        data-price-tone={tone ?? "none"}
        data-ohlc={ohlc ?? "flat"}
        className={`${NUM} ${tone ? priceToneClass[tone] : ohlc === "up" ? "num-up" : ohlc === "down" ? "num-down" : ""}`}
        dir="ltr"
      >
        {unsynced ? "-" : formatPrice(row.lastPrice)}
        <UnsyncedPriceMark show={unsynced} />
        <StaleSnapshotBadge symbol={row.symbol} />
      </td>
    </tr>
  );
}

const LOCK_KEY = "rizg-fast-rebound-entry-locks";

function readLocks(): Map<string, FastReboundLevelLock> {
  if (typeof sessionStorage === "undefined") return new Map();
  try {
    const raw = JSON.parse(sessionStorage.getItem(LOCK_KEY) || "[]") as unknown;
    if (!Array.isArray(raw)) return new Map();
    const locks = new Map<string, FastReboundLevelLock>();
    for (const item of raw) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [symbol, lock] = item as [unknown, Partial<FastReboundLevelLock>];
      if (typeof symbol !== "string" || !lock || typeof lock.entry !== "number" || typeof lock.key !== "string") continue;
      locks.set(symbol, {
        key: lock.key,
        entry: lock.entry,
        stop: typeof lock.stop === "number" ? lock.stop : null,
        target: typeof lock.target === "number" ? lock.target : null,
        invalidated: lock.invalidated === true,
      });
    }
    return locks;
  } catch {
    return new Map();
  }
}

function writeLocks(locks: ReadonlyMap<string, FastReboundLevelLock>) {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(LOCK_KEY, JSON.stringify([...locks.entries()]));
  } catch {
    /* a private browser can keep the lock in memory for this visit */
  }
}

function sameLocks(left: ReadonlyMap<string, FastReboundLevelLock>, right: ReadonlyMap<string, FastReboundLevelLock>): boolean {
  if (left.size !== right.size) return false;
  for (const [symbol, lock] of right) {
    const prior = left.get(symbol);
    if (
      !prior ||
      prior.key !== lock.key ||
      prior.invalidated !== lock.invalidated ||
      prior.entry !== lock.entry ||
      prior.stop !== lock.stop ||
      prior.target !== lock.target
    ) {
      return false;
    }
  }
  return true;
}
