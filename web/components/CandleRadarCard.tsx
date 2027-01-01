"use client";

import { useMemo, useState, type ReactNode } from "react";

import { CandlePatternModal } from "@/components/CandlePatternModal";
import { DataSkeleton } from "@/components/DataSkeleton";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { useCandleRadar } from "@/hooks/useCandleRadar";
import { useNavView } from "@/hooks/useNavView";
import { useCanonicalQuote, useQuoteSession } from "@/hooks/useQuoteSession";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import {
  CANDLE_LOOKBACK_OPTIONS,
  CANDLE_STATUSES,
  DEFAULT_CANDLE_LOOKBACK,
  formatRewardRisk,
  isCandleLookbackId,
  type CandleGuidance,
  type CandleLookbackId,
  type CandleRadarRow,
  type CandleStatus,
} from "@/lib/candleRadar";
import { LISTED_COMPANIES, normalizeCompanyQuery } from "@/lib/listedCompanies";
import { formatPrice } from "@/lib/liquidity";
import { canonicalCloseFields, quoteLinkAttrs } from "@/lib/quoteSession";
import { type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const CELL = "overflow-hidden border px-0.5 py-1 align-middle text-[10px] leading-tight sm:px-1 sm:text-xs";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

const COLUMNS = [
  { id: "name", label: "الشركة" },
  { id: "symbol", label: "الرمز" },
  { id: "close", label: "سعر الإغلاق" },
  { id: "status", label: "حالة الشمعة" },
  { id: "guidance", label: "التوجيه" },
  { id: "price", label: "السعر" },
  { id: "target", label: "الهدف" },
  { id: "stop", label: "الوقف" },
] as const;

const GUIDANCE_TONE: Record<CandleGuidance, string> = {
  شراء: "candle-guidance-buy",
  بيع: "candle-guidance-sell",
  مراقبة: "candle-guidance-watch",
};

function dash(value: number | null, gated: boolean): string {
  if (gated || value == null) return "—";
  return formatPrice(value);
}

const ENGLISH_NAMES = new Map(LISTED_COMPANIES.map((item) => [item.symbol, item.nameEn || ""]));

function candleRowMatches(row: CandleRadarRow, query: string): boolean {
  const needle = normalizeCompanyQuery(query);
  if (!needle) return true;
  const haystack = normalizeCompanyQuery(`${row.symbol}${row.name}${ENGLISH_NAMES.get(row.symbol) || ""}`);
  return haystack.includes(needle) || row.symbol.includes(needle);
}

export function CandleRadarCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<CandleStatus | "all">("all");
  const [lookback, setLookback] = useState<CandleLookbackId>(DEFAULT_CANDLE_LOOKBACK);
  const [query, setQuery] = useState("");
  const [openRow, setOpenRow] = useState<CandleRadarRow | null>(null);
  const { rows, loading, error } = useCandleRadar(enabled, shariahFilter, lookback);
  useNavView("candleStatusFilter", statusFilter, (value) => {
    if (value === "all" || (CANDLE_STATUSES as readonly string[]).includes(value)) {
      setStatusFilter(value as CandleStatus | "all");
    }
  });
  useNavView("candleLookback", lookback, (value) => {
    if (isCandleLookbackId(value)) setLookback(value);
  });
  useNavView("candleSearch", query, setQuery);
  useTapeLastPrices(useMemo(() => rows.map((row) => row.symbol), [rows]));
  const quoteSession = useQuoteSession();
  const quotesPending = rows.some((row) => canonicalCloseFields(quoteSession.quoteMap.get(row.symbol)).unsynced);
  const visible = useMemo(() => {
    const scoped = statusFilter === "all" ? rows : rows.filter((row) => row.status === statusFilter);
    return scoped.filter((row) => candleRowMatches(row, query));
  }, [query, rows, statusFilter]);

  return (
    <section data-candle-radar className="min-w-0 max-w-full overflow-x-hidden rounded-2xl border border-violet-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.candleRadarTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{ar.candleRadarHint}</p>
        <QuoteSyncHint pending={quotesPending} />
      </div>
      <div className="mb-3 flex w-full justify-center">
        <input
          data-candle-search
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          maxLength={80}
          placeholder={ar.candleRadarSearch}
          aria-label={ar.candleRadarSearch}
          autoComplete="off"
          className="min-h-11 w-full max-w-md rounded-xl border px-3 text-sm outline-none"
        />
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-center gap-1.5" role="group" aria-label={ar.candleRadarLookback}>
        {CANDLE_LOOKBACK_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            data-candle-lookback={option.id}
            aria-pressed={lookback === option.id}
            onClick={() => {
              setLookback(option.id);
              setOpenRow(null);
            }}
            className={`rounded-full border px-3 py-1 text-[12px] font-bold ${
              lookback === option.id ? "border-violet-300 bg-violet-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-200"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap items-center justify-center gap-1.5" role="group" aria-label={ar.candleRadarTitle}>
        <FilterChip id="all" label={ar.candleRadarAll} active={statusFilter === "all"} onPick={() => setStatusFilter("all")} />
        {CANDLE_STATUSES.map((status) => (
          <FilterChip
            key={status}
            id={status}
            label={status}
            active={statusFilter === status}
            onPick={() => setStatusFilter(status)}
          />
        ))}
      </div>
      {error && rows.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && rows.length === 0 ? (
        <DataSkeleton kind="table" rows={4} />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">
          {query.trim() ? ar.candleRadarSearchEmpty : ar.candleRadarEmpty}
        </p>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-auto">
          <table data-candle-table className="w-full min-w-[44rem] table-fixed border-collapse text-center">
            <thead>
              <tr>
                {COLUMNS.map((column) => (
                  <th key={column.id} className="border px-1 py-1 text-[10px] font-bold sm:text-xs">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <CandleRadarRowView key={row.symbol} row={row} onOpen={onOpenSymbol} onOpenPattern={setOpenRow} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <CandlePatternModal row={openRow} onClose={() => setOpenRow(null)} />
    </section>
  );
}

function FilterChip({
  id,
  label,
  active,
  onPick,
}: {
  id: string;
  label: string;
  active: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      data-candle-filter={id}
      aria-pressed={active}
      onClick={onPick}
      className={`rounded-full border px-3 py-1 text-[12px] font-bold ${
        active ? "border-violet-300 bg-violet-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-200"
      }`}
    >
      {label}
    </button>
  );
}

function CandleRadarRowView({
  row,
  onOpen,
  onOpenPattern,
}: {
  row: CandleRadarRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
  onOpenPattern: (row: CandleRadarRow) => void;
}) {
  const quote = useCanonicalQuote(row.symbol);
  const link = quoteLinkAttrs(quote);
  const name = shortCompanyName(row.name) || row.name;
  const gated = row.unsynced;
  return (
    <tr
      data-candle-row={row.symbol}
      data-session-date={link["data-session-date"]}
      data-sync-status={link["data-sync-status"]}
      data-source-age={link["data-source-age"]}
      className="candle-radar-row"
    >
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="candle-radar-name w-full min-w-0 whitespace-normal break-words text-[10px] font-bold leading-tight sm:text-xs"
        >
          {name}
          <PureCrescent symbol={row.symbol} />
          <LossFlag symbol={row.symbol} />
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={NUM} dir="ltr">
        {row.closePrice == null ? "—" : formatPrice(row.closePrice)}
      </td>
      <td className={`${CELL} candle-status-cell`}>
        <button
          type="button"
          data-candle-status={row.status}
          onClick={() => onOpenPattern(row)}
          className="candle-status-chip mx-auto inline-flex max-w-full items-center justify-center truncate rounded-full border px-2 py-0.5 text-[10px] font-bold sm:text-xs"
        >
          {row.status}
        </button>
      </td>
      <td className={CELL}>
        <div className="flex flex-col items-center gap-1">
          <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold sm:text-xs ${GUIDANCE_TONE[row.guidance]}`}>
            {row.guidance}
          </span>
          {row.gate ? <span className="candle-gate text-[9px] font-bold">{row.gate}</span> : null}
          <span className="candle-rr font-mono text-[9px] tabular-nums">{formatRewardRisk(row.rr)}</span>
          <span className="candle-volume text-[9px]">{row.volumeTag}</span>
        </div>
      </td>
      <td className={CELL}>
        <PriceCell value={row.price} unsynced={row.unsynced} symbol={row.symbol} />
      </td>
      <td className={NUM} dir="ltr">
        {dash(row.target, gated)}
      </td>
      <td className={NUM} dir="ltr">
        {dash(row.stop, gated)}
      </td>
    </tr>
  );
}

function PriceCell({ value, unsynced, symbol }: { value: number | null; unsynced: boolean; symbol: string }): ReactNode {
  return (
    <>
      <span dir="ltr" className="inline-block font-mono font-bold tabular-nums">
        {value == null ? "—" : formatPrice(value)}
      </span>
      <UnsyncedPriceMark show={unsynced} />
      <StaleSnapshotBadge symbol={symbol} />
    </>
  );
}
