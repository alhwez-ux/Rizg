"use client";

import { useMemo, useState } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { usePreSpikeRadar } from "@/hooks/usePreSpikeRadar";
import { formatPrice } from "@/lib/liquidity";
import {
  computeMaskedRiskPct,
  formatRiskPct,
  preSpikeActionEnabled,
  preSpikeLevelsMasked,
  riskPctTone,
  type PreSpikeRow,
  type PreSpikeStatus,
} from "@/lib/preSpikeRadar";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const COPY = {
  title: "رادار التجميع الاستباقي وحارس المصيدة",
  hint: "تجميع هادئ بمدى ضيق وحجم معتدل قبل قفزة سعرية. تحذير المصيدة عند ارتفاع قريب من الحد ثم إغلاق متراجع. تُحجب المستويات عند اختلاف أساس السعر.",
  empty: "لا يوجد تجميع استباقي أو تحذير مصيدة الآن.",
  pending: "بانتظار مسح مكتمل لرادار التجميع الاستباقي.",
  hideGuarded: "إخفاء المحظور والمصائد",
  showGuarded: "إظهار المحظور والمصائد",
  score: "النتيجة",
  last: "السعر",
  entry: "منطقة الدخول",
  stop: "وقف الخسارة",
  risk: "المخاطرة %",
  invalidation: "الإبطال",
  reason: "السبب",
  action: "متابعة",
  refresh: "تحديث",
};

const STATUS_LABEL: Record<PreSpikeStatus, string> = {
  PRE_SPIKE_READY: "تجميع استباقي",
  WATCH: "ترقب",
  TRAP_WARNING: "تحذير فخ سيولة",
  BLOCKED_BASIS: "خارج نطاق الأساس",
};

const STATUS_TONE: Record<PreSpikeStatus, string> = {
  PRE_SPIKE_READY: "border-emerald-400/50 bg-emerald-500/15 text-emerald-100",
  WATCH: "border-amber-400/50 bg-amber-500/15 text-amber-100",
  TRAP_WARNING: "border-rose-400/50 bg-rose-500/15 text-rose-100",
  BLOCKED_BASIS: "border-zinc-500/50 bg-zinc-700/40 text-zinc-200",
};

const STATUSES: PreSpikeStatus[] = ["PRE_SPIKE_READY", "WATCH", "TRAP_WARNING", "BLOCKED_BASIS"];

const COLUMNS = [
  { id: "name", label: "الشركة", width: "14%" },
  { id: "symbol", label: "الرمز", width: "8%" },
  { id: "price", label: COPY.last, width: "8%" },
  { id: "score", label: COPY.score, width: "7%" },
  { id: "entry", label: COPY.entry, width: "12%" },
  { id: "stop", label: COPY.stop, width: "10%" },
  { id: "risk", label: COPY.risk, width: "9%" },
  { id: "status", label: "الحالة", width: "13%" },
  { id: "reason", label: COPY.reason, width: "11%" },
  { id: "action", label: COPY.action, width: "8%" },
] as const;

const RISK_TONE: Record<"tight" | "moderate" | "wide", string> = {
  tight: "text-emerald-200",
  moderate: "text-amber-200",
  wide: "text-rose-200",
};

