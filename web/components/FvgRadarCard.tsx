"use client";

import { useMemo, useState } from "react";

import { entryPriceClass } from "@/components/EntryPriceMark";
import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { useBosQuality } from "@/hooks/useBosQuality";
import { useFvgRadar } from "@/hooks/useFvgRadar";
import { ar } from "@/lib/ar";
import { fvgTargetNotice, type FvgRow, type FvgTargetKind } from "@/lib/fvgRadar";
import { nextFvgSort, orderFvgRows, type FvgSort, type FvgSortColumn } from "@/lib/fvgTableSort";
import { formatCompact, formatPrice } from "@/lib/liquidity";
import { priceToneClass } from "@/components/priceToneClass";
import { fvgPriceTone } from "@/lib/priceTone";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

const PENDING_ENTRY = "بانتظار الابتلاع";
const PENDING_STOP = "تحت ذيل الابتلاع";
const BOS_LABEL = "BOS (كسر هيكل)";
const PENDING_ENTRY_TITLE = "بانتظار شمعة ابتلاع صاعدة داخل منطقة FVG";
const PENDING_STOP_TITLE = "يظهر وقف الخسارة تحت ذيل شمعة الابتلاع بعد تأكيدها";

const CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[10px] leading-tight sm:px-1 sm:text-xs";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

const COLUMNS: { id: FvgSortColumn; label: string }[] = [
  { id: "name", label: ar.followedColCompany },
  { id: "symbol", label: ar.followedColSymbol },
  { id: "price", label: ar.fvgLast },
  { id: "entry", label: ar.bosEntry },
  { id: "zone", label: ar.fvgZone },
  { id: "stop", label: ar.fvgStop },
  { id: "target", label: "الهدف" },
  { id: "status", label: "حالة الهدف" },
];

