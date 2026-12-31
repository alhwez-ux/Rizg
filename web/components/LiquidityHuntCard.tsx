"use client";

import { useMemo, useRef, useState } from "react";

import { DataSkeleton } from "@/components/DataSkeleton";
import { entryPriceClass } from "@/components/EntryPriceMark";
import { priceToneClass } from "@/components/priceToneClass";
import { useLiquidityHunt } from "@/hooks/useLiquidityHunt";
import { useCanonicalQuote, useQuoteSession } from "@/hooks/useQuoteSession";
import { useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { canonicalCloseFields, entryCloseConflict } from "@/lib/quoteSession";
import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { storeHuntEntryBuy } from "@/lib/liquidityHuntBuy";
import { huntPriceTone, huntTargetNotice, type HuntRow } from "@/lib/liquidityHunt";
import { nextHuntSort, orderHuntRows, type HuntSort, type HuntSortColumn } from "@/lib/liquidityHuntTableSort";
import { formatCompact, formatPrice } from "@/lib/liquidity";
import { useConfirmedReading } from "@/lib/readingHold";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { shortCompanyName } from "@/lib/shortCompanyName";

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
  buy: "شراء",
  bought: "أُضيف إلى محفظة رزق",
  cash: "النقد غير كافٍ",
  failed: "تعذر الشراء",
  atEntry: "عند الدخول",
  tight: "المسافة إلى الهدف ضيقة جداً",
  unsynced: "غير متزامن",
  outOfBand: "خارج نطاق ±10%",
  basisReview: "خارج نطاق الأساس / يحتاج مراجعة",
  staleBasis: "تحذير: محاذاة السجل أو اللقطة غير مكتملة — الصفوف غير المنطبقة خارج نطاق الأساس وتحتاج مراجعة.",
};

const ALIGN_RATIO = 1.15;
const SETUP_SLACK = 0.15;

function huntRatioAligned(left: number, right: number, limit = ALIGN_RATIO): boolean {
  if (!(left > 0) || !(right > 0)) return false;
  const ratio = left / right;
  return ratio >= 1 / limit && ratio <= limit;
}

function huntSetupAligned(price: number, row: HuntRow): boolean {
  if (!(price > 0) || !(row.lastPrice > 0) || !huntRatioAligned(price, row.lastPrice)) return false;
  const anchors = [row.support, row.sweep, row.structure, row.entry, row.stop, row.target, row.trigger].filter(
    (value): value is number => value != null && Number.isFinite(value) && value > 0,
  );
  if (anchors.length === 0) return false;
  const floor = Math.min(...anchors) * (1 - SETUP_SLACK);
  const ceiling = Math.max(...anchors) * (1 + SETUP_SLACK);
  return price >= floor && price <= ceiling;
}

function huntRowBlocked(
  row: HuntRow,
  fields: ReturnType<typeof canonicalCloseFields>,
): "unsynced" | "outOfBand" | "basis" | null {
  if (fields.unsynced || fields.price == null) return "unsynced";
  if (fields.outOfBand) return "outOfBand";
  if (!huntSetupAligned(fields.price, row)) return "basis";
  return null;
}

