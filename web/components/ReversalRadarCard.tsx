"use client";

import { useMemo, useState, type ReactNode } from "react";

import { LiquidityHuntCard } from "@/components/LiquidityHuntCard";
import { DataSkeleton } from "@/components/DataSkeleton";
import { entryPriceClass } from "@/components/EntryPriceMark";
import { priceToneClass } from "@/components/priceToneClass";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { useCanonicalQuote, useQuoteSession } from "@/hooks/useQuoteSession";
import { quoteLinkAttrs } from "@/lib/quoteSession";
import { useReversalRadar } from "@/hooks/useReversalRadar";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { canonicalCloseFields } from "@/lib/quoteSession";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { ar } from "@/lib/ar";
import { formatPrice } from "@/lib/liquidity";
import { reversalEmptyDetail, reversalIsComplete, reversalPriceTone, reversalProgress, type LiquidityMark, type ReversalRow, type ReversalTimeframe } from "@/lib/reversalRadar";
import { nextReversalSort, orderReversalRows, type ReversalSort, type ReversalSortColumn } from "@/lib/reversalRadarTableSort";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const LIQUIDITY_TONE: Record<LiquidityMark, string> = {
  confirmed: "followed-up",
  thin: "text-zinc-300",
  anomalous: "followed-down",
  absent: "text-zinc-400",
};

const REVERSAL_COLUMNS: { id: ReversalSortColumn; label: string; width: string }[] = [
  { id: "name", label: "الشركة", width: "14%" },
  { id: "symbol", label: "الرمز", width: "8%" },
  { id: "price", label: "السعر", width: "11%" },
  { id: "status", label: "الحالة", width: "12%" },
  { id: "rsi", label: "RSI", width: "8%" },
  { id: "liquidity", label: "السيولة", width: "13%" },
  { id: "progress", label: "الاكتمال", width: "10%" },
  { id: "checks", label: "الشروط", width: "24%" },
];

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
  const [sort, setSort] = useState<ReversalSort | null>(null);
  const allowed = useMemo(
    () => rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [rows, shariahFilter],
  );
  const counts = useMemo(
    () => ({
      daily: allowed.filter((row) => row.timeframe === "daily").length,
      "4h": allowed.filter((row) => row.timeframe === "4h").length,
    }),
    [allowed],
  );
  const frameRows = useMemo(() => allowed.filter((row) => row.timeframe === frame), [allowed, frame]);
  const complete = useMemo(() => orderReversalRows(frameRows.filter((row) => reversalIsComplete(row)), sort), [frameRows, sort]);
  const near = useMemo(() => orderReversalRows(frameRows.filter((row) => !reversalIsComplete(row)), sort), [frameRows, sort]);
  useTapeLastPrices(useMemo(() => allowed.map((row) => row.symbol), [allowed]));
  const quoteSession = useQuoteSession();
  const quotesPending = allowed.some((row) => canonicalCloseFields(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase())).unsynced);

  return (
    <section data-reversal-radar className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.reversalTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.reversalHint}</p>
        <QuoteSyncHint pending={quotesPending} />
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
            {label}{" "}
            <span dir="ltr" className="font-mono tabular-nums">
              {counts[id]}
            </span>
          </button>
        ))}
      </div>
      <style>{`
        [data-reversal-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-reversal-table] th, [data-reversal-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
        [data-reversal-table] th button { white-space: normal; }
      `}</style>
      {error && frameRows.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && frameRows.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : frameRows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">
          <p>{ar.reversalEmpty}</p>
          <p data-reversal-empty-diag className="mx-auto mt-2 max-w-2xl text-xs leading-relaxed text-zinc-400">
            {reversalEmptyDetail(payload?.diagnostics ?? null, frame)}
          </p>
        </div>
      ) : (
        <div className="w-full min-w-0 max-w-full space-y-4 overflow-x-hidden">
          {complete.length > 0 ? (
            <ReversalTable columns={REVERSAL_COLUMNS} sort={sort} onSort={(column) => setSort((current) => nextReversalSort(current, column))}>
              {complete.map((row) => (
                <ReversalTableRow key={`${row.timeframe}-${row.symbol}`} row={row} onOpen={onOpenSymbol} />
              ))}
            </ReversalTable>
          ) : null}
          {near.length > 0 ? (
            <div className="min-w-0 max-w-full">
              <h3 data-near-setup className="mb-2 text-sm font-bold text-amber-100">إعدادات قريبة من الاكتمال</h3>
              <ReversalTable columns={REVERSAL_COLUMNS} sort={sort} onSort={(column) => setSort((current) => nextReversalSort(current, column))}>
                {near.map((row) => (
                  <ReversalTableRow key={`${row.timeframe}-${row.symbol}`} row={row} onOpen={onOpenSymbol} />
                ))}
              </ReversalTable>
            </div>
          ) : null}
        </div>
      )}
      <LiquidityHuntCard shariahFilter={shariahFilter} enabled={enabled} onOpenSymbol={onOpenSymbol} />
    </section>
  );
}

const CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[9px] leading-tight sm:text-[11px]";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

function ReversalTable({
  columns,
  sort,
  onSort,
  children,
}: {
  columns: { id: ReversalSortColumn; label: string; width: string }[];
  sort: ReversalSort | null;
  onSort: (column: ReversalSortColumn) => void;
  children: ReactNode;
}) {
  return (
    <table data-reversal-table className="w-full max-w-full table-fixed border-collapse text-center">
      <colgroup>
        {columns.map((column) => (
          <col key={column.id} style={{ width: column.width }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {columns.map((column) => {
            const active = sort?.column === column.id ? sort.dir : null;
            return (
              <th key={column.id} aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"} className="border border-zinc-600 px-0 py-1 align-middle">
                <button
                  type="button"
                  onClick={() => onSort(column.id)}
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
      <tbody>{children}</tbody>
    </table>
  );
}

function ReversalTableRow({
  row,
  onOpen,
}: {
  row: ReversalRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const quote = useCanonicalQuote(row.symbol);
  const fields = canonicalCloseFields(quote);
  const shownPrice = fields.price;
  const link = quoteLinkAttrs(quote);
  const shown = shownPrice == null ? { ...row, lastPrice: Number.NaN } : shownPrice === row.lastPrice ? row : { ...row, lastPrice: shownPrice };
  const progress = reversalProgress(shown);
  const pending = progress.total - progress.met;
  const tone = reversalPriceTone(shown);
  const status = reversalStatus(shown);
  const name = shortCompanyName(row.name) || row.name;
  return (
    <tr
      data-reversal-row={row.symbol}
      data-near={reversalIsComplete(row) ? "no" : "yes"}
      data-session-date={link["data-session-date"]}
      data-sync-status={link["data-sync-status"]}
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
      <td className={CELL}>
        <span data-price-tone={tone ?? "none"} dir="ltr" className={`inline-block max-w-full rounded px-0.5 font-mono font-bold tabular-nums ${tone ? priceToneClass[tone] : ""}`}>
          {shownPrice == null ? "-" : formatPrice(shown.lastPrice)}
        </span>
        <UnsyncedPriceMark show={shownPrice == null} />
        <StaleSnapshotBadge symbol={row.symbol} />
        {shown.entryReady ? (
          <span dir="ltr" className={`mt-0.5 inline-block max-w-full rounded border px-0.5 font-mono font-black tabular-nums ${entryPriceClass}`}>
            {formatPrice(shown.lastPrice)}
          </span>
        ) : null}
      </td>
      <td className={CELL}>
        <span className={`font-bold ${shown.entryReady ? "followed-up" : shown.exitReady || shown.stopHit ? "followed-down" : "text-amber-100"}`}>{status}</span>
      </td>
      <td className={NUM} dir="ltr">
        {row.rsi.toFixed(1)}
      </td>
      <td className={CELL}>
        <span className={`font-bold ${LIQUIDITY_TONE[row.liquidity]}`}>{liquidityLabel(row.liquidity)}</span>
      </td>
      <td className={NUM} dir="ltr">
        {progress.met}/{progress.total}
      </td>
      <td className={CELL} title={[...row.entryChecks, ...row.exitChecks].map((check) => `${check.met ? "متحقق" : "متبقٍ"} ${check.label}`).join(" · ")}>
        <p className="whitespace-normal break-words text-[8px] font-bold leading-tight sm:text-[10px]">
          <span className="followed-up">متحقق {progress.met}</span>
          {" · "}
          <span className="text-zinc-400">متبقٍ {pending}</span>
        </p>
      </td>
    </tr>
  );
}

function reversalStatus(row: ReversalRow): string {
  if (row.stopHit) return ar.reversalStopHit;
  if (row.entryReady) return ar.reversalEntryReady;
  if (row.exitReady) return ar.reversalExitReady;
  if (row.partialReady) return ar.reversalPartialReady;
  return ar.reversalWatch;
}

function liquidityLabel(mark: LiquidityMark): string {
  if (mark === "confirmed") return ar.reversalLiquidityConfirmed;
  if (mark === "anomalous") return ar.reversalLiquidityFake;
  if (mark === "thin") return ar.reversalLiquidityThin;
  return ar.reversalLiquidityAbsent;
}
