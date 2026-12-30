"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { RizgLogo } from "@/components/RizgLogo";
import { TickChartRefreshButton, TickChartSessionRefreshButton, TickChartStreamBadge } from "@/components/TickChartSyncChip";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useTasiChannel } from "@/hooks/useTasiChannel";
import { useTasiCorrection } from "@/hooks/useTasiCorrection";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { useTasiIndex } from "@/hooks/useTasiIndex";
import { apiFetch } from "@/lib/api";
import { ar } from "@/lib/ar";
import { earlyIndexWarning, formatIndexPoints } from "@/lib/indexStructure";
import { formatPercent } from "@/lib/liquidity";
import { EMPTY_LIQUIDITY_GUARD, liquidityTooltip, type LiquidityGuardState } from "@/lib/liquidityGuard";
import { formatLiquidityAmount, loadVerifiedLiquidity, marketLiquidityLabel, readLiquiditySnapshot } from "@/lib/marketLiquidity";
import { signedClass, type MarketTone } from "@/lib/market-tone";
import { osaimiLastUpdated } from "@/lib/osaimiShariah";
import type { ShariahFilter } from "@/lib/shariah";
import { channelTooltip } from "@/lib/tasiChannel";
import { anchorIndexLevel, correctionLamp, indexAlertState, type TasiCorrectionState } from "@/lib/tasiCorrection";
import { verifiedSessionDate } from "@/lib/quoteSession";
import { formatRiyadhClock, tasiHeaderPhaseLabel } from "@/lib/tasiClock";

const LIQUIDITY_POLL_MS = 20_000;

const LAMP_LABEL: Record<TasiCorrectionState, string> = {
  safe: ar.tasiLampSafe,
  approach: ar.tasiLampApproach,
  confirmed: ar.tasiLampConfirmed,
  ending: ar.tasiLampEnding,
  rebound: ar.tasiLampRebound,
  continue_up: ar.tasiContinueUp,
  continue_down: ar.tasiContinueDown,
  range: ar.tasiContinueRange,
};

const LAMP_DOT: Record<ReturnType<typeof correctionLamp>, string> = {
  danger: "animate-pulse bg-rose-500 shadow-[0_0_8px_2px_rgba(244,63,94,0.8)]",
  warn: "animate-pulse bg-amber-500 shadow-[0_0_8px_2px_rgba(245,158,11,0.8)]",
  calm: "bg-emerald-400",
  soft: "bg-rose-400",
  settle: "bg-amber-400",
  off: "bg-zinc-600",
};

function useBarLiquidity(enabled: boolean): LiquidityGuardState {
  const [guard, setGuard] = useState<LiquidityGuardState>(EMPTY_LIQUIDITY_GUARD);
  useEffect(() => {
    const snapshot = readLiquiditySnapshot();
    if (snapshot != null) {
      setGuard({
        verified: { value: snapshot, source: "published", at: new Date().toISOString(), sessionDate: "" },
        pending: null,
        rejected: null,
      });
    }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const response = await apiFetch("/api/v1/tickchart/market", { timeoutMs: 20_000 });
        const payload = response.ok ? await response.json().catch(() => null) : null;
        const next = await loadVerifiedLiquidity(payload);
        if (!alive) return;
        if (next.verified) setGuard(next);
        else {
          const snapshot = readLiquiditySnapshot();
          if (snapshot != null) {
            setGuard({
              verified: { value: snapshot, source: "published", at: new Date().toISOString(), sessionDate: "" },
              pending: null,
              rejected: next.rejected,
            });
          } else {
            setGuard(next);
          }
        }
      } catch {
        const snapshot = readLiquiditySnapshot();
        if (alive && snapshot != null) {
          setGuard({
            verified: { value: snapshot, source: "published", at: new Date().toISOString(), sessionDate: "" },
            pending: null,
            rejected: null,
          });
        }
      } finally {
        if (alive) timer = window.setTimeout(pull, LIQUIDITY_POLL_MS);
      }
    };
    void pull();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled]);
  return guard;
}

