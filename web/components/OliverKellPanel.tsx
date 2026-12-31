"use client";

import { useMemo, useState } from "react";

import { LossFlag } from "@/components/LossFlag";
import { PureCrescent } from "@/components/PureCrescent";
import { useOliverKell } from "@/hooks/useOliverKell";
import { formatPrice } from "@/lib/liquidity";
import {
  KELL_BASE,
  KELL_CLAMP_NOTE,
  KELL_CROSSBACK,
  KELL_EXTENDED,
  KELL_INSUFFICIENT,
  KELL_LABEL,
  KELL_RISK_HIGH,
  KELL_RISK_LOW,
  KELL_RR_INCOMPLETE,
  KELL_WEDGE,
  kellAlignmentLabel,
  kellBadges,
  kellRiskSize,
  kellTargets,
  kellTargetsTooltip,
  kellTooltip,
  matchesKellFilter,
  type KellFilter,
  type KellReading,
} from "@/lib/oliverKell";
import { companyIdentity } from "@/lib/listedCompanies";
import { activeSessionDate } from "@/lib/liquidityGuard";
import { shortCompanyName } from "@/lib/shortCompanyName";

const FILTERS: { id: KellFilter; label: string }[] = [
  { id: "all", label: "الكل" },
  { id: "aligned", label: "توافق EMA" },
  { id: "base", label: KELL_BASE },
  { id: "wedge", label: KELL_WEDGE },
  { id: "crossback", label: KELL_CROSSBACK },
  { id: "extended", label: KELL_EXTENDED },
];

const CELL = "overflow-hidden border border-zinc-600 px-0.5 py-1 align-middle text-[10px] leading-tight sm:px-1 sm:text-xs";
const NUM = `${CELL} whitespace-nowrap font-mono tabular-nums`;

