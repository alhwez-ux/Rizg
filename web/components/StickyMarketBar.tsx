"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { RizgLogo } from "@/components/RizgLogo";
import { TickChartRefreshButton } from "@/components/TickChartSyncChip";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { apiFetch } from "@/lib/api";
import { ar } from "@/lib/ar";
import { formatPercent } from "@/lib/liquidity";
import { formatLiquidityAmount, loadDisplayedLiquidity, marketLiquidityLabel } from "@/lib/marketLiquidity";
import { signedClass, type MarketTone } from "@/lib/market-tone";
import { osaimiLastUpdated } from "@/lib/osaimiShariah";
import type { ShariahFilter } from "@/lib/shariah";
import { feedFreshnessBadge, formatRiyadhClock, tasiHeaderPhaseLabel } from "@/lib/tasiClock";

const LIQUIDITY_POLL_MS = 60_000;
const TASI_POLL_MS = 60_000;

type TasiReading = { value: number | null; change: number | null; changePercent: number | null };

function finite(value: unknown): number | null {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : null;
}

/** Index from the shared bridge snapshot; the cached /api/market/tasi read only fills in while the bridge has no print. */
function useBarTasi(): TasiReading {
  const bridge = useLiveFeedQuotes();
  const bridgeValue = finite(bridge.tasi?.price);
  const [fallback, setFallback] = useState<TasiReading>({ value: null, change: null, changePercent: null });
  useEffect(() => {
    if (bridgeValue != null) return;
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const response = await fetch("/api/market/tasi", { cache: "no-store" });
        const payload = response.ok ? ((await response.json().catch(() => null)) as Record<string, unknown> | null) : null;
        if (alive && payload && finite(payload.value) != null) {
          setFallback({
            value: finite(payload.value),
            change: finite(payload.change),
            changePercent: finite(payload.changePercent ?? payload.change_percent),
          });
        }
      } catch {
        /* the last reading stays */
      } finally {
        if (alive) timer = window.setTimeout(pull, TASI_POLL_MS);
      }
    };
    void pull();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [bridgeValue]);
  if (bridgeValue != null) {
    return { value: bridgeValue, change: finite(bridge.tasi?.change), changePercent: finite(bridge.tasi?.changePct) };
  }
  return fallback;
}

function useBarLiquidity(enabled: boolean): number | null {
  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const response = await apiFetch("/api/v1/tickchart/market", { timeoutMs: 20_000 });
        const payload = response.ok ? await response.json().catch(() => null) : null;
        const next = await loadDisplayedLiquidity(payload);
        if (alive && next > 0) setTotal(next);
      } catch {
        /* the last total stays until the next print */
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
  return total;
}