function levelText(value: number | null): string {
  return value == null ? "" : value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const PILL = "inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 text-[11px] font-bold";

export function StickyMarketBar({
  tone,
  digital,
  onDigital,
  shariahFilter,
  onShariahChange,
  showShariah,
  shariahDetails,
  action,
}: {
  tone: MarketTone;
  digital: boolean;
  onDigital: (next: boolean) => void;
  shariahFilter: ShariahFilter;
  onShariahChange: (next: ShariahFilter) => void;
  showShariah: boolean;
  /** Full Shariah panel (reference refresh, disclaimer), opened from the compact badge. */
  shariahDetails: ReactNode;
  /** Section-scoped action (e.g. catalogue add), rendered ahead of the status pills. */
  action?: ReactNode;
}) {
  const { isConnected } = useConnectionGuard();
  const { quote } = useTasiIndex();
  const quoteSession = useQuoteSession();
  const sessionDate = verifiedSessionDate(quoteSession);
  const correction = useTasiCorrection(isConnected);
  const feed = useLiveFeedQuotes();
  const liquidityGuard = useBarLiquidity(isConnected);
  const liquidity = liquidityGuard.verified?.value ?? null;
  const channel = useTasiChannel(isConnected, quote.value, {
    liquidity,
    advances: feed.tasi?.advances ?? null,
    declines: feed.tasi?.declines ?? null,
  });
  const [now, setNow] = useState<Date | null>(null);
  const [shariahOpen, setShariahOpen] = useState(false);
  const shariahRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!shariahOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (shariahRef.current && !shariahRef.current.contains(event.target as Node)) setShariahOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShariahOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [shariahOpen]);

  const change = quote.change ?? quote.changePercent;
  const numberTone = signedClass(change);
  const reading =
    quote.value == null ? "—" : quote.value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const parts = liquidity == null ? null : formatLiquidityAmount(liquidity);
  const liquidityLabel = liquidity == null || !now ? "" : marketLiquidityLabel(liquidity, now);
  const liquidityTone = liquidityLabel === "إيجابي" ? "num-up" : liquidityLabel === "سلبي" ? "num-down" : "text-zinc-200";

  const phase = now ? tasiHeaderPhaseLabel(now) : "—";
  const marketOpen = phase === "تداول مستمر" || phase.startsWith("مزاد");

  const state = indexAlertState(correction?.state ?? null, correction?.level, quote.value, change);
  const early = earlyIndexWarning({
    live: quote.value,
    change,
    support: correction?.strong_support,
    resistance: correction?.strong_resistance,
    state,
    citedLevel: anchorIndexLevel(correction?.level, quote.value, quote.value),
  });
  const lamp = early ? "warn" : correctionLamp(state);
  const level = levelText(anchorIndexLevel(correction?.level, quote.value, quote.value));
  const phrase = early
    ? `${early.kind === "pre_rebound" ? "ارتداد مبكر" : "هبوط مبكر"} متبقٍ ${formatIndexPoints(early.points)} نقطة`
    : state
      ? `${LAMP_LABEL[state]}${level ? ` ${ar.tasiLampAt} ${level}` : ""}`
      : "—";
  const alertTitle = [
    `${ar.indexAlertTitle}: ${phrase}`,
    correction?.strong_support != null ? `نقطة الدعم القوية ${formatIndexPoints(correction.strong_support)}` : "",
    correction?.strong_resistance != null ? `نقطة المقاومة القوية ${formatIndexPoints(correction.strong_resistance)}` : "",
    correction?.reasons?.filter(Boolean).join(" · ") ?? "",
    channel.reading ? channelTooltip(channel.reading) : "",
  ]
    .filter(Boolean)
    .join("\n");

  const pure = shariahFilter === "pure";

  return (
    <div
      data-sticky-bar
      className="sticky top-0 z-40 -mx-4 flex h-12 min-w-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden border-b border-zinc-800/80 bg-tape-panel px-3 [scrollbar-width:none] sm:-mx-6 sm:px-6 [&::-webkit-scrollbar]:hidden"
    >
      <button
        type="button"
        onClick={() => onDigital(!digital)}
        aria-pressed={digital}
        title={ar.digitalDesk}
        className={`flex shrink-0 items-center gap-1.5 rounded-full px-1 transition ${digital ? "bg-emerald-400/15" : "hover:bg-white/5"}`}
      >
        <RizgLogo iconClassName="h-7 w-7" withWordmark={false} title={ar.brand} tone={tone} />
        <span className="text-lg font-black tracking-wide text-zinc-50">{ar.brand}</span>
      </button>

      <div
        className="flex shrink-0 items-baseline gap-1 whitespace-nowrap"
        title={quote.marketTime ? `${ar.tasiIndexHint} · ${quote.marketTime}` : ar.tasiIndexHint}
        aria-label={`${ar.tasiIndex} ${reading} ${formatPercent(quote.changePercent, 2)}`}
      >
        <span className="text-[11px] font-black text-zinc-300">{ar.tasiIndex}</span>
        <span dir="ltr" className={`font-mono text-sm font-bold tabular-nums ${numberTone}`}>
          {reading}
        </span>
        <span dir="ltr" className={`font-mono text-[11px] font-bold tabular-nums ${numberTone}`}>
          {formatPercent(quote.changePercent, 2)}
        </span>
      </div>

      <div
        data-bar-liquidity
        className="flex shrink-0 items-baseline gap-1 whitespace-nowrap"
        title={`إجمالي السيولة${liquidityLabel ? ` · ${liquidityLabel}` : ""}\n${liquidityTooltip(liquidityGuard)}`}
      >
        <span className="whitespace-nowrap text-[11px] font-black text-zinc-300">إجمالي السيولة</span>
        <span dir="ltr" className={`font-mono text-sm font-bold tabular-nums ${liquidityTone}`}>
          {parts?.amount ?? "—"}
        </span>
        {parts ? <span className={`whitespace-nowrap text-[10px] font-bold ${liquidityTone}`}>{parts.unit.replace(" ريال", "")}</span> : null}
      </div>

      <div
        data-bar-session
        className="flex shrink-0 items-baseline gap-1 whitespace-nowrap"
        title={`${ar.overviewSession} · Asia/Riyadh`}
      >
        <span className="whitespace-nowrap text-[11px] font-black text-zinc-300">{ar.overviewSession}</span>
        <span dir="ltr" className="inline-flex items-baseline gap-2 whitespace-nowrap font-mono text-sm font-bold tabular-nums text-zinc-100">
          <span>{sessionDate || "—"}</span>
          <span data-bar-clock className="whitespace-nowrap tabular-nums">
            {now ? formatRiyadhClock(now) : "--:--:--"}
          </span>
        </span>
      </div>

      <div className="ms-auto flex shrink-0 items-center gap-1 whitespace-nowrap">
        {action}
        <button
          type="button"
          data-tickchart-open
          title={ar.tickchartOpenHint}
          aria-label={ar.tickchartOpenHint}
          onClick={() => {
            window.open("https://www.tickerchart.net/app/ar", "_blank", "noopener,noreferrer");
          }}
          className={`${PILL} border-sky-500/40 bg-sky-500/10 text-sky-100 hover:bg-sky-500/20`}
        >
          {ar.tickchartOpen}
        </button>
        <TickChartStreamBadge />
        <span
          data-bar-market
          title={now ? `${ar.marketClockHint} · ${formatRiyadhClock(now)}` : ar.marketClockHint}
          className={`${PILL} ${
            marketOpen ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-200" : "border-zinc-700 bg-zinc-900/80 text-zinc-300"
          }`}
        >
          {marketOpen ? "السوق مفتوح" : "السوق مغلق"}
        </span>
        <TickChartSessionRefreshButton />
        <span
          data-bar-index-alert
          data-tasi-lamp={lamp}
          title={alertTitle}
          aria-label={alertTitle}
          className={`${PILL} cursor-help border-zinc-700 bg-zinc-900/80 text-zinc-200`}
        >
          <span aria-hidden="true" className={`h-2 w-2 rounded-full ${LAMP_DOT[lamp]}`} />
          {ar.indexAlertTitle}
        </span>
        <span data-bar-phase className={`${PILL} border-zinc-700 bg-zinc-900/80 text-zinc-300`}>
          {phase}
        </span>
        {showShariah ? (
          <div ref={shariahRef} className="flex shrink-0 items-center whitespace-nowrap">
            <button
              type="button"
              role="switch"
              aria-checked={pure}
              aria-label={ar.shariahToggle}
              title={`${pure ? ar.shariahFilterPure : ar.shariahFilterAll} · ${ar.shariahReferenceScholar} · ${osaimiLastUpdated()}`}
              onClick={() => onShariahChange(pure ? "all" : "pure")}
              className={`inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-s-full border px-1.5 text-[11px] font-bold transition ${
                pure
                  ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100"
                  : "border-zinc-700 bg-zinc-900/80 text-zinc-300 hover:text-zinc-100"
              }`}
            >
              {pure ? "نقية" : "الكل"}
            </button>
            <button
              type="button"
              aria-expanded={shariahOpen}
              aria-label="تفاصيل الفلتر الشرعي"
              onClick={() => setShariahOpen((open) => !open)}
              className="inline-flex h-7 w-5 shrink-0 items-center justify-center rounded-e-full border border-s-0 border-zinc-700 bg-zinc-900/80 text-[10px] text-zinc-400 hover:text-zinc-100"
            >
              ▾
            </button>
            {shariahOpen ? (
              <div className="fixed end-3 top-14 z-50 max-h-[70dvh] w-[min(92vw,22rem)] overflow-y-auto rounded-xl border border-zinc-800 bg-tape-panel p-2 shadow-xl">
                {shariahDetails}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="shrink-0 [&>button]:h-8 [&>button]:w-8 [&_svg]:h-4 [&_svg]:w-4">
          <TickChartRefreshButton />
        </div>
      </div>
    </div>
  );
}