const COLUMNS: { id: HuntSortColumn | "buy"; label: string; width: string; sort: boolean }[] = [
  { id: "name", label: "الشركة", width: "13%", sort: true },
  { id: "symbol", label: "الرمز", width: "8%", sort: true },
  { id: "price", label: "السعر", width: "10%", sort: true },
  { id: "entry", label: "الدخول المؤكد", width: "12%", sort: true },
  { id: "zone", label: "منطقة الدعم / السحب", width: "16%", sort: true },
  { id: "target", label: "الهدف القادم", width: "11%", sort: true },
  { id: "stop", label: "وقف الخسارة", width: "11%", sort: true },
  { id: "status", label: "الحالة", width: "11%", sort: true },
  { id: "buy", label: "شراء", width: "8%", sort: false },
];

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
  const quoteSession = useQuoteSession();
  const [sort, setSort] = useState<HuntSort | null>(null);
  const [note, setNote] = useState("");
  const visible = useMemo(() => {
    const next = rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter));
    return orderHuntRows(next, sort);
  }, [rows, shariahFilter, sort]);
  useTapeLastPrices(useMemo(() => visible.map((row) => row.symbol), [visible]));
  const snapshotMissing = Boolean(payload) && !String(payload?.scannedAt ?? "").trim();
  const alignmentWarning =
    snapshotMissing ||
    visible.some((row) => huntRowBlocked(row, canonicalCloseFields(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase()))) != null);
  const buy = (row: HuntRow) => {
    const blocked = huntRowBlocked(row, canonicalCloseFields(quoteSession.quoteMap.get(row.symbol.trim().toUpperCase())));
    if (blocked || row.entry == null || !(row.entry > 0)) return;
    const status = storeHuntEntryBuy({
      symbol: row.symbol,
      name: shortCompanyName(row.name) || row.name,
      entry: row.entry,
      stop: row.stop,
      target: row.target,
    });
    setNote(status === "ok" ? `${HUNT.bought} · ${shortCompanyName(row.name) || row.name}` : status === "cash" ? HUNT.cash : HUNT.failed);
  };

  return (
    <div data-liquidity-hunt className="mt-6 min-w-0 max-w-full border-t border-zinc-800 pt-5 text-center">
      <h3 className="text-lg font-bold text-zinc-50">{HUNT.title}</h3>
      <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{payload?.hint || HUNT.hint}</p>
      {alignmentWarning ? (
        <p data-hunt-basis-warning className="mx-auto mt-2 max-w-3xl rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
          {HUNT.staleBasis}
        </p>
      ) : null}
      {error && visible.length === 0 ? (
        <p className="mt-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <div className="mt-3">
          <DataSkeleton kind="table" rows={2} />
        </div>
      ) : visible.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-zinc-800 px-4 py-6 text-sm text-zinc-500">{HUNT.empty}</p>
      ) : (
        <div className="mt-3 w-full min-w-0 max-w-full overflow-x-hidden">
          <style>{`
            [data-hunt-table] { width: 100%; max-width: 100%; table-layout: fixed; }
            [data-hunt-table] th, [data-hunt-table] td { max-width: 0; overflow: hidden; text-align: center; vertical-align: middle; }
            [data-hunt-table] th button { white-space: normal; }
          `}</style>
          <table data-hunt-table className="w-full max-w-full table-fixed border-collapse text-center">
            <colgroup>
              {COLUMNS.map((column) => (
                <col key={column.id} style={{ width: column.width }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {COLUMNS.map((column) => {
                  const active = column.sort && sort?.column === column.id ? sort.dir : null;
                  return (
                    <th key={column.id} aria-sort={active === "asc" ? "ascending" : active === "desc" ? "descending" : "none"} className="border border-zinc-600 px-0 py-1 align-middle">
                      {column.sort ? (
                        <button
                          type="button"
                          onClick={() => setSort((current) => nextHuntSort(current, column.id as HuntSortColumn))}
                          className={`mx-auto flex w-full min-w-0 max-w-full flex-col items-center justify-center whitespace-normal break-words text-[8px] font-bold leading-tight sm:text-[10px] ${
                            active ? "text-sky-200" : "text-zinc-300"
                          }`}
                        >
                          <span aria-hidden className="h-2 text-[8px] leading-none text-sky-300">
                            {active === "asc" ? "▲" : active === "desc" ? "▼" : ""}
                          </span>
                          <span>{column.label}</span>
                        </button>
                      ) : (
                        <span className="block whitespace-normal break-words px-0.5 text-[8px] font-bold leading-tight text-zinc-300 sm:text-[10px]">{column.label}</span>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <HuntRowView key={row.symbol} row={row} onOpen={onOpenSymbol} onBuy={() => buy(row)} />
              ))}
            </tbody>
          </table>
          {note ? <p className="mt-2 break-words text-xs text-zinc-200">{note}</p> : null}
        </div>
      )}
    </div>
  );
}

const CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[8px] leading-tight sm:text-[11px]";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

function HuntRowView({
  row,
  onOpen,
  onBuy,
}: {
  row: HuntRow;
  onOpen?: (company: { symbol: string; name: string }) => void;
  onBuy: () => void;
}) {
  const fields = canonicalCloseFields(useCanonicalQuote(row.symbol));
  const blocked = huntRowBlocked(row, fields);
  const shownPrice = blocked ? null : fields.price;
  const shown =
    shownPrice == null
      ? { ...row, lastPrice: Number.NaN, scanPrice: row.lastPrice }
      : { ...row, lastPrice: shownPrice, scanPrice: row.lastPrice };
  const ready =
    blocked == null &&
    shown.status === "entry" &&
    shown.entry != null &&
    !shown.targetHit &&
    !shown.stopHit &&
    !(shown.stop != null && shown.lastPrice <= shown.stop) &&
    !(shown.target != null && shown.lastPrice >= shown.target);
  const support = useConfirmedReading(`hunt-safe:${row.symbol}`, blocked == null && row.safeEntry ? "on" : "off");
  const notice = blocked == null ? huntTargetNotice(shown) : null;
  const priceTone = blocked == null ? huntPriceTone(shown) : null;
  const conflict = blocked == null && entryCloseConflict(shown.entry, shown.lastPrice, null);
  const name = shortCompanyName(row.name) || row.name;
  const lastBuy = useRef(0);
  const blockedLabel = blocked === "unsynced" ? HUNT.unsynced : blocked === "outOfBand" ? HUNT.outOfBand : blocked === "basis" ? HUNT.basisReview : null;
  const levelsMasked = blocked != null;
  const buyLocked = levelsMasked || row.status !== "entry" || !ready;
  const buyTitle = blockedLabel ?? (buyLocked ? HUNT.watch : HUNT.buy);
  const detail = blockedLabel
    ? blockedLabel
    : notice
      ? [
          notice.achieved ? HUNT.hit : HUNT.pending,
          notice.atEntry ? HUNT.atEntry : "",
          notice.tight ? HUNT.tight : "",
          notice.achieved ? "" : `${HUNT.left} ${formatCompact(notice.remaining)} (${formatCompact(notice.remainingPct)}%)`,
          notice.stopHit ? HUNT.stopHit : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : HUNT.watch;
  return (
    <tr data-hunt-row={row.symbol} className="bg-zinc-950/40">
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
      <td className={CELL}>
        <span
          data-price-tone={priceTone ?? "none"}
          dir="ltr"
          className={`inline-block max-w-full rounded px-0.5 font-mono font-bold tabular-nums ${priceTone ? priceToneClass[priceTone] : "text-zinc-100"}`}
        >
          {blocked ? "—" : formatPrice(shown.lastPrice)}
        </span>
      </td>
      <td className={CELL}>
        <span
          data-entry-price={levelsMasked || row.entry == null ? undefined : ""}
          data-entry-conflict={conflict ? "1" : undefined}
          data-hunt-level={levelsMasked ? "masked" : undefined}
          title={conflict ? "تعارض سعر الدخول مع الإغلاق النهائي" : undefined}
          dir="ltr"
          className={
            levelsMasked || row.entry == null
              ? "font-mono text-zinc-500"
              : `inline-block max-w-full rounded border px-0.5 font-mono font-black tabular-nums ${conflict ? "border-amber-400/70 bg-amber-500/20 text-amber-100" : entryPriceClass}`
          }
        >
          {levelsMasked ? (
            "—"
          ) : row.entry != null ? (
            formatPrice(row.entry)
          ) : row.trigger != null ? (
            <span data-hunt-trigger title="إغلاق فوق هذا السعر يؤكد كسر الهيكل" className="text-amber-200/80">
              ≥ {formatPrice(row.trigger)}
            </span>
          ) : (
            "—"
          )}
        </span>
      </td>
      <td className={`${NUM} ${levelsMasked ? "text-zinc-500" : "text-sky-100"}`} dir="ltr" data-hunt-level={levelsMasked ? "masked" : undefined}>
        {levelsMasked ? "—" : `${formatPrice(row.sweep)}–${formatPrice(row.support)}`}
      </td>
      <td className={`${NUM} ${levelsMasked ? "text-zinc-500" : "text-emerald-200"}`} dir="ltr" data-hunt-level={levelsMasked ? "masked" : undefined}>
        {levelsMasked || row.target == null ? "—" : formatPrice(row.target)}
      </td>
      <td className={`${NUM} ${levelsMasked ? "text-zinc-500" : "text-rose-200"}`} dir="ltr" data-hunt-level={levelsMasked ? "masked" : undefined}>
        {levelsMasked || row.stop == null ? "—" : formatPrice(row.stop)}
      </td>
      <td
        data-hunt-status={blocked ? "blocked" : row.status}
        data-hunt-target={blocked ? undefined : notice ? (notice.achieved ? "hit" : "pending") : undefined}
        data-hunt-basis={blocked ?? undefined}
        title={detail}
        className={CELL}
      >
        <p className={`whitespace-normal break-words font-bold ${blocked ? "text-amber-100" : notice?.achieved ? "followed-up" : notice?.stopHit ? "followed-down" : ready ? "text-emerald-100" : "text-amber-100"}`}>
          {blockedLabel ?? (notice?.stopHit ? HUNT.stopHit : notice?.achieved ? HUNT.hit : ready ? HUNT.pending : HUNT.watch)}
        </p>
        {blocked == null && notice?.atEntry ? (
          <p data-hunt-at-entry className="whitespace-normal break-words text-zinc-200">
            {HUNT.atEntry}
          </p>
        ) : null}
        {support === "on" ? (
          <p data-hunt-safe className="whitespace-normal break-words text-emerald-100">
            {HUNT.safe}
          </p>
        ) : null}
      </td>
      <td className={CELL}>
        <button
          type="button"
          data-hunt-buy={row.symbol}
          data-hunt-buy-locked={buyLocked ? "1" : undefined}
          disabled={buyLocked}
          aria-disabled={buyLocked}
          title={buyTitle}
          onClick={() => {
            if (buyLocked) return;
            const now = Date.now();
            if (now - lastBuy.current < 700) return;
            lastBuy.current = now;
            onBuy();
          }}
          className={`w-full min-w-0 rounded-lg px-0.5 py-1 text-[8px] font-bold leading-tight sm:text-[11px] ${
            buyLocked ? "pointer-events-none cursor-not-allowed bg-zinc-800 text-zinc-500" : "bg-emerald-600 text-white"
          }`}
        >
          {HUNT.buy}
        </button>
      </td>
    </tr>
  );
}