function positive(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function Divider() {
  return <span aria-hidden="true" className="h-6 w-px shrink-0 bg-zinc-700/70" />;
}

export function StickyMarketBar({
  tone,
  shariahFilter,
  onShariahChange,
  showShariah,
  shariahDetails,
}: {
  tone: MarketTone;
  shariahFilter: ShariahFilter;
  onShariahChange: (next: ShariahFilter) => void;
  showShariah: boolean;
  /** Full Shariah panel (reference refresh, disclaimer), opened from the compact badge. */
  shariahDetails: ReactNode;
}) {
  const bridge = useLiveFeedQuotes();
  const { isConnected } = useConnectionGuard();
  const tasi = useBarTasi();
  const backendLiquidity = useBarLiquidity(isConnected);
  const liquidity = backendLiquidity ?? positive(bridge.tasi?.liquidity) ?? positive(bridge.tasi?.turnover);
  const [now, setNow] = useState<Date | null>(null);
  const [shariahOpen, setShariahOpen] = useState(false);
  const shariahRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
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

  const numberTone = signedClass(tasi.change ?? tasi.changePercent);
  const reading =
    tasi.value == null ? "—" : tasi.value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const parts = liquidity == null ? null : formatLiquidityAmount(liquidity);
  const liquidityLabel = liquidity == null || !now ? "" : marketLiquidityLabel(liquidity, now);
  const liquidityTone = liquidityLabel === "إيجابي" ? "num-up" : liquidityLabel === "سلبي" ? "num-down" : "text-zinc-200";
  const phase = now ? tasiHeaderPhaseLabel(now) : "—";
  const cachedClosed = bridge.sourceState === "cached_closed";
  const freshness = !now ? "—" : cachedClosed ? "إغلاق" : feedFreshnessBadge(bridge.live, now);
  const stamp = bridge.receivedAt ? formatRiyadhClock(new Date(bridge.receivedAt)) : "—";
  const statusTone =
    phase === "تداول مستمر" && freshness === "محدّث"
      ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-200"
      : phase === "تداول مستمر" || phase.startsWith("مزاد")
        ? "border-amber-500/50 bg-amber-500/10 text-amber-200"
        : "border-zinc-700 bg-zinc-900/80 text-zinc-300";
  const pure = shariahFilter === "pure";

  return (
    <div
      data-sticky-bar
      className="sticky top-0 z-30 -mx-4 flex h-12 min-w-0 items-center gap-2 border-b border-zinc-800/80 bg-tape-panel/95 px-3 backdrop-blur-md sm:-mx-6 sm:h-[52px] sm:gap-3 sm:px-6"
    >
      <div className="flex shrink-0 items-center gap-1.5">
        <RizgLogo iconClassName="h-7 w-7" withWordmark={false} title={ar.brand} tone={tone} />
        <span className="hidden text-lg font-black tracking-wide text-zinc-50 min-[420px]:inline">{ar.brand}</span>
      </div>
      <Divider />
      <div
        className="flex min-w-0 shrink-0 items-baseline gap-1.5"
        title={ar.tasiIndexHint}
        aria-label={`${ar.tasiIndex} ${reading} ${formatPercent(tasi.changePercent, 2)}`}
      >
        <span className="hidden text-[11px] font-black text-zinc-300 sm:inline">{ar.tasiIndex}</span>
        <span dir="ltr" className={`font-mono text-sm font-bold tabular-nums ${numberTone}`}>
          {reading}
        </span>
        <span dir="ltr" className={`font-mono text-[11px] font-bold tabular-nums ${numberTone}`}>
          {formatPercent(tasi.changePercent, 2)}
        </span>
      </div>
      <Divider />
      <div
        data-bar-liquidity
        className="flex min-w-0 shrink items-baseline gap-1 overflow-hidden"
        title={liquidityLabel ? `إجمالي السيولة · ${liquidityLabel}` : "إجمالي السيولة"}
      >
        <span className="hidden whitespace-nowrap text-[11px] font-black text-zinc-300 md:inline">إجمالي السيولة</span>
        <span dir="ltr" className={`font-mono text-sm font-bold tabular-nums ${liquidityTone}`}>
          {parts?.amount ?? "—"}
        </span>
        {parts ? <span className={`whitespace-nowrap text-[10px] font-bold ${liquidityTone}`}>{parts.unit.replace(" ريال", "")}</span> : null}
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-1.5">
        <span
          data-bar-status
          title={`${phase} · ${freshness} · آخر تحديث ${stamp}${now ? ` · الآن ${formatRiyadhClock(now)}` : ""}`}
          className={`inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[11px] font-bold ${statusTone}`}
        >
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full ${bridge.live ? "bg-emerald-400" : freshness === "إغلاق" ? "bg-zinc-400" : "bg-amber-400"}`}
          />
          {phase}
        </span>
        {showShariah ? (
          <div ref={shariahRef} className="relative">
            <div className="flex items-center">
              <button
                type="button"
                role="switch"
                aria-checked={pure}
                aria-label={ar.shariahToggle}
                title={`${pure ? ar.shariahFilterPure : ar.shariahFilterAll} · ${ar.shariahReferenceScholar} · ${osaimiLastUpdated()}`}
                onClick={() => onShariahChange(pure ? "all" : "pure")}
                className={`inline-flex h-7 items-center whitespace-nowrap rounded-s-full border px-2 text-[11px] font-bold transition ${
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
                className="inline-flex h-7 w-6 items-center justify-center rounded-e-full border border-s-0 border-zinc-700 bg-zinc-900/80 text-[10px] text-zinc-400 hover:text-zinc-100"
              >
                ▾
              </button>
            </div>
            {shariahOpen ? (
              <div className="absolute end-0 top-full z-40 mt-2 w-[min(92vw,22rem)] rounded-xl border border-zinc-800 bg-tape-panel p-2 shadow-xl">
                {shariahDetails}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="[&>button]:h-8 [&>button]:w-8 [&_svg]:h-4 [&_svg]:w-4">
          <TickChartRefreshButton />
        </div>
      </div>
    </div>
  );
}
