"use client";

import { useEffect, useMemo, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { DataSkeleton } from "@/components/DataSkeleton";
import { entryPriceClass } from "@/components/EntryPriceMark";
import { priceToneClass } from "@/components/priceToneClass";
import { StaleSnapshotBadge } from "@/components/StaleSnapshotBadge";
import { tapeShownChange, useTapeLastPrices } from "@/hooks/useTapeLastPrices";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useIntradayScalp } from "@/hooks/useIntradayScalp";
import { PriceZoneFilterChips, PriceZoneHint } from "@/components/PriceZoneHint";
import { liveStockQuote } from "@/lib/liveFeedQuote";
import { fallbackExitForQuote, LIQUIDITY_EXIT_CRITICAL } from "@/lib/liquidityExitFallback";
import {
  emaLevel,
  matchesPriceZoneFilter,
  readPriceZone,
  resistanceLevel,
  supportLevel,
  type PriceZoneFilter,
} from "@/lib/priceZone";
import { useLeaderBars } from "@/hooks/useLeaderReadings";
import {
  INTRADAY_WINDOW_LABEL,
  intradayWindow,
  leaderReading,
  type IntradayWindow,
  type LeaderInterval,
  type LeaderReading,
} from "@/lib/leaderPreset";
import { ar } from "@/lib/ar";
import {
  holdScalpLevels,
  orderScalpRows,
  scalpIsExtended,
  scalpPriceTone,
  scalpRewardRatio,
  scalpScoreTooltip,
  type IntradayScalpRow,
  type ScalpLevelLock,
  type ScalpSortMode,
} from "@/lib/intradayScalp";
import { formatPrice } from "@/lib/liquidity";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

const STAGE_TONE: Record<IntradayScalpRow["stage"], string> = {
  early: "border-zinc-600 bg-zinc-900 text-zinc-200",
  active: "border-emerald-400/50 bg-emerald-500/15 text-emerald-100",
  stretched: "border-amber-400/50 bg-amber-500/15 text-amber-100",
};

