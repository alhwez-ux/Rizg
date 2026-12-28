"use client";

import { useEffect, useMemo, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { ar } from "@/lib/ar";
import { formatPrice } from "@/lib/liquidity";
import { canonicalCloseFields, watchQuoteSymbols } from "@/lib/quoteSession";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import { orderWeeklyGiftPicks, type WeeklyGiftPick, type WeeklyGiftResponse } from "@/lib/weeklyGift";

const MONTHS = [
  "يناير",
  "فبراير",
  "مارس",
  "أبريل",
  "مايو",
  "يونيو",
  "يوليو",
  "أغسطس",
  "سبتمبر",
  "أكتوبر",
  "نوفمبر",
  "ديسمبر",
];

const SEARCH_AFTER = 6;

export function WeeklyGiftCard({
  payload,
  loading,
  error,
  shariahFilter = "all",
}: {
  payload: WeeklyGiftResponse | null;
  loading?: boolean;
  error?: string | null;
  shariahFilter?: ShariahFilter;
}) {
  const quoteSession = useQuoteSession();
  const [query, setQuery] = useState("");
  const picks = useMemo(
    () => orderWeeklyGiftPicks((payload?.picks ?? []).filter((pick) => passesShariahFilter(pick.symbol, shariahFilter))),
    [payload?.picks, shariahFilter],
  );
  const watch = payload?.watch && passesShariahFilter(payload.watch.symbol, shariahFilter) ? payload.watch : null;
  const session = payload?.sessionDate ? arabicSessionDate(payload.sessionDate) : "";
  const next = payload?.nextSessionDate ? arabicSessionDate(payload.nextSessionDate) : "";
  const noConsensus = !picks.length && Boolean(watch);
  const empty = payload?.message || ar.weeklyGiftEmpty;
  const needle = query.trim();
  const visible = useMemo(() => {
    if (!needle) return picks;
    return picks.filter((pick) => pick.symbol.includes(needle) || pick.name.includes(needle));
  }, [needle, picks]);

  useEffect(() => {
    watchQuoteSymbols([...picks.map((pick) => pick.symbol), watch?.symbol].filter((symbol): symbol is string => Boolean(symbol)));
  }, [picks, watch?.symbol]);

  return (
    <section
      dir="rtl"
      className="relative overflow-hidden rounded-3xl border border-amber-300/35 bg-gradient-to-br from-amber-950/50 via-zinc-950 to-emerald-950/40 p-5 text-right text-zinc-100 shadow-glow sm:p-6"
    >
      <div className="pointer-events-none absolute -left-8 -top-10 h-28 w-28 rounded-full bg-amber-400/15 blur-2xl" aria-hidden="true" />
      <div className="relative mb-5 flex items-start gap-3 border-b border-amber-300/20 pb-4">
        <span
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl border border-amber-300/40 bg-amber-400/15 text-3xl shadow-[0_0_24px_rgba(251,191,36,0.25)]"
          aria-hidden="true"
        >
          🎁
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words text-[11px] font-bold tracking-wide text-amber-200">بعد إغلاق الجلسة</p>
          <h2 className="mt-0.5 break-words text-xl font-black text-zinc-50">{ar.weeklyGiftTitle}</h2>
          <p className="mt-1 break-words text-xs leading-relaxed text-zinc-300">{payload?.hint || ar.weeklyGiftHint}</p>
          <p className="mt-2 min-h-4 break-words text-[11px] leading-relaxed text-zinc-400">
            {payload?.sessionLabel || "\u00a0"}
            {session ? ` · ${ar.weeklyGiftClose} ${session}` : ""}
            {next ? ` · ${ar.weeklyGiftNext} ${next}` : ""}
          </p>
          {picks.length ? (
            <p className="mt-2 inline-flex min-h-10 items-center rounded-full border border-amber-300/40 bg-amber-400/10 px-3 text-[11px] font-bold tabular-nums text-amber-100">
              {ar.weeklyGiftCount}: {picks.length}
            </p>
          ) : null}
        </div>
      </div>
      {picks.length >= SEARCH_AFTER ? (
        <label className="mb-4 block">
          <span className="sr-only">{ar.weeklyGiftSearch}</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={ar.weeklyGiftSearch}
            className="min-h-11 w-full rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 text-sm text-zinc-100 outline-none ring-amber-400/40 placeholder:text-zinc-500 focus:ring-2"
          />
        </label>
      ) : null}
      {error && !picks.length && !watch ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm leading-relaxed text-rose-200">{error}</p>
      ) : loading && !picks.length && !watch ? (
        <DataSkeleton kind="grid" rows={1} />
      ) : picks.length ? (
        <div className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((pick) => (
            <GiftBody
              key={pick.symbol}
              pick={pick}
              unsynced={giftCloseUnsynced(pick.closePrice, canonicalCloseFields(quoteSession.quoteMap.get(pick.symbol)).price)}
            />
          ))}
        </div>
      ) : noConsensus && watch ? (
        <div className="grid gap-4">
          <p className="rounded-xl border border-amber-400/40 bg-amber-950/30 px-4 py-3 text-sm font-bold leading-relaxed text-amber-100">
            {ar.weeklyGiftNoConsensus}
          </p>
          <p className="text-xs font-bold text-amber-200">{ar.weeklyGiftWatch}</p>
          <GiftBody
            pick={watch}
            watch
            unsynced={giftCloseUnsynced(watch.closePrice, canonicalCloseFields(quoteSession.quoteMap.get(watch.symbol)).price)}
          />
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-sm leading-relaxed text-zinc-300">{empty}</p>
      )}
      {payload?.disclaimer ? <p className="mt-4 break-words text-[11px] leading-relaxed text-zinc-500">{payload.disclaimer}</p> : null}
    </section>
  );
}