export function FvgRadarCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = useFvgRadar(enabled);
  const { rows: bosRows } = useBosQuality(enabled);
  const bosSymbols = useMemo(() => new Set(bosRows.map((row) => row.symbol)), [bosRows]);
  const [sort, setSort] = useState<FvgSort | null>(null);
  const filtered = useMemo(
    () => rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [rows, shariahFilter],
  );
  const cards = useMemo(() => orderFvgRows(filtered, null), [filtered]);
  const tableRows = useMemo(() => orderFvgRows(filtered, sort), [filtered, sort]);

  return (
    <section
      data-fvg-radar
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.fvgTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.fvgHint}</p>
      </div>
      <style>{`
        [data-fvg-table] { width: 100%; max-width: 100%; table-layout: fixed; }
        [data-fvg-table] th, [data-fvg-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
        [data-fvg-table] th button, [data-fvg-table] [data-fvg-target] { white-space: normal; }
      `}</style>
      {error && filtered.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && filtered.length === 0 ? (
        <DataSkeleton kind="table" rows={3} />
      ) : filtered.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-sm text-zinc-500">{ar.fvgEmpty}</p>
      ) : (
        <>
          <div className="grid min-w-0 grid-cols-1 gap-3 min-[720px]:hidden">
            {cards.map((row) => (
              <FvgCard key={row.symbol} row={row} bos={bosSymbols.has(row.symbol)} onOpen={onOpenSymbol} />
            ))}
          </div>
          <div className="hidden w-full min-w-0 max-w-full overflow-x-hidden min-[720px]:block">
            <table data-fvg-table className="w-full max-w-full table-fixed border-collapse text-center">
              <colgroup>
                <col className="w-[14%]" />
                <col className="w-[9%]" />
                <col className="w-[10%]" />
                <col className="w-[12%]" />
                <col className="w-[14%]" />
                <col className="w-[12%]" />
                <col className="w-[11%]" />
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
                          onClick={() => setSort((current) => nextFvgSort(current, column.id))}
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
                  <FvgRowView key={row.symbol} row={row} bos={bosSymbols.has(row.symbol)} onOpen={onOpenSymbol} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function FvgRowView({
  row,
  bos,
  onOpen,
}: {
  row: FvgRow;
  bos?: boolean;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const notice = fvgTargetNotice(row);
  const achieved = notice?.achieved === true;
  const name = shortCompanyName(row.name) || row.name;
  const tone = fvgPriceTone(row);
  return (
    <tr data-fvg-row={row.symbol} className="bg-zinc-950/40">
      <td className={CELL}>
        <button
          type="button"
          title={row.name}
          onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })}
          className="w-full min-w-0 whitespace-normal break-words text-[10px] font-bold leading-tight text-zinc-50 sm:text-xs"
        >
          {name}
        </button>
        {bos ? <FvgBosMark compact /> : null}
      </td>
      <td className={NUM} dir="ltr">
        {row.symbol}
      </td>
      <td data-price-tone={tone ?? "none"} className={`${NUM} ${tone ? priceToneClass[tone] : ""}`} dir="ltr">
        {formatPrice(row.lastPrice)}
      </td>
      <td className={CELL}>
        {row.entry == null ? (
          <PendingNote kind="entry" />
        ) : (
          <span
            data-entry-price
            dir="ltr"
            className={`inline-block max-w-full rounded border px-0.5 font-mono text-[9px] font-black tabular-nums leading-tight sm:text-xs ${entryPriceClass}`}
          >
            {formatPrice(row.entry)}
          </span>
        )}
      </td>
      <td className={`${CELL} whitespace-normal text-sky-100`} dir="ltr">
        <span className="font-mono tabular-nums">{formatPrice(row.fvgLow)}</span>
        <span className="px-0.5">–</span>
        <span className="font-mono tabular-nums">{formatPrice(row.fvgHigh)}</span>
      </td>
      <td className={row.stop == null ? CELL : `${NUM} followed-down`} dir={row.stop == null ? undefined : "ltr"}>
        {row.stop == null ? <PendingNote kind="stop" /> : formatPrice(row.stop)}
      </td>
      <td className={`${NUM} followed-up`} dir="ltr">
        {row.target == null ? "—" : formatPrice(row.target)}
      </td>
      <td className={CELL}>
        <p
          data-fvg-target={notice == null ? "none" : achieved ? "hit" : "pending"}
          data-fvg-stop={notice?.stopHit ? "breached" : "clear"}
          className={`whitespace-normal break-words text-[10px] font-bold leading-tight sm:text-xs ${
            achieved ? "followed-up" : notice?.stopHit ? "followed-down" : "text-amber-100"
          }`}
        >
          {notice == null ? "—" : achieved ? ar.fvgTargetHit : ar.fvgTargetPending}
        </p>
        {notice?.stopHit ? <p className="mt-0.5 whitespace-normal break-words text-[9px] font-bold followed-down">{ar.fvgStopBreached}</p> : null}
      </td>
    </tr>
  );
}