export function IntradayScalpCard({
  shariahFilter = "all",
  onOpenSymbol,
}: {
  shariahFilter?: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const { payload, rows, loading, error } = useIntradayScalp();
  const scoped = useMemo(
    () => rows.filter((row) => passesShariahFilter(row.symbol, shariahFilter)),
    [rows, shariahFilter],
  );
  const symbols = useMemo(() => scoped.map((row) => row.symbol), [scoped]);
  const livePrices = useTapeLastPrices(symbols);
  const [locks, setLocks] = useState<ReadonlyMap<string, ScalpLevelLock>>(() => new Map());
  const held = useMemo(() => holdScalpLevels(locks, scoped, livePrices).rows, [livePrices, locks, scoped]);
  const [leader, setLeader] = useState(false);
  const [leaderInterval, setLeaderInterval] = useState<LeaderInterval>("15m");
  const symbolsKey = useMemo(() => [...symbols].sort().join(","), [symbols]);
  const leaderBars = useLeaderBars(symbolsKey, leaderInterval, leader);
  const [signalWindow, setSignalWindow] = useState<IntradayWindow>(() => intradayWindow());
  const [scoreTip, setScoreTip] = useState<string | null>(null);
  const [sortMode, setSortMode] = useState<ScalpSortMode>("inflow");
  const [zoneFilter, setZoneFilter] = useState<PriceZoneFilter>("all");
  const liveFeed = useLiveFeedQuotes();
  useEffect(() => {
    if (!leader) return;
    setSignalWindow(intradayWindow());
    const timer = window.setInterval(() => setSignalWindow(intradayWindow()), 30_000);
    return () => window.clearInterval(timer);
  }, [leader]);
  const readings = useMemo(() => {
    const out = new Map<string, LeaderReading | null>();
    if (!leader) return out;
    const now = new Date();
    for (const row of held) {
      const bars = leaderBars.get(row.symbol);
      if (!bars) continue;
      try {
        out.set(row.symbol, leaderReading(Array.isArray(bars) ? bars : [], row.stop, now));
      } catch {
        out.set(row.symbol, null);
      }
    }
    return out;
  }, [held, leader, leaderBars, signalWindow]);
  const visible = useMemo(() => {
    const ranked = orderScalpRows(held, sortMode);
    if (!leader) return ranked;
    const rank = (row: IntradayScalpRow) => {
      const reading = readings.get(row.symbol);
      return reading == null ? -1 : reading.score + (reading.entry ? 100 : 0) - (reading.liquid ? 0 : 50);
    };
    return [...ranked].sort((a, b) => rank(b) - rank(a) || b.score - a.score);
  }, [held, leader, readings, sortMode]);
  const zoned = useMemo(() => {
    if (zoneFilter === "all") return visible;
    return visible.filter((row) =>
      matchesPriceZoneFilter(
        scalpPriceZone(row, liveStockQuote(liveFeed.stocks, row.symbol), Boolean(readings.get(row.symbol)?.exitReasons.length)).zone,
        zoneFilter,
      ),
    );
  }, [liveFeed.stocks, readings, visible, zoneFilter]);
  useEffect(() => {
    setLocks((current) => {
      const next = holdScalpLevels(current, scoped, livePrices).locks;
      return sameScalpLocks(current, next) ? current : next;
    });
  }, [livePrices, scoped]);

  return (
    <section data-scalp-board className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-cyan-500/20 bg-tape-panel/90 p-5 text-zinc-100 shadow-glow sm:p-6">
      <div className="mb-5 border-b border-zinc-800 pb-4 text-center">
        <h2 className="text-xl font-bold text-zinc-50">{ar.scalpTitle}</h2>
        <p className="mx-auto mt-1 max-w-2xl text-xs leading-relaxed text-zinc-400">{payload?.hint || ar.scalpHint}</p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <span className="inline-flex overflow-hidden rounded-full border border-zinc-700 text-[11px] font-bold">
            {(
              [
                ["score", ar.scalpSortScore],
                ["inflow", ar.scalpSortInflow],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={sortMode === id}
                onClick={() => setSortMode(id)}
                className={`px-2.5 py-1 ${sortMode === id ? "bg-cyan-500/20 text-cyan-50" : "text-zinc-400"}`}
              >
                {label}
              </button>
            ))}
          </span>
          <PriceZoneFilterChips value={zoneFilter} onChange={setZoneFilter} />
          <button
            type="button"
            role="switch"
            aria-checked={leader}
            onClick={() => setLeader((on) => !on)}
            title="EMA 9 فوق EMA 20 · RSI 40–65 · حجم نسبي > 1.2× متوسط 20 · قيمة الشمعة > 2 مليون ريال"
            className={`rounded-full border px-3 py-1 text-xs font-bold transition ${
              leader ? "border-cyan-300/60 bg-cyan-500/20 text-cyan-50" : "border-zinc-700 text-zinc-300 hover:border-zinc-500"
            }`}
          >
            قيادي / سيولة آمنة
          </button>
          {leader ? (
            <span className="inline-flex overflow-hidden rounded-full border border-zinc-700 text-[11px] font-bold">
              {(["15m", "30m"] as LeaderInterval[]).map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={leaderInterval === item}
                  onClick={() => setLeaderInterval(item)}
                  className={`px-2 py-1 font-mono ${leaderInterval === item ? "bg-cyan-500/20 text-cyan-50" : "text-zinc-400"}`}
                >
                  {item}
                </button>
              ))}
            </span>
          ) : null}
          {leader ? (
            <span
              data-intraday-window={signalWindow}
              title="09:30–10:00 مزاد الافتتاح · 10:00–10:15 تذبذب افتتاح · 10:15–15:00 إشارات الدخول"
              className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                signalWindow === "active"
                  ? "border-emerald-500/50 text-emerald-200"
                  : signalWindow === "closed"
                    ? "border-zinc-700 text-zinc-400"
                    : "border-amber-500/50 bg-amber-500/10 text-amber-200"
              }`}
            >
              {INTRADAY_WINDOW_LABEL[signalWindow]}
            </span>
          ) : null}
        </div>
      </div>

      {error && visible.length === 0 ? (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && visible.length === 0 ? (
        <DataSkeleton kind="table" rows={4} />
      ) : zoned.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 px-4 py-10 text-center text-sm text-zinc-500">
          {visible.length === 0
            ? payload?.sessionPhase && payload.sessionPhase !== "open"
              ? payload.hint || ar.scalpClosed
              : ar.scalpEmpty
            : zoneFilter === "support"
              ? "لا توجد أسماء قرب دعم ضمن النطاق"
              : "لا توجد أسماء قرب مقاومة ضمن النطاق"}
        </p>
      ) : (
        <div className="grid min-w-0 grid-cols-1 items-stretch gap-4 lg:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {zoned.map((row) => (
            <article key={row.symbol} data-scalp-row={row.symbol} className="flex h-full min-w-0 flex-col rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpenSymbol?.({ symbol: row.symbol, name: row.name })}
                  className="min-w-0 text-start"
                >
                  <CompanyName symbol={row.symbol} name={row.name} align="start" />
                </button>
                <ScoreTip
                  row={row}
                  open={scoreTip === row.symbol}
                  onToggle={() => setScoreTip((current) => (current === row.symbol ? null : row.symbol))}
                />
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold text-zinc-100">
                  {ar.scalpWaves}: <span dir="ltr">{row.waveCount}</span>
                </p>
                <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-bold ${STAGE_TONE[row.stage]}`}>
                  {row.stageLabel}
                </span>
                <span className="inline-flex rounded-full border border-rose-400/50 bg-rose-500/15 px-2.5 py-1 text-xs font-bold text-rose-100">
                  {ar.scalpHighVol}
                </span>
                <span className="inline-flex rounded-full border border-amber-300/60 bg-amber-400/20 px-2 py-0.5 text-[10px] font-black text-amber-100">
                  {ar.scalpPriority}
                </span>
                {scalpIsExtended({ ...row, changePct: row.changePct ?? tapeShownChange(row.symbol) ?? null }) ? (
                  <span className="inline-flex rounded-full border border-amber-400/70 bg-amber-500/20 px-2 py-0.5 text-[10px] font-black text-amber-100">
                    {ar.scalpExtended}
                  </span>
                ) : null}
              </div>
              <p data-scalp-hist className="mt-2 inline-flex w-fit rounded border border-zinc-700 px-2 py-0.5 text-[11px] text-zinc-300">
                {row.histVolPct != null ? (
                  <>
                    مدى تاريخي (آخر <span dir="ltr" className="mx-1">{row.histSessions}</span> جلسات):{" "}
                    <span dir="ltr" className="ms-1 font-mono tabular-nums">{row.histVolPct.toFixed(2)}%</span>
                  </>
                ) : (
                  "مدى تاريخي: لا تتوفر جلسات سابقة"
                )}
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                {ar.scalpUpWaves} <span dir="ltr">{row.upWaves}</span>
                {" · "}
                {ar.scalpDownWaves} <span dir="ltr">{row.downWaves}</span>
                {" · "}
                {ar.scalpRange}{" "}
                <span data-scalp-range dir="ltr">
                  {row.rangePct.toFixed(2)}%
                </span>
              </p>
              <p data-scalp-metrics className="mt-1 text-[11px] text-zinc-400">
                {ar.scalpInflow}{" "}
                <span dir="ltr" className="font-mono tabular-nums text-zinc-200">
                  {formatInflow(row.netInflow)}
                </span>
                {" · "}
                {ar.scalpRr}{" "}
                <span dir="ltr" className="font-mono tabular-nums text-zinc-200">
                  {formatRr(row)}
                </span>
              </p>
              <ScalpPrice
                row={row}
                quote={liveStockQuote(liveFeed.stocks, row.symbol)}
                exitAlert={Boolean(readings.get(row.symbol)?.exitReasons.length)}
              />
              {leader ? <LeaderLine reading={readings.get(row.symbol)} loaded={leaderBars.has(row.symbol)} /> : null}

              <dl className="mt-4 grid min-w-0 grid-cols-3 gap-2 text-center">
                <Level label={ar.scalpEntry} value={formatPrice(row.entry)} className={entryPriceClass} />
                <Level label={ar.scalpTarget} value={formatPrice(row.target)} />
                <Level label={ar.scalpStop} value={formatPrice(row.stop)} />
              </dl>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function ScoreTip({
  row,
  open,
  onToggle,
}: {
  row: IntradayScalpRow;
  open: boolean;
  onToggle: () => void;
}) {
  const tip = scalpScoreTooltip(row);
  return (
    <div className="group relative text-end">
      <button
        type="button"
        title={tip}
        aria-label={`${ar.scalpScoreHint}: ${tip}`}
        aria-expanded={open}
        onClick={onToggle}
        className="rounded-lg px-1 text-end"
      >
        <p className="text-[11px] text-zinc-500">{ar.scalpScore}</p>
        <p className="font-mono text-lg font-bold tabular-nums text-cyan-200" dir="ltr">
          {row.score}
        </p>
      </button>
      <p
        role="tooltip"
        className={`absolute end-0 z-20 mt-1 w-56 rounded-xl border border-cyan-400/30 bg-zinc-950 px-3 py-2 text-[11px] leading-relaxed text-cyan-50 shadow-lg ${
          open ? "block" : "hidden group-hover:block group-focus-within:block"
        }`}
      >
        {tip}
      </p>
    </div>
  );
}

function scalpCriticalAlert(row: IntradayScalpRow, quote: ReturnType<typeof liveStockQuote>, exitAlert: boolean) {
  const last = row.lastPrice;
  const stopped = Number.isFinite(row.stop) && row.stop > 0 && last <= row.stop;
  const emergency = Boolean(quote && fallbackExitForQuote(quote)?.title === LIQUIDITY_EXIT_CRITICAL);
  return stopped || exitAlert || emergency;
}

function scalpPriceZone(row: IntradayScalpRow, quote: ReturnType<typeof liveStockQuote>, exitAlert = false) {
  const last = row.lastPrice;
  if (scalpCriticalAlert(row, quote, exitAlert)) {
    return readPriceZone(last, []);
  }
  return readPriceZone(last, [
    supportLevel(last, row.stop, "وقف الخسارة"),
    supportLevel(last, quote?.low, "قاع الجلسة"),
    resistanceLevel(last, row.target, "هدف المضاربة"),
    resistanceLevel(last, quote?.high, "قمة الجلسة"),
    emaLevel(last, row.ema10, "EMA10"),
    emaLevel(last, row.ema20, "EMA20"),
  ]);
}

function ScalpPrice({
  row,
  quote,
  exitAlert = false,
}: {
  row: IntradayScalpRow;
  quote: ReturnType<typeof liveStockQuote>;
  exitAlert?: boolean;
}) {
  const tone = scalpPriceTone(row);
  const critical = scalpCriticalAlert(row, quote, exitAlert);
  const zone = scalpPriceZone(row, quote, exitAlert);
  return (
    <>
    <PriceZoneHint reading={zone} override={critical} className="mt-3 w-full justify-center">
    <p
      data-price-tone={critical ? "alert" : tone ?? "none"}
      dir="ltr"
      className={`max-w-full rounded-lg px-2 py-1 text-center font-mono text-sm font-bold tabular-nums ${
        critical ? "text-rose-50" : tone ? priceToneClass[tone] : "text-zinc-100"
      }`}
    >
      {formatPrice(row.lastPrice)}
    </p>
    </PriceZoneHint>
    <StaleSnapshotBadge symbol={row.symbol} />
    </>
  );
}

function LeaderLine({ reading, loaded }: { reading: LeaderReading | null | undefined; loaded: boolean }) {
  if (!reading) {
    return (
      <p data-leader-line className="mt-2 text-center text-[11px] text-zinc-500">
        {loaded ? "شموع لحظية غير كافية للفلتر القيادي" : "جارٍ جلب الشموع اللحظية…"}
      </p>
    );
  }
  return (
    <div data-leader-line className="mt-2 flex flex-col items-center gap-1 text-[11px]">
      <div className="flex flex-wrap items-center justify-center gap-1">
        {reading.entry ? (
          <span className="rounded-full border border-emerald-400/60 bg-emerald-500/15 px-2 py-0.5 font-bold text-emerald-100">دخول قيادي</span>
        ) : reading.waiting ? (
          <span className="rounded-full border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 font-bold text-amber-100">تذبذب افتتاح / ترقب</span>
        ) : null}
        {!reading.liquid ? (
          <span className="rounded-full border border-zinc-600 px-2 py-0.5 font-bold text-zinc-400">سيولة رقيقة</span>
        ) : null}
        {reading.exitReasons.length ? (
          <span
            title={reading.exitReasons.join(" · ")}
            className="rounded-full border border-rose-400/60 bg-rose-500/15 px-2 py-0.5 font-bold text-rose-100"
          >
            تنبيه خروج: {reading.exitReasons[0]}
          </span>
        ) : null}
      </div>
      <p dir="ltr" className="font-mono tabular-nums text-zinc-400">
        EMA9 {reading.emaFast.toFixed(2)} {reading.momentumUp ? ">" : "<"} EMA20 {reading.emaSlow.toFixed(2)} · RSI {reading.rsi?.toFixed(0) ?? "—"} · RVOL{" "}
        {reading.rvol?.toFixed(2) ?? "—"}× · {reading.score}
      </p>
    </div>
  );
}

function formatInflow(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}م`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}أ`;
  return value.toFixed(0);
}

function formatRr(row: IntradayScalpRow): string {
  const rr = scalpRewardRatio(row.entry, row.target, row.stop, row.rewardRatio);
  return rr != null ? rr.toFixed(2) : "—";
}

function sameScalpLocks(left: ReadonlyMap<string, ScalpLevelLock>, right: ReadonlyMap<string, ScalpLevelLock>): boolean {
  if (left.size !== right.size) return false;
  for (const [symbol, lock] of right) {
    const prior = left.get(symbol);
    if (!prior || prior.key !== lock.key || prior.invalidated !== lock.invalidated || prior.entry !== lock.entry || prior.target !== lock.target || prior.stop !== lock.stop) {
      return false;
    }
  }
  return true;
}

function Level({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className={`min-w-0 overflow-hidden rounded-xl border px-1 py-2 ${className || "border-zinc-800 bg-zinc-900/80"}`}>
      <dt className="break-words text-[10px] leading-tight text-zinc-500 sm:text-[11px]">{label}</dt>
      <dd className="mt-1 font-mono text-sm font-bold tabular-nums" dir="ltr">
        {value}
      </dd>
    </div>
  );
}