function GiftBody({ pick, watch = false, unsynced = false }: { pick: WeeklyGiftPick; watch?: boolean; unsynced?: boolean }) {
  const checks = pick.checks.length
    ? pick.checks
    : [
        { id: "accumulation", label: ar.weeklyGiftAccumulation, met: pick.accumulationMet, text: pick.accumulation, tooltip: "" },
        { id: "structure", label: ar.weeklyGiftRebound, met: pick.reboundMet, text: pick.rebound, tooltip: "" },
        { id: "breakout", label: ar.weeklyGiftBreak, met: pick.breakoutMet, text: pick.breakout, tooltip: "" },
      ];
  const levels = [
    { label: ar.weeklyGiftTarget1, value: pick.target1, tone: "text-emerald-200" },
    { label: ar.weeklyGiftTarget2, value: pick.target2, tone: "text-emerald-200" },
    { label: ar.weeklyGiftTarget3, value: pick.target3, tone: "text-emerald-200" },
    { label: ar.weeklyGiftStop, value: pick.stopLoss, tone: "text-rose-200" },
  ];
  return (
    <article dir="rtl" className="flex h-full min-w-0 flex-col gap-4 rounded-2xl border border-amber-300/25 bg-zinc-950/45 p-4">
      <div className="flex min-w-0 items-start gap-3">
        <span
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-amber-300/40 bg-amber-400/15 text-2xl"
          aria-hidden="true"
        >
          🎁
        </span>
        <div className="min-w-0 flex-1">
          <CompanyName symbol={pick.symbol} name={pick.name} align="start" />
          <p className={`mt-1 break-words text-[11px] font-bold leading-relaxed ${pick.qualified && !watch ? "text-emerald-200" : "text-amber-200"}`}>
            {pick.qualified && !watch ? ar.weeklyGiftQualified : ar.weeklyGiftPartial}
          </p>
          <p className="mt-1 break-words text-[11px] font-bold text-zinc-300">
            {ar.weeklyGiftConsensus} {pick.consensusLabel || `${pick.consensusMet}/${pick.consensusTotal || 6}`}
          </p>
          {unsynced ? (
            <p className="mt-1 text-[11px] font-bold text-amber-200" title={ar.weeklyGiftUnsynced}>
              {ar.weeklyGiftUnsynced}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        {checks.map((item) => (
          <span
            key={item.id}
            title={item.tooltip || item.text}
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
              item.met ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-100" : "border-amber-400/40 bg-amber-500/10 text-amber-100"
            }`}
          >
            {item.label} · {item.met ? ar.weeklyGiftMet : ar.weeklyGiftMissed}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2">
        <Level label={ar.weeklyGiftClose} value={formatPrice(pick.closePrice)} />
        <Level label={ar.weeklyGiftBreakout} value={formatPrice(pick.breakoutPrice)} />
      </div>
      <div className="grid grid-cols-1 items-stretch gap-3">
        {checks.map((item) => (
          <div
            key={`${item.id}-detail`}
            title={item.tooltip || undefined}
            className={`min-w-0 rounded-xl border px-3 py-3 ${item.met ? "border-emerald-400/30 bg-emerald-950/25" : "border-amber-400/40 bg-amber-950/25"}`}
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <p className="break-words text-[11px] font-bold text-zinc-100">{item.label}</p>
              <span className={`break-words text-[11px] font-bold ${item.met ? "text-emerald-200" : "text-amber-200"}`}>
                {item.met ? ar.weeklyGiftMet : ar.weeklyGiftMissed}
              </span>
            </div>
            <p className="mt-1 break-words text-sm leading-relaxed text-zinc-200">{item.text}</p>
            {item.tooltip ? <p className="mt-1 break-words text-[11px] text-zinc-400">{item.tooltip}</p> : null}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2">
        {levels.map((item) => (
          <Level key={item.label} label={item.label} value={formatPrice(item.value)} tone={item.tone} />
        ))}
      </div>
    </article>
  );
}

function Level({ label, value, tone = "text-zinc-50" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-3">
      <p className="break-words text-[11px] text-zinc-400">{label}</p>
      <p className={`mt-1 break-words text-lg font-bold ${tone}`}>{value}</p>
    </div>
  );
}

function giftCloseUnsynced(closePrice: number, canonical: number | null): boolean {
  if (canonical == null || !(canonical > 0) || !(closePrice > 0)) return false;
  const gap = Math.abs(canonical - closePrice);
  return gap >= 0.015 || gap / closePrice >= 0.004;
}

function arabicSessionDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return iso;
  return `${Number(match[3])} ${month} ${match[1]}`;
}