function FvgCard({
  row,
  bos,
  onOpen,
}: {
  row: FvgRow;
  bos?: boolean;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const ready = row.status === "entry";
  return (
    <article className="flex min-w-0 flex-col gap-3 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 text-center">
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0 max-w-full">
          <CompanyName symbol={row.symbol} name={row.name} />
        </button>
        <span
          data-fvg-status={row.status}
          className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold ${
            ready
              ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-100"
              : "border-amber-400/50 bg-amber-500/15 text-amber-100"
          }`}
        >
          {ready ? ar.fvgEntryReady : ar.fvgWatch}
        </span>
        {bos ? <FvgBosMark /> : null}
      </div>
      <p className="text-xs text-zinc-400">
        {ar.fvgLast}{" "}
        <span dir="ltr" className="font-mono font-bold text-zinc-100">
          {formatPrice(row.lastPrice)}
        </span>
      </p>
      <TargetNotice row={row} />
      <dl className="grid min-w-0 grid-cols-2 gap-2">
        <Level label={ar.fvgZone} value={`${formatPrice(row.fvgLow)} – ${formatPrice(row.fvgHigh)}`} tone="text-sky-100" />
        <Level
          label={ar.bosEntry}
          value={row.entry == null ? PENDING_ENTRY : formatPrice(row.entry)}
          accent={row.entry != null}
          literal={row.entry == null}
          title={row.entry == null ? PENDING_ENTRY_TITLE : undefined}
        />
        <Level
          label={ar.fvgStop}
          value={row.stop == null ? PENDING_STOP : formatPrice(row.stop)}
          tone="text-rose-200"
          literal={row.stop == null}
          title={row.stop == null ? PENDING_STOP_TITLE : undefined}
        />
        <Level
          label={ar.fvgTarget}
          value={row.target == null ? "—" : formatPrice(row.target)}
          hint={targetLabel(row.targetKind)}
          tone="text-emerald-200"
        />
      </dl>
    </article>
  );
}

function FvgBosMark({ compact = false }: { compact?: boolean }) {
  return (
    <span
      data-bos-badge
      title={BOS_LABEL}
      className={`inline-flex max-w-full whitespace-normal rounded-full border border-sky-400/50 bg-sky-500/15 font-bold leading-tight text-sky-100 ${
        compact ? "mt-0.5 px-1 text-[8px]" : "px-2 py-1 text-[11px]"
      }`}
    >
      {BOS_LABEL}
    </span>
  );
}

function PendingNote({ kind }: { kind: "entry" | "stop" }) {
  const entry = kind === "entry";
  return (
    <span
      data-fvg-pending={kind}
      title={entry ? PENDING_ENTRY_TITLE : PENDING_STOP_TITLE}
      className="inline-block max-w-full whitespace-normal break-words text-[9px] font-bold leading-tight text-amber-100 sm:text-[10px]"
    >
      {entry ? PENDING_ENTRY : PENDING_STOP}
    </span>
  );
}

function Level({
  label,
  value,
  hint,
  title,
  tone = "text-zinc-50",
  accent = false,
  literal = false,
}: {
  label: string;
  value: string;
  hint?: string;
  title?: string;
  tone?: string;
  accent?: boolean;
  literal?: boolean;
}) {
  return (
    <div
      data-entry-price={accent ? "" : undefined}
      data-fvg-pending={literal ? label : undefined}
      title={title}
      className={
        accent
          ? `min-w-0 overflow-hidden rounded-xl border px-2 py-2 ${entryPriceClass}`
          : "min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/80 px-2 py-2"
      }
    >
      <dt className={`text-[11px] leading-snug ${accent ? "font-bold" : "text-zinc-500"}`}>{label}</dt>
      <dd
        className={`mt-1 break-words text-sm font-bold ${literal ? "text-[12px] leading-snug text-amber-100" : `font-mono tabular-nums ${accent ? "font-black" : tone}`}`}
        dir={literal ? undefined : "ltr"}
      >
        {value}
      </dd>
      {hint ? <p className="mt-0.5 text-[10px] font-bold text-zinc-400">{hint}</p> : null}
    </div>
  );
}

function TargetNotice({ row }: { row: FvgRow }) {
  const notice = fvgTargetNotice(row);
  if (!notice || row.target == null) return null;
  const tone = notice.achieved
    ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-50"
    : notice.stopHit
      ? "border-rose-400/45 bg-rose-500/10 text-rose-50"
      : "border-amber-400/45 bg-amber-500/10 text-amber-50";
  return (
    <div
      data-fvg-target={notice.achieved ? "hit" : "pending"}
      data-fvg-stop={notice.stopHit ? "breached" : "clear"}
      className={`min-w-0 overflow-hidden rounded-xl border px-3 py-2 text-xs leading-5 ${tone}`}
    >
      <p className="font-bold">{notice.achieved ? ar.fvgTargetHit : ar.fvgTargetPending}</p>
      <p className="mt-0.5 break-words text-zinc-100">
        <span dir="ltr" className="font-mono font-bold tabular-nums">
          {formatPrice(row.lastPrice)}
        </span>
        {` ${ar.fvgTargetAgainst} `}
        <span dir="ltr" className="font-mono font-bold tabular-nums">
          {formatPrice(row.target)}
        </span>
      </p>
      {notice.achieved ? null : (
        <p className="break-words text-zinc-200">
          {ar.fvgTargetLeft}{" "}
          <span dir="ltr" className="font-mono font-bold tabular-nums">
            {formatCompact(notice.remaining)} ({formatCompact(notice.remainingPct)}%)
          </span>
        </p>
      )}
      {notice.stopHit ? <p className="font-bold text-rose-100">{ar.fvgStopBreached}</p> : null}
    </div>
  );
}

function targetLabel(kind: FvgTargetKind): string {
  if (kind === "pool") return ar.fvgPool;
  if (kind === "session") return ar.fvgSession;
  if (kind === "prior_high") return ar.fvgPriorHigh;
  return "";
}
