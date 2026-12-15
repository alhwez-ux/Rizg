"use client";

import { useMemo } from "react";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { entryPriceClass } from "@/components/EntryPriceMark";
import { priceToneClass } from "@/components/priceToneClass";
import { useLiquidityHunt } from "@/hooks/useLiquidityHunt";
import { huntPriceTone, huntTargetNotice, type HuntRow } from "@/lib/liquidityHunt";
import { formatCompact, formatPrice } from "@/lib/liquidity";
import { useConfirmedReading } from "@/lib/readingHold";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

const HUNT = {
  title: "صيد السيولة",
  hint: "سحب سيولة تحت الدعم ثم إغلاق يعود فوقه، وبعده إغلاق يكسر الهيكل صعوداً. الدخول المؤكد بعد الكسر، والوقف تحت ذيل السحب، والهدف أقرب مقاومة. دخول آمن هنا تأكيد داعم عندما يثبت السعر فوق المقاومة المكسورة وهو في طريقه إلى الهدف.",
  empty: "لا يوجد صيد سيولة مكتمل أو قريب الآن.",
  ready: "دخول مؤكد",
  watch: "ترقب",
  safe: "دخول آمن",
  safeHint: "تأكيد داعم",
  last: "السعر",
  zone: "منطقة الدعم / السحب",
  entry: "الدخول المؤكد",
  stop: "وقف الخسارة",
  target: "الهدف القادم",
  hit: "تحقق الهدف",
  pending: "لم يتحقق الهدف بعد",
  against: "مقابل",
  left: "المتبقي للهدف",
  stopHit: "كُسر وقف الخسارة قبل الهدف",
};

export function LiquidityHuntCard({
  shariahFilter = "all",
  enabled = true,
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = useLiquidityHunt(enabled);
  const visible = useMemo(() => {
    const next = rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter));
    next.sort((a, b) => {
      if (a.status !== b.status) return a.status === "entry" ? -1 : 1;
      return a.symbol.localeCompare(b.symbol, "en");
    });
    return next;
  }, [rows, shariahFilter]);

  return (
    <div data-liquidity-hunt className="mt-6 min-w-0 max-w-full border-t border-zinc-800 pt-5 text-center">
      <h3 className="text-lg font-bold text-zinc-50">{HUNT.title}</h3>
      <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || HUNT.hint}</p>
      {error && visible.length === 0 ? (
        <p className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <div className="mt-3">
          <DataSkeleton kind="table" rows={2} />
        </div>
      ) : visible.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-zinc-800 px-4 py-6 text-sm text-zinc-500">{HUNT.empty}</p>
      ) : (
        <div className="mt-3 grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-2">
          {visible.map((row) => (
            <HuntCard key={row.symbol} row={row} onOpen={onOpenSymbol} />
          ))}
        </div>
      )}
    </div>
  );
}

