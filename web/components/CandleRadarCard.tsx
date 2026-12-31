"use client";

import { useMemo, useState, type ReactNode } from "react";

import { CandlePatternModal } from "@/components/CandlePatternModal";
import { DataSkeleton } from "@/components/DataSkeleton";
import { LossFlag } from "@/components/LossFlag";
import { QuoteSyncHint, UnsyncedPriceMark } from "@/components/QuoteSyncHint";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { useCandleRadar } from "@/hooks/useCandleRadar";
import { useNavView } from "@/hooks/useNavView";
import { useCanonicalQuote, useQuoteSession } from "@/hooks/useQuoteSession";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import {
  CANDLE_STATUSES,
  formatRewardRisk,
  type CandleGuidance,
  type CandleRadarRow,
  type CandleStatus,
} from "@/lib/candleRadar";
import { formatPrice } from "@/lib/liquidity";
import { canonicalCloseFields, quoteLinkAttrs } from "@/lib/quoteSession";
import { type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[10px] leading-tight sm:px-1 sm:text-xs";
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
  شراء: "border-emerald-400/50 bg-emerald-500/15 text-emerald-100",
  بيع: "border-rose-400/50 bg-rose-500/15 text-rose-100",
  مراقبة: "border-amber-400/40 bg-amber-500/10 text-amber-100",
};

function dash(value: number | null, gated: boolean): string {
  if (gated || value == null) return "—";
  return formatPrice(value);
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
  const { rows, loading, error } = useCandleRadar(enabled, shariahFilter);
  const [statusFilter, setStatusFilter] = useState<CandleStatus | "all">("all");
  const [openStatus, setOpenStatus] = useState<CandleStatus | null>(null);
  useNavView("candleStatusFilter", statusFilter, (value) => {
    if (value === "all" || (CANDLE_STATUSES as readonly string[]).includes(value)) {
      setStatusFilter(value as CandleStatus | "all");
    }
  });
  useTapeLastPrices(useMemo(() => rows.map((row) => row.symbol), [rows]));
  const quoteSession = useQuoteSession();
  const quotesPending = rows.some((row) => canonicalCloseFields(quoteSession.quoteMap.get(row.symbol)).unsynced);
  const visible = useMemo(
    () => (statusFilter === "all" ? rows : rows.filter((row) => row.status === statusFilter)),
    [rows, statusFilter],
  );

  return (
    <section data-candle-radar className="min-w-0 max-w-full overflow-x-hidden rounded-2xl border border-violet-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.candleRadarTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{ar.candleRadarHint}</p>
        <QuoteSyncHint pending={quotesPending} />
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
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.candleRadarEmpty}</p>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-auto">
          <table data-candle-table className="w-full min-w-[44rem] table-fixed border-collapse text-center">
            <thead>
              <tr>
                {COLUMNS.map((column) => (
                  <th key={column.id} className="border border-zinc-600 px-1 py-1 text-[10px] font-bold text-zinc-300 sm:text-xs">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <CandleRadarRowView key={row.symbol} row={row} onOpen={onOpenSymbol} onOpenPattern={setOpenStatus} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <CandlePatternModal status={openStatus} onClose={() => setOpenStatus(null)} />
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
  onOpenPattern: (status: CandleStatus) => void;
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
      className="bg-zinc-950/40"
    >
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full min-w-0 whitespace-normal break-words text-[10px] font-bold leading-tight text-zinc-50 sm:text-xs"
        >
          {name}
          <LossFlag symbol={row.symbol} />
        </button>
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td className={NUM} dir="ltr">
        {row.closePrice == null ? "—" : formatPrice(row.closePrice)}
      </td>
      <td className={CELL}>
        <button
          type="button"
          data-candle-status={row.status}
          onClick={() => onOpenPattern(row.status)}
          className="rounded-full border border-violet-400/40 bg-violet-500/10 px-2 py-0.5 text-[10px] font-bold text-violet-100 hover:border-violet-200 sm:text-xs"
        >
          {row.status}
        </button>
      </td>
      <td className={CELL}>
        <div className="flex flex-col items-center gap-1">
          <span className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold sm:text-xs ${GUIDANCE_TONE[row.guidance]}`}>
            {row.guidance}
          </span>
          {row.gate ? <span className="text-[9px] font-bold text-amber-200">{row.gate}</span> : null}
          <span className="font-mono text-[9px] tabular-nums text-sky-100">{formatRewardRisk(row.rr)}</span>
          <span className="text-[9px] text-zinc-400">{row.volumeTag}</span>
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