export function PreSpikeRadarCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { data, loading, error, refresh } = usePreSpikeRadar(enabled);
  const [hideGuarded, setHideGuarded] = useState(false);
  const [active, setActive] = useState<Record<PreSpikeStatus, boolean>>({
    PRE_SPIKE_READY: true,
    WATCH: true,
    TRAP_WARNING: true,
    BLOCKED_BASIS: true,
  });
  const rows = data?.data ?? [];
  const allowed = useMemo(
    () => rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [rows, shariahFilter],
  );
  const counts = useMemo(() => {
    if (shariahFilter === "all" && data?.statusCounts) return data.statusCounts;
    const next: Record<PreSpikeStatus, number> = {
      PRE_SPIKE_READY: 0,
      WATCH: 0,
      TRAP_WARNING: 0,
      BLOCKED_BASIS: 0,
    };
    for (const row of allowed) next[row.status] += 1;
    return next;
  }, [allowed, data?.statusCounts, shariahFilter]);
  const visible = useMemo(
    () =>
      allowed.filter((row) => {
        if (!active[row.status]) return false;
        if (hideGuarded && preSpikeLevelsMasked(row.status)) return false;
        return true;
      }),
    [allowed, active, hideGuarded],
  );

  return (
    <section
      data-pre-spike-radar
      dir="rtl"
      className="mt-6 min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-emerald-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{COPY.title}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">
          {data?.success && data.scannedAt ? data.hint || COPY.hint : COPY.pending}
        </p>
        <button
          type="button"
          onClick={() => refresh()}
          className="mt-3 rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1 text-[12px] font-bold text-zinc-200"
        >
          {COPY.refresh}
        </button>
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-center gap-1.5" role="group" aria-label={COPY.title}>
        {STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            data-pre-spike-filter={status}
            aria-pressed={active[status]}
            onClick={() => setActive((current) => ({ ...current, [status]: !current[status] }))}
            className={`rounded-full border px-3 py-1 text-[12px] font-bold ${
              active[status] ? STATUS_TONE[status] : "border-zinc-700 bg-zinc-900 text-zinc-400"
            }`}
          >
            {STATUS_LABEL[status]}{" "}
            <span dir="ltr" className="font-mono tabular-nums">
              {counts[status]}
            </span>
          </button>
        ))}
        <button
          type="button"
          data-pre-spike-hide-guarded
          aria-pressed={hideGuarded}
          onClick={() => setHideGuarded((value) => !value)}
          className={`rounded-full border px-3 py-1 text-[12px] font-bold ${
            hideGuarded ? "border-sky-300 bg-sky-600 text-white" : "border-zinc-700 bg-zinc-900 text-zinc-200"
          }`}
        >
          {hideGuarded ? COPY.showGuarded : COPY.hideGuarded}
        </button>
      </div>
      {error && visible.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : visible.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-sm text-zinc-500">
          {data?.success && data.scannedAt ? COPY.empty : COPY.pending}
        </p>
      ) : (
        <div className="w-full min-w-0 max-w-full overflow-x-hidden">
          <style>{`
            [data-pre-spike-table] { width: 100%; max-width: 100%; table-layout: fixed; }
            [data-pre-spike-table] th, [data-pre-spike-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
          `}</style>
          <table data-pre-spike-table className="w-full max-w-full table-fixed border-collapse text-center">
            <colgroup>
              {COLUMNS.map((column) => (
                <col key={column.id} style={{ width: column.width }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((column) => (
                  <th key={column.id} className="border border-zinc-600 px-0.5 py-1 text-[8px] font-bold leading-tight text-zinc-300 sm:text-[10px]">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <PreSpikeRowView key={row.symbol} row={row} onOpen={onOpenSymbol} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[8px] leading-tight sm:text-[11px]";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

function PreSpikeRowView({
  row,
  onOpen,
}: {
  row: PreSpikeRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const masked = preSpikeLevelsMasked(row.status);
  const actionOn = preSpikeActionEnabled(row);
  const name = shortCompanyName(row.name) || row.name;
  const entryText = masked || row.entryZone == null ? "—" : `${formatPrice(row.entryZone.from)}–${formatPrice(row.entryZone.to)}`;
  const stopText = masked || row.stopLoss == null ? "—" : formatPrice(row.stopLoss);
  const riskPct = masked ? null : computeMaskedRiskPct(row);
  const riskText = formatRiskPct(riskPct);
  const riskTone = riskPctTone(riskPct);
  return (
    <tr data-pre-spike-row={row.symbol} data-pre-spike-status={row.status} className="bg-zinc-950/40">
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full min-w-0 whitespace-normal break-words text-[8px] font-bold leading-tight text-zinc-50 sm:text-[11px]"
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
        {row.lastPrice == null ? "—" : formatPrice(row.lastPrice)}
      </td>
      <td className={NUM} dir="ltr">
        {row.score}/5
      </td>
      <td className={`${NUM} ${masked ? "text-zinc-500" : "text-sky-100"}`} dir="ltr" data-pre-spike-level={masked ? "masked" : undefined}>
        {entryText}
      </td>
      <td className={`${NUM} ${masked ? "text-zinc-500" : "text-rose-200"}`} dir="ltr" data-pre-spike-level={masked ? "masked" : undefined}>
        {stopText}
      </td>
      <td
        className={`${NUM} ${riskPct == null ? "text-zinc-500" : RISK_TONE[riskTone ?? "moderate"]}`}
        dir="ltr"
        data-pre-spike-risk={riskPct == null ? "masked" : riskTone ?? undefined}
      >
        {riskText}
      </td>
      <td className={CELL}>
        <span className={`inline-flex max-w-full rounded-full border px-1.5 py-0.5 text-[8px] font-bold sm:text-[10px] ${STATUS_TONE[row.status]}`}>
          {STATUS_LABEL[row.status]}
        </span>
      </td>
      <td className={`${CELL} whitespace-normal break-words text-zinc-300`} title={row.reason}>
        {row.reason}
      </td>
      <td className={CELL}>
        <button
          type="button"
          data-pre-spike-action={row.symbol}
          disabled={!actionOn}
          aria-disabled={!actionOn}
          title={masked ? STATUS_LABEL[row.status] : COPY.action}
          onClick={() => {
            if (!actionOn) return;
            onOpen?.({ symbol: row.symbol, name: row.name });
          }}
          className={`w-full min-w-0 rounded-lg px-0.5 py-1 text-[8px] font-bold leading-tight sm:text-[11px] ${
            actionOn ? "bg-emerald-600 text-white" : "pointer-events-none cursor-not-allowed bg-zinc-800 text-zinc-500"
          }`}
        >
          {COPY.action}
        </button>
      </td>
    </tr>
  );
}