function HuntCard({
  row,
  onOpen,
}: {
  row: HuntRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const ready = row.status === "entry" && row.entry != null;
  const support = useConfirmedReading(`hunt-safe:${row.symbol}`, row.safeEntry ? "on" : "off");
  const notice = huntTargetNotice(row);
  const priceTone = huntPriceTone(row);
  return (
    <article className="flex min-w-0 flex-col gap-3 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 text-center">
      <div className="flex min-w-0 flex-wrap items-center justify-center gap-2">
        <button type="button" onClick={() => onOpen?.({ symbol: row.symbol, name: row.name })} className="min-w-0 max-w-full">
          <CompanyName symbol={row.symbol} name={row.name} />
        </button>
        <span
          data-hunt-status={row.status}
          className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-bold ${
            ready ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-100" : "border-amber-400/50 bg-amber-500/15 text-amber-100"
          }`}
        >
          {ready ? HUNT.ready : HUNT.watch}
        </span>
        {support === "on" ? (
          <span
            data-hunt-safe
            className="inline-flex max-w-full flex-col items-center rounded-full border border-emerald-300/70 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold leading-snug text-emerald-50"
          >
            <span>{HUNT.safe}</span>
            <span className="text-[10px] font-semibold text-emerald-100/80">{HUNT.safeHint}</span>
          </span>
        ) : null}
      </div>
      <p className="text-xs text-zinc-400">
        {HUNT.last}{" "}
        <span
          data-price-tone={priceTone ?? "none"}
          dir="ltr"
          className={`inline-block max-w-full rounded px-1 font-mono font-bold tabular-nums ${priceTone ? priceToneClass[priceTone] : "text-zinc-100"}`}
        >
          {formatPrice(row.lastPrice)}
        </span>
      </p>
      {notice && row.target != null ? (
        <TargetNotice
          row={row}
          achieved={notice.achieved}
          stopHit={notice.stopHit}
          remaining={notice.remaining}
          remainingPct={notice.remainingPct}
          atEntry={notice.atEntry}
          tight={notice.tight}
        />
      ) : null}
      <dl className="grid min-w-0 grid-cols-2 gap-2">
        <Level label={HUNT.zone} value={`${formatPrice(row.sweep)} – ${formatPrice(row.support)}`} tone="text-sky-100" />
        <Level label={HUNT.entry} value={row.entry == null ? "—" : formatPrice(row.entry)} accent={row.entry != null} />
        <Level label={HUNT.stop} value={row.stop == null ? "—" : formatPrice(row.stop)} tone="text-rose-200" />
        <Level label={HUNT.target} value={row.target == null ? "—" : formatPrice(row.target)} tone="text-emerald-200" />
      </dl>
    </article>
  );
}

function Level({
  label,
  value,
  tone = "text-zinc-50",
  accent = false,
}: {
  label: string;
  value: string;
  tone?: string;
  accent?: boolean;
}) {
  return (
    <div
      data-entry-price={accent ? "" : undefined}
      className={
        accent
          ? `min-w-0 overflow-hidden rounded-xl border px-2 py-2 ${entryPriceClass}`
          : "min-w-0 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/80 px-2 py-2"
      }
    >
      <dt className={`text-[11px] leading-snug ${accent ? "font-bold" : "text-zinc-500"}`}>{label}</dt>
      <dd className={`mt-1 break-words font-mono text-sm tabular-nums ${accent ? "font-black" : `font-bold ${tone}`}`} dir="ltr">
        {value}
      </dd>
    </div>
  );
}

function TargetNotice({
  row,
  achieved,
  stopHit,
  remaining,
  remainingPct,
  atEntry,
  tight,
}: {
  row: HuntRow;
  achieved: boolean;
  stopHit: boolean;
  remaining: number;
  remainingPct: number;
  atEntry: boolean;
  tight: boolean;
}) {
  const tone = achieved
    ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-50"
    : stopHit
      ? "border-rose-400/45 bg-rose-500/10 text-rose-50"
      : "border-amber-400/45 bg-amber-500/10 text-amber-50";
  return (
    <div data-hunt-target={achieved ? "hit" : "pending"} className={`min-w-0 overflow-hidden rounded-xl border px-3 py-2 text-xs leading-5 ${tone}`}>
      <p className="font-bold">{achieved ? HUNT.hit : HUNT.pending}</p>
      {atEntry ? <p data-hunt-at-entry className="font-bold">السعر عند الدخول المؤكد</p> : null}
      {tight ? <p data-hunt-tight className="break-words font-bold">المسافة إلى الهدف ضيقة جداً</p> : null}
      <p className="mt-0.5 break-words text-zinc-100">
        <span dir="ltr" className="font-mono font-bold tabular-nums">
          {formatPrice(row.lastPrice)}
        </span>
        {` ${HUNT.against} `}
        <span dir="ltr" className="font-mono font-bold tabular-nums">
          {formatPrice(row.target)}
        </span>
      </p>
      {achieved ? null : (
        <p className="break-words text-zinc-200">
          {HUNT.left}{" "}
          <span dir="ltr" className="font-mono font-bold tabular-nums">
            {formatCompact(remaining)} ({formatCompact(remainingPct)}%)
          </span>
        </p>
      )}
      {stopHit ? <p className="font-bold text-rose-100">{HUNT.stopHit}</p> : null}
    </div>
  );
}