export function OliverKellPanel({
  enabled,
  ready,
  symbols,
  onOpenSymbol,
}: {
  enabled: boolean;
  ready: boolean;
  symbols: Array<{ symbol: string; name: string }>;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const [filter, setFilter] = useState<KellFilter>("all");
  const [capital, setCapital] = useState("100000");
  const [riskPct, setRiskPct] = useState(KELL_RISK_LOW);
  const symbolsKey = useMemo(() => symbols.map((item) => item.symbol).join(","), [symbols]);
  const book = useOliverKell(symbolsKey, enabled);
  const capitalValue = Number(capital);
  const rows = useMemo(() => {
    const next = symbols
      .map((item) => ({ ...item, reading: book.readings.get(item.symbol) ?? null }))
      .filter((item) => item.reading && matchesKellFilter(item.reading, filter));
    next.sort((left, right) => rank(right.reading) - rank(left.reading) || left.symbol.localeCompare(right.symbol));
    return next;
  }, [book.readings, filter, symbols]);

  return (
    <div data-oliver-kell className="mt-4 min-w-0 max-w-full overflow-x-hidden border-t border-zinc-800 pt-4">
      <h3 className="text-base font-bold text-zinc-50">{KELL_LABEL}</h3>
      <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">
        وضع مستقل داخل استراتيجية رزق، منفصل عن المضاربة والزخم. يقرأ EMA(10) وEMA(20) من السلسلة اليومية المشتركة، ويعرض شارات الاختراق مع تأكيد الحجم وتحذير العودة وتحذير الامتداد.
      </p>
      <div className="mx-auto mt-3 flex max-w-full flex-wrap items-center justify-center gap-1.5">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            data-kell-filter={item.id}
            aria-pressed={filter === item.id}
            onClick={() => setFilter(item.id)}
            className={`max-w-full rounded-full border px-2.5 py-1 text-[11px] font-bold leading-none sm:text-xs ${
              filter === item.id ? "border-sky-300/60 bg-sky-400/20 text-sky-50" : "border-zinc-700 bg-zinc-950/40 text-zinc-300"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="mx-auto mt-3 flex max-w-xl flex-wrap items-end justify-center gap-2 text-[11px] text-zinc-400">
        <label>
          رأس المال
          <input
            dir="ltr"
            inputMode="decimal"
            value={capital}
            onChange={(event) => setCapital(event.target.value)}
            className="mt-1 block w-28 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-xs text-zinc-100"
          />
        </label>
        {[KELL_RISK_LOW, KELL_RISK_HIGH].map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={riskPct === item}
            onClick={() => setRiskPct(item)}
            className={`rounded-lg border px-2 py-1 font-semibold ${
              riskPct === item ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-100" : "border-zinc-700 text-zinc-300"
            }`}
          >
            مخاطرة {(item * 100).toFixed(0)}%
          </button>
        ))}
        <p className="w-full text-center text-[11px] text-zinc-500">حجم الصفقة = (رأس المال × نسبة المخاطرة) ÷ (الدخول − الوقف)</p>
      </div>
      {!ready || (!book.settled && rows.length === 0) ? (
        <p className="mt-3 text-center text-sm text-zinc-400">جارٍ قراءة سلسلة EMA…</p>
      ) : null}
      {ready && book.settled && rows.length === 0 && book.insufficient.size === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-zinc-800 px-4 py-8 text-sm text-zinc-500">
          {symbols.length === 0 ? "لا توجد أسماء مباحة لفحص Oliver Kell الآن." : "لا يوجد توافق أو شارة في هذا المرشح."}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <div className="mt-3 w-full min-w-0 max-w-full overflow-x-hidden">
          <table data-kell-table className="w-full max-w-full table-fixed border-collapse text-center">
            <thead>
              <tr>
                {["الشركة", "السعر", "EMA", "الحالة", "الدخول", "الوقف", "الهدف", "R:R", "الحجم"].map((label) => (
                  <th key={label} className="whitespace-normal border border-zinc-600 px-0.5 py-1 text-[10px] font-bold leading-tight text-zinc-300 sm:text-[11px]">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) =>
                row.reading ? (
                  <KellRow
                    key={row.symbol}
                    name={row.name}
                    symbol={row.symbol}
                    reading={row.reading}
                    capital={capitalValue}
                    riskPct={riskPct}
                    onOpen={onOpenSymbol}
                  />
                ) : null,
              )}
            </tbody>
          </table>
        </div>
      ) : null}
      {book.settled && book.insufficient.size > 0 ? (
        <p title={KELL_INSUFFICIENT} className="mt-2 text-center text-[11px] text-amber-200">
          {KELL_INSUFFICIENT} ({book.insufficient.size})
        </p>
      ) : null}
    </div>
  );
}

function rank(reading: KellReading | null): number {
  if (!reading) return 0;
  if (reading.baseBreak || reading.wedgePop) return 4;
  if (reading.crossback) return 3;
  if (reading.overextended) return 2;
  if (reading.alignment === "bull") return 1;
  return 0;
}

function KellRow({
  name,
  symbol,
  reading,
  capital,
  riskPct,
  onOpen,
}: {
  name: string;
  symbol: string;
  reading: KellReading;
  capital: number;
  riskPct: number;
  onOpen?: (company: { symbol: string; name: string }) => void;
}) {
  const size = kellRiskSize(capital, riskPct, reading.entry, reading.stop);
  const targets = kellTargets(reading.entry, reading.stop, reading.resistance);
  const badges = kellBadges(reading);
  const resolved = companyIdentity(symbol, name).name;
  const short = shortCompanyName(resolved) || resolved;
  const stale = Boolean(reading.lastDate && reading.lastDate < activeSessionDate());
  return (
    <tr data-kell-row={symbol} data-stale={stale ? "1" : undefined} title={kellTooltip(reading)} className="bg-zinc-950/40">
      <td className={CELL}>
        <button
          type="button"
          title={resolved}
          onClick={() => onOpen?.({ symbol, name: resolved })}
          className="w-full min-w-0 whitespace-normal break-words text-[10px] font-bold leading-tight text-zinc-50 sm:text-xs"
        >
          {short}
          <PureCrescent symbol={symbol} />
          <LossFlag symbol={symbol} />
        </button>
        <p className="font-mono text-[10px] text-zinc-500" dir="ltr">
          {symbol}
        </p>
        {stale ? (
          <p className="text-[9px] font-semibold text-amber-200" title={`asOf ${reading.lastDate}`}>
            asOf {reading.lastDate} · لقطة قديمة
          </p>
        ) : null}
      </td>
      <td className={NUM} dir="ltr">
        {formatPrice(reading.close)}
      </td>
      <td className={CELL}>
        <p className="font-mono text-[10px] tabular-nums text-zinc-200" dir="ltr">
          {reading.ema10.toFixed(2)} / {reading.ema20.toFixed(2)}
        </p>
        <p className="text-[10px] text-zinc-400">{kellAlignmentLabel(reading.alignment)}</p>
      </td>
      <td className={CELL}>
        {badges.length === 0 ? (
          <p className="text-[10px] text-zinc-400">{kellAlignmentLabel(reading.alignment)}</p>
        ) : (
          badges.map((badge) => (
            <span
              key={badge}
              className={`mb-0.5 ml-0.5 inline-block rounded border px-1 text-[9px] font-semibold ${
                badge === KELL_CROSSBACK || badge.startsWith(KELL_CROSSBACK) || badge === KELL_EXTENDED
                  ? "border-amber-500/50 text-amber-200"
                  : "border-emerald-500/50 text-emerald-200"
              }`}
            >
              {badge}
            </span>
          ))
        )}
      </td>
      <td className={NUM}>
        <span dir="ltr" className="inline-block font-mono tabular-nums [unicode-bidi:isolate]">
          {formatPrice(reading.entry)}
        </span>
      </td>
      <td className={`${NUM} followed-down`}>
        <span dir="ltr" className="inline-block font-mono tabular-nums [unicode-bidi:isolate]">
          {formatPrice(reading.stop)}
        </span>
      </td>
      <td className={NUM} title={kellTargetsTooltip(targets, reading.resistance)}>
        {targets ? (
          <div
            dir="rtl"
            className="flex items-center justify-center gap-1 font-mono text-[10px] tabular-nums text-emerald-200"
            title={targets.t1Clamped || targets.t2Clamped ? KELL_CLAMP_NOTE : undefined}
          >
            <span dir="ltr" className="inline-block [unicode-bidi:isolate]">
              {formatPrice(targets.t1)}
              {targets.t1Clamped ? "*" : ""}
            </span>
            <span className="text-zinc-500" aria-hidden>
              |
            </span>
            <span dir="ltr" className="inline-block [unicode-bidi:isolate]">
              {formatPrice(targets.t2)}
              {targets.t2Clamped ? "*" : ""}
            </span>
          </div>
        ) : (
          <p className="text-[10px] text-zinc-500" title={kellTargetsTooltip(null, reading.resistance)}>
            —
          </p>
        )}
      </td>
      <td className={NUM}>
        {targets ? (
          <div dir="rtl" className="flex items-center justify-center gap-1 font-mono text-[9px] tabular-nums text-zinc-300">
            <span dir="ltr" className="inline-block [unicode-bidi:isolate]">
              {targets.rr1.toFixed(1)}
            </span>
            <span className="text-zinc-500" aria-hidden>
              |
            </span>
            <span dir="ltr" className="inline-block [unicode-bidi:isolate]">
              {targets.rr2.toFixed(1)}
            </span>
          </div>
        ) : (
          <p className="text-[10px] text-zinc-500">{KELL_RR_INCOMPLETE}</p>
        )}
      </td>
      <td className={CELL}>
        {size ? (
          <>
            <p className="font-mono text-[10px] tabular-nums text-zinc-100" dir="ltr">
              {size.shares}
            </p>
            <p className="text-[9px] text-zinc-500" dir="ltr">
              {size.position.toFixed(0)} ر.س
            </p>
          </>
        ) : (
          <p className="text-[10px] text-zinc-500">—</p>
        )}
      </td>
    </tr>
  );
}
