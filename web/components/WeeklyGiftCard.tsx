"use client";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { ar } from "@/lib/ar";
import { formatPrice } from "@/lib/liquidity";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";
import type { WeeklyGiftPick, WeeklyGiftResponse } from "@/lib/weeklyGift";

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
  const pick =
    payload?.pick && passesShariahFilter(payload.pick.symbol, shariahFilter) ? payload.pick : null;
  const session = payload?.sessionDate ? arabicSessionDate(payload.sessionDate) : "";
  const empty = payload?.message || ar.weeklyGiftEmpty;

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
          <p className="text-[11px] font-bold tracking-wide text-amber-200">هدية الأسبوع</p>
          <h2 className="mt-0.5 break-words text-xl font-black text-zinc-50">{ar.weeklyGiftTitle}</h2>
          <p className="mt-1 break-words text-xs leading-relaxed text-zinc-300">{payload?.hint || ar.weeklyGiftHint}</p>
          <p className="mt-2 min-h-4 break-words text-[11px] text-zinc-400">
            {payload?.sessionLabel || "\u00a0"}
            {session ? ` · إغلاق الخميس ${session}` : ""}
          </p>
        </div>
      </div>
      {error && !pick ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm leading-relaxed text-rose-200">{error}</p>
      ) : loading && !pick ? (
        <DataSkeleton kind="grid" rows={1} />
      ) : !pick ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-8 text-sm leading-relaxed text-zinc-300">{empty}</p>
      ) : (
        <GiftBody pick={pick} />
      )}
      {payload?.disclaimer ? <p className="mt-4 text-[11px] leading-relaxed text-zinc-500">{payload.disclaimer}</p> : null}
    </section>
  );
}

function GiftBody({ pick }: { pick: WeeklyGiftPick }) {
  const pillars = [
    { label: ar.weeklyGiftAccumulation, text: pick.accumulation },
    { label: ar.weeklyGiftRebound, text: pick.rebound },
    { label: ar.weeklyGiftBreak, text: pick.breakout },
  ];
  const levels = [
    { label: ar.weeklyGiftTarget1, value: pick.target1, tone: "text-emerald-200" },
    { label: ar.weeklyGiftTarget2, value: pick.target2, tone: "text-emerald-200" },
    { label: ar.weeklyGiftTarget3, value: pick.target3, tone: "text-emerald-200" },
    { label: ar.weeklyGiftStop, value: pick.stopLoss, tone: "text-rose-200" },
  ];
  return (
    <article className="min-w-0 space-y-4">
      <CompanyName symbol={pick.symbol} name={pick.name} align="start" />
      <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2">
        <Level label={ar.weeklyGiftClose} value={formatPrice(pick.closePrice)} />
        <Level label={ar.weeklyGiftBreakout} value={formatPrice(pick.breakoutPrice)} />
      </div>
      <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-3">
        {pillars.map((item) => (
          <div key={item.label} className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-950/50 px-3 py-3">
            <p className="text-[11px] font-bold text-emerald-200">{item.label}</p>
            <p className="mt-1 break-words text-sm leading-relaxed text-zinc-200">{item.text}</p>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-4">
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
      <p className="text-[11px] text-zinc-400">{label}</p>
      <p className={`mt-1 break-words text-lg font-bold ${tone}`}>{value}</p>
    </div>
  );
}

function arabicSessionDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return iso;
  return `${Number(match[3])} ${month} ${match[1]}`;
}
