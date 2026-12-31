"use client";

import { ar } from "@/lib/ar";
import { wsUrlFor } from "@/lib/api";
import {
  formatCompact,
  formatMoney,
  formatPercent,
  formatPrice,
  formatRatio,
  type TapeRegime,
} from "@/lib/liquidity";
import { useEffect, useMemo, useState } from "react";

import { useHeldReport } from "@/hooks/useHeldReport";
import { useCanonicalQuote } from "@/hooks/useQuoteSession";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { clearRadarShownPrice, publishRadarShownPrice } from "@/hooks/useTapeLastPrices";
import { canonicalScreenQuote } from "@/lib/canonicalScreenQuote";
import { liveStockQuote } from "@/lib/liveFeedQuote";
import { quoteDisplayReady, quoteMapBridge, watchQuoteSymbols } from "@/lib/quoteSession";
import { PureCrescent } from "@/components/PureCrescent";
import { useSymbolRegime } from "@/hooks/useSymbolRegime";
import { type LiveRadarReport, type LiveRadarSignal } from "@/lib/liveRadar";
import { useConfirmedReading } from "@/lib/readingHold";
import { useLiveRadar } from "@/hooks/useLiveRadar";
import { useLiquiditySocket } from "@/hooks/useLiquiditySocket";
import { DataCompletenessBadge } from "@/components/DataCompletenessBadge";
import { GuidanceBadge } from "@/components/GuidanceBadge";
import { ContinuationBadge, PathBadge } from "@/components/PathBadge";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import { signedClass } from "@/lib/market-tone";
import { resolveRadarSetup, type RadarSetup } from "@/lib/radarSetup";
import { saveUserShariah, type ShariahFilter } from "@/lib/shariah";
import { SHARIAH_ASSIGNMENTS_EVENT, syncShariahAssignments } from "@/lib/shariahAssignments";
import type { ComplianceStatusLabel } from "@/prisma/tasiUniverse";
import {
  buildTechnicalReadout,
  clearSessionPrints,
  noteSessionPrint,
  sessionPrints,
  technicalAllowed,
  technicalScenarios,
  type TechnicalReadout,
} from "@/lib/technicalEngine";
import { CompanyStrengthLine } from "@/components/CompanyStrengthLine";
import { DataSkeleton } from "@/components/DataSkeleton";
import { companyRankFor } from "@/lib/rankingMatrix";
import { buildStockDossier, resolveTapePath, valuationStance, type FieldState, type StockDossier } from "@/lib/stockDossier";

type QuoteMode = "live" | "waiting" | "last_close";

function IchimokuBadge({
  symbol,
  trend,
  signal,
}: {
  symbol: string;
  trend?: "up" | "range" | "down" | null;
  signal?: "entry" | "give" | "exit" | "weaken" | "watch" | null;
}) {
  const shownTrend = useConfirmedReading(`cloud:${symbol}`, trend ?? null);
  const shownSignal = useConfirmedReading(`cloud-signal:${symbol}`, signal ?? null);
  if (!shownTrend && !shownSignal) return null;
  const trendLabel =
    shownTrend === "up" ? `${ar.ichimokuUp} 🟢` : shownTrend === "range" ? `${ar.ichimokuRange} 🟡` : shownTrend === "down" ? `${ar.ichimokuDown} 🔴` : null;
  const trendClass =
    shownTrend === "up"
      ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-100"
      : shownTrend === "range"
        ? "border-amber-400/40 bg-amber-500/15 text-amber-100"
        : shownTrend === "down"
          ? "border-rose-400/40 bg-rose-500/15 text-rose-100"
          : "";
  const signalLabel =
    shownSignal === "entry"
      ? ar.ichimokuEntry
      : shownSignal === "give"
        ? ar.ichimokuGive
        : shownSignal === "exit"
          ? ar.ichimokuExit
          : shownSignal === "weaken"
            ? ar.ichimokuWeaken
            : shownSignal === "watch"
              ? ar.ichimokuWatch
              : null;
  const signalClass =
    shownSignal === "entry" || shownSignal === "give"
      ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-100"
      : shownSignal === "exit"
        ? "border-rose-400/40 bg-rose-500/10 text-rose-100"
        : shownSignal === "weaken"
          ? "border-amber-400/40 bg-amber-500/10 text-amber-100"
          : "border-zinc-500/40 bg-zinc-800/80 text-zinc-200";
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {trendLabel ? (
        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${trendClass}`}>
          {trendLabel}
        </span>
      ) : null}
      {signalLabel ? (
        <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${signalClass}`}>
          {signalLabel}
        </span>
      ) : null}
    </span>
  );
}

function toQuoteMode(value: string | null | undefined): QuoteMode | undefined {
  if (value === "live" || value === "waiting" || value === "last_close") return value;
  return undefined;
}

export function LiquidityRadarCard({
  symbol,
  symbolName,
  onRemove,
  shariahFilter = "all",
  highlighted = false,
}: {
  symbol: string;
  symbolName?: string;
  onRemove?: () => void;
  shariahFilter?: ShariahFilter;
  highlighted?: boolean;
}) {
  const [targetOpen, setTargetOpen] = useState(false);
  const [techOpen, setTechOpen] = useState(false);
  const { data, loading, delayed, settling, refresh } = useLiveRadar(symbol);
  const { status } = useLiquiditySocket(wsUrlFor(symbol));
  const report = useHeldReport(symbol, data?.analysis ?? null);
  const liveFeed = useLiveFeedQuotes();
  const canonical = useCanonicalQuote(symbol);
  const tape = liveStockQuote(liveFeed.stocks, symbol);
  const verified = quoteDisplayReady(canonical);
  const bridge = verified ? quoteMapBridge(canonical, tape) : null;
  const screen = canonicalScreenQuote(bridge, report, { feedAt: liveFeed.receivedAt });
  const shownPrice = verified ? screen.price : null;
  const shownChange = verified ? screen.changePct : null;
  useEffect(() => {
    watchQuoteSymbols([symbol]);
  }, [symbol]);
  useEffect(() => {
    publishRadarShownPrice(symbol, shownPrice);
  }, [shownPrice, symbol]);
  useEffect(() => () => clearRadarShownPrice(symbol), [symbol]);
  const regime = useSymbolRegime(
    `${symbol}#report`,
    report
      ? {
          netFlow: report.net_flow,
          buyVolume: report.buy_volume,
          sellVolume: report.sell_volume,
          price: shownPrice,
        }
      : null,
  );
  const fundamentals = useDossierFundamentals(symbol);
  const [shariahTick, setShariahTick] = useState(0);
  useEffect(() => {
    void syncShariahAssignments();
    const refresh = () => setShariahTick((value) => value + 1);
    window.addEventListener(SHARIAH_ASSIGNMENTS_EVENT, refresh);
    return () => window.removeEventListener(SHARIAH_ASSIGNMENTS_EVENT, refresh);
  }, []);
  const dossier = useMemo(
    () => buildStockDossier(symbol, shownPrice, report, fundamentals),
    [fundamentals, report, shariahTick, shownPrice, symbol],
  );
  const title = displayCompanyTitle(symbol, symbolName);
  const techAllowed = technicalAllowed(symbol, title || symbolName, shariahFilter);
  useEffect(() => {
    if (!techAllowed) {
      setTechOpen(false);
      return;
    }
    noteSessionPrint(symbol, shownPrice);
  }, [shownPrice, symbol, techAllowed]);
  useEffect(() => () => clearSessionPrints(symbol), [symbol]);
  const techReadout = useMemo(() => {
    if (!techOpen || !techAllowed || !report) return null;
    return buildTechnicalReadout({
      symbol,
      name: title || symbolName,
      last: shownPrice,
      vwap: report.session_vwap ?? report.vwap,
      open: screen.open ?? report.session_open ?? null,
      high: screen.high ?? report.session_high ?? null,
      low: screen.low ?? report.session_low ?? null,
      changePercent: shownChange,
      atr: report.atr,
      volumeRatio: report.volume_ratio ?? null,
      buyVolume: report.buy_volume,
      sellVolume: report.sell_volume,
      netFlow: report.net_flow,
      buyRatio: report.buy_ratio,
      ichimoku: report.ichimoku_trend ?? null,
      closes: sessionPrints(symbol).map((close) => ({ close })),
    });
  }, [report, screen.high, screen.low, screen.open, shariahFilter, shownChange, shownPrice, symbol, symbolName, techAllowed, techOpen, title]);
  const quoteMode: QuoteMode | undefined =
    toQuoteMode(report?.quote_mode) ??
    (report?.live_quote ? "live" : shownPrice ? "last_close" : "waiting");
  const inSession =
    report?.session_phase === "preopen" || report?.session_phase === "open" || report?.session_phase === "auction";
  const live = quoteMode === "live" && status === "live";
  const statusLabel = live
    ? ar.liveRadarLive
    : inSession && shownPrice
      ? ar.lastPrice
      : quoteMode === "last_close"
        ? ar.liveRadarLastClose
        : ar.liveRadarWaiting;

  const [tradePlan, setTradePlan] = useState<RadarSetup | null>(null);
  const [planSymbol, setPlanSymbol] = useState(symbol);
  if (planSymbol !== symbol) {
    setPlanSymbol(symbol);
    setTradePlan(null);
  }
  useEffect(() => {
    setTradePlan(
      resolveRadarSetup(
        symbol,
        report
          ? {
              lastPrice: shownPrice,
              vwap: report.session_vwap ?? report.vwap,
              bid: report.bid,
              atr: report.atr,
              support: report.session_low,
              resistance: report.session_high,
              suggestedEntry: report.suggested_entry,
              targetPrice: report.target_price,
              stopLoss: report.stop_loss,
              volumeRatio: report.volume_ratio,
              buyRatio: report.buy_ratio,
              netFlow: report.net_flow,
              changePercent: shownChange,
            }
          : null,
      ),
    );
  }, [report, symbol]);
  const techScenarios = useMemo(
    () => (techOpen && techAllowed ? technicalScenarios(tradePlan) : null),
    [techAllowed, techOpen, tradePlan],
  );

  const retry = () => {
    void refresh();
  };

  const priceLabel = report
    ? sessionPriceLabel(report)
    : statusLabel;

  return (
    <article
      id={`radar-card-${symbol}`}
      data-radar-card={symbol}
      className={`relative h-full min-w-0 rounded-2xl border bg-tape-panel/90 p-3 shadow-glow sm:p-4 lg:h-auto lg:self-start ${
        highlighted
          ? "rizg-radar-focus border-sky-400 ring-2 ring-sky-400 ring-offset-2 ring-offset-zinc-950"
          : "border-zinc-800/80"
      }`}
    >
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`${ar.marketRadarRemove} ${title || symbol}`}
          title={ar.marketRadarRemove}
          className="absolute left-2 top-2 z-20 inline-flex h-7 items-center gap-1 rounded-full border border-rose-400/70 bg-zinc-950 px-2 text-rose-100 shadow-lg shadow-rose-950/40 transition hover:border-rose-200 hover:bg-rose-500/20 hover:text-white"
        >
          <span aria-hidden="true" className="text-base leading-none">
            ×
          </span>
          <span className="text-[11px] font-semibold">{ar.marketRadarRemove}</span>
        </button>
      ) : null}
      <header className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${onRemove ? "pe-16" : ""}`}>
        <h3 className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-lg font-semibold text-zinc-50">
          {title ? (
            <span className="inline-flex items-center whitespace-nowrap">
              {title}
              <PureCrescent symbol={symbol} />
            </span>
          ) : null}
          <span className="whitespace-nowrap font-mono text-sm text-zinc-400" dir="ltr">
            {symbol}
          </span>
          <IchimokuBadge symbol={symbol} trend={report?.ichimoku_trend} signal={report?.ichimoku_signal} />
        </h3>
        <div className="inline-flex items-baseline gap-2 whitespace-nowrap">
          <p className="text-[10px] text-zinc-500">{priceLabel}</p>
          <p dir="ltr" className="font-mono text-xl font-semibold tabular-nums text-zinc-50">
            {shownPrice != null ? priceText(shownPrice) : "—"}
          </p>
          {shownChange != null && Number.isFinite(shownChange) ? (
            <p
              dir="ltr"
              title={
                [
                  screen.openPct != null ? `من الافتتاح ${formatPercent(screen.openPct, 2)}` : null,
                  screen.drawdownPct != null && screen.drawdownPct > 0
                    ? `${ar.sessionDrawdown} -${screen.drawdownPct.toFixed(2)}%`
                    : null,
                  !verified ? "غير متزامن" : null,
                ]
                  .filter(Boolean)
                  .join(" · ") || undefined
              }
              className={`font-mono text-xs tabular-nums ${signedClass(shownChange)}`}
            >
              {formatPercent(shownChange, 2)}
            </p>
          ) : (
            <p className="text-[11px] text-zinc-500">{ar.missingFromSource}</p>
          )}
          <RetryButton onRetry={retry} />
        </div>
        <div className="flex w-full min-w-0 max-w-full flex-wrap items-center gap-1.5">
          {report ? (
            <>
              <GuidanceBadge report={report} symbol={symbol} />
              <DataCompletenessBadge symbol={symbol} report={report} />
              <PathBadge price={shownPrice} vwap={report.session_vwap} change={shownChange} />
              <ContinuationBadge
                price={shownPrice}
                vwap={report.session_vwap}
                high={screen.high ?? report.session_high}
                low={screen.low ?? report.session_low}
                change={shownChange}
              />
            </>
          ) : null}
          {report ? <RegimePill regime={regime} /> : null}
          {report ? (
            <SignalPill
              report={{
                ...report,
                quote_mode: report.quote_mode as "live" | "waiting" | "last_close" | undefined,
              }}
            />
          ) : null}
          <button
            id={`radar-target-btn-${symbol}`}
            type="button"
            aria-expanded={targetOpen}
            aria-controls={`radar-target-${symbol}`}
            onClick={() => setTargetOpen((open) => !open)}
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
              targetOpen
                ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-100"
                : "border-emerald-400/40 bg-emerald-500/10 text-emerald-200 hover:border-emerald-300/70 hover:bg-emerald-500/15"
            }`}
          >
            {ar.target}
            <svg
              aria-hidden
              viewBox="0 0 16 16"
              className={`h-3 w-3 transition-transform ${targetOpen ? "rotate-180" : ""}`}
              fill="none"
            >
              <path d="M4 6.25 8 10.25 12 6.25" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {techAllowed ? (
            <button
              id={`radar-tech-btn-${symbol}`}
              type="button"
              aria-expanded={techOpen}
              aria-controls={`radar-tech-${symbol}`}
              onClick={() => setTechOpen((open) => !open)}
              className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                techOpen
                  ? "border-sky-300/70 bg-sky-500/20 text-sky-100"
                  : "border-sky-400/40 bg-sky-500/10 text-sky-200 hover:border-sky-300/70 hover:bg-sky-500/15"
              }`}
            >
              {ar.techAi}
              <svg
                aria-hidden
                viewBox="0 0 16 16"
                className={`h-3 w-3 transition-transform ${techOpen ? "rotate-180" : ""}`}
                fill="none"
              >
                <path d="M4 6.25 8 10.25 12 6.25" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ) : null}
          <CompanyStrengthLine symbol={symbol} />
        </div>
      </header>

      <RadarTargetPanel id={`radar-target-${symbol}`} open={targetOpen} plan={tradePlan} />
      {techAllowed ? (
        <TechnicalAiPanel
          id={`radar-tech-${symbol}`}
          open={techOpen}
          readout={techReadout}
          scenarios={techScenarios}
        />
      ) : null}

      {report ? (
        <SessionPathStrip
          quoteMode={report.quote_mode}
          phase={report.session_phase}
          price={shownPrice}
          vwap={report.session_vwap ?? report.vwap}
          high={screen.high ?? report.session_high}
          low={screen.low ?? report.session_low}
        />
      ) : null}

      {delayed || settling ? (
        <p className="mt-3 text-center text-xs text-zinc-500">{ar.liveTicksUpdating}</p>
      ) : null}

      {loading && !report ? (
        <div className="mt-4">
          <DataSkeleton kind="card" />
        </div>
      ) : report ? (
        <ReportBody report={report} source={data?.source} dossier={dossier} companyName={title || symbolName} shownPrice={shownPrice} />
      ) : (
        <p className="mt-4 text-center text-sm text-zinc-500 sm:mt-5 sm:text-start">{ar.liveRadarWaiting}</p>
      )}

    </article>
  );
}

function SessionPathStrip({
  quoteMode,
  phase,
  price,
  vwap,
  high,
  low,
}: {
  quoteMode?: string | null;
  phase?: string | null;
  price: number | null;
  vwap: number | null;
  high?: number | null;
  low?: number | null;
}) {
  const tape = resolveTapePath({ quoteMode, phase, price, vwap, high, low });
  const gap =
    tape.price != null && tape.anchor != null && tape.anchor > 0
      ? ((tape.price - tape.anchor) / tape.anchor) * 100
      : null;
  const sameAsHeader = tape.anchorSource === "close" || (tape.anchor != null && tape.price != null && tape.anchor === tape.price);
  const showGap = gap != null && gap !== 0 && tape.anchorSource !== "close";
  if (sameAsHeader && !showGap) return null;
  return (
    <section className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-zinc-800 bg-zinc-950/50 px-2.5 py-1.5 text-[11px] text-zinc-300">
      {sameAsHeader ? null : (
        <span>
          {anchorLabel(tape.anchorSource)}{" "}
          <strong dir="ltr" className="font-mono">
            {priceText(tape.anchor)}
          </strong>
        </span>
      )}
      {showGap ? (
        <span>
          {tape.anchorSource === "range" ? ar.sessionRangeGap : ar.sessionVwapGap}{" "}
          <strong dir="ltr" className="font-mono">
            {formatCompact(gap)}%
          </strong>
        </span>
      ) : null}
    </section>
  );
}

function anchorLabel(source: "vwap" | "range" | "close" | null): string {
  if (source === "range") return ar.sessionRangeAnchor;
  if (source === "close") return ar.sessionCloseAnchor;
  return ar.sessionVwap;
}

function RadarTargetPanel({
  id,
  open,
  plan,
}: {
  id: string;
  open: boolean;
  plan: RadarSetup | null;
}) {
  const entry = levelText(plan?.entry);
  const next = levelText(plan?.nextResistance);
  const second = levelText(plan?.second);
  const stop = levelText(plan?.exit);
  const status = !plan ? ar.planUnavailable : plan.status === "invalidated" ? ar.planInvalidated : ar.planLocked;
  const statusTone = plan?.status === "invalidated" ? "text-rose-300" : "text-zinc-500";
  return (
    <section
      id={id}
      hidden={!open}
      className="mt-2 rounded-xl border border-zinc-800 bg-zinc-950/50 px-2 py-2"
    >
      <p className={`mb-1.5 min-h-4 text-start text-[11px] leading-4 ${statusTone}`}>{status}</p>
      <div className="grid grid-cols-2 gap-1.5">
        <PlanCell label={ar.recoColEntry} value={entry.text} missing={entry.missing} tone="text-zinc-100" />
        <PlanCell label={ar.stopLoss} value={stop.text} missing={stop.missing} tone="num-down" />
      </div>
      <p className="mb-1 mt-2 min-h-4 text-start text-[10px] font-medium leading-4 text-zinc-500">{ar.targets}</p>
      <div className="grid grid-cols-2 gap-1.5">
        <PlanCell label={ar.targetNext} value={next.text} missing={next.missing} tone="num-up" />
        <PlanCell label={ar.targetSecond} value={second.text} missing={second.missing} tone="num-up" />
      </div>
    </section>
  );
}

function TechnicalAiPanel({
  id,
  open,
  readout,
  scenarios,
}: {
  id: string;
  open: boolean;
  readout: TechnicalReadout | null;
  scenarios: { positive: string; negative: string } | null;
}) {
  const confidence =
    readout?.confidence == null ? ar.techConfidenceUnavailable : `${readout.confidence}%`;
  const reasons = readout?.reasons ?? [];
  return (
    <section
      id={id}
      hidden={!open}
      className="mt-2 space-y-2 rounded-xl border border-sky-900/70 bg-zinc-950/50 px-3 py-2 text-start"
    >
      <p className="text-[11px] font-semibold text-sky-200">{ar.techState}</p>
      <p className="text-sm font-semibold text-zinc-100">
        {readout?.stateLabel ?? ar.techConfidenceUnavailable}
        <span className="ms-2 font-mono text-xs text-sky-200" dir="ltr">
          {confidence}
        </span>
      </p>
      <p className="text-[11px] font-semibold text-zinc-300">{ar.techReasons}</p>
      {reasons.length ? (
        <ol className="list-decimal space-y-1 pe-4 text-xs leading-5 text-zinc-200">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ol>
      ) : (
        <p className="text-xs leading-5 text-zinc-400">{ar.techNoReasons}</p>
      )}
      {readout?.unavailable ? <p className="text-[11px] leading-5 text-zinc-500">{readout.unavailable}</p> : null}
      <p className="text-[11px] font-semibold text-emerald-200">{ar.techPositive}</p>
      <p className="text-xs leading-5 text-zinc-200">{scenarios?.positive}</p>
      <p className="text-[11px] font-semibold text-rose-200">{ar.techNegative}</p>
      <p className="text-xs leading-5 text-zinc-200">{scenarios?.negative}</p>
    </section>
  );
}

function levelText(value: number | null | undefined): { text: string; missing: boolean } {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return { text: ar.planUnavailable, missing: true };
  }
  const text = formatPrice(value);
  if (!text || text === "—") return { text: ar.planUnavailable, missing: true };
  return { text, missing: false };
}

function PlanCell({
  label,
  value,
  missing,
  tone,
}: {
  label: string;
  value: string;
  missing: boolean;
  tone: string;
}) {
  return (
    <div className="min-w-0 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2 py-1.5 text-center">
      <p className="text-[10px] leading-4 text-zinc-500">{label}</p>
      <p
        dir={missing ? "rtl" : "ltr"}
        className={
          missing
            ? "mt-0.5 text-[11px] font-medium leading-4 text-zinc-500"
            : `mt-0.5 font-mono text-xs font-semibold tabular-nums sm:text-sm ${tone}`
        }
      >
        {value}
      </p>
    </div>
  );
}

function priceText(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return ar.missingFromSource;
  return formatPrice(value);
}

function dashText(value: string): string {
  return value === "—" ? ar.missingFromSource : value;
}

function RetryButton({ onRetry, className }: { onRetry: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onRetry}
      className={`rounded-full border border-zinc-700 px-3 py-1.5 text-xs text-zinc-300 transition hover:border-emerald-500 hover:text-emerald-300 ${className ?? ""}`}
    >
      {ar.radarRetry}
    </button>
  );
}

function regimeCopy(regime: TapeRegime): { label: string; hint: string; tone: "up" | "down" | "flat" } {
  if (regime === "accumulation") {
    return { label: ar.accumulation, hint: ar.accumulationDesc, tone: "up" };
  }
  if (regime === "distribution") {
    return { label: ar.distribution, hint: ar.distributionDesc, tone: "down" };
  }
  return { label: ar.neutral, hint: ar.neutralDesc, tone: "flat" };
}

function sessionPriceLabel(report: { quote_mode?: string | null; last_price?: number | null }): string {
  if (report.quote_mode === "live") return ar.lastPrice;
  if (report.last_price != null && Number.isFinite(report.last_price) && report.last_price > 0) return ar.liveRadarLastClosePrice;
  return ar.liveRadarWaiting;
}

function ReportBody({
  report,
  source,
  dossier,
  companyName,
  shownPrice,
}: {
  report: LiveRadarReport;
  source?: string;
  dossier: StockDossier;
  companyName?: string;
  shownPrice: number | null;
}) {
  const flowMissing = report.flow_verified !== true && (report.net_flow == null || report.net_flow === 0);
  const positive = !flowMissing && report.net_flow > 0;
  const negative = !flowMissing && report.net_flow < 0;
  const blocksMissing = report.block_trades == null || (report.block_trades === 0 && report.mfi == null && report.institutional_mfi == null);

  return (
    <>
      <DossierStrip dossier={dossier} price={shownPrice} companyName={companyName} />

      <div className="mt-2 space-y-2">
        {report.trap ? (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-100">
            {ar.liveRadarTrap}: {report.trap.label}
          </p>
        ) : null}

        <div className="flex flex-wrap items-stretch gap-1.5">
          <Metric
            label={ar.netFlow}
            value={flowMissing ? ar.missingFromSource : formatMoney(report.net_flow)}
            tone={positive ? "up" : negative ? "down" : "flat"}
          />
          <Metric label={ar.atr} value={priceText(report.atr)} />
          {report.bid != null || report.ask != null ? (
            <>
              <Metric label={ar.bid} value={priceText(report.bid)} />
              <Metric label={ar.ask} value={priceText(report.ask)} />
              <Metric label={ar.spread} value={priceText(report.spread)} />
            </>
          ) : null}
        </div>

        {report.exit && report.suggested_exit != null ? (
          <p className="text-sm font-semibold text-amber-200">
            {ar.exitPriceLabel}:{" "}
            <span dir="ltr" className="font-mono">
              {formatPrice(report.suggested_exit)}
            </span>
          </p>
        ) : null}

        <p className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-500">
          <span>
            {ar.buyPressure} {dashText(formatRatio(report.buy_ratio))}
          </span>
          <span>
            {ar.sellPressure} {dashText(formatRatio(report.sell_ratio))}
          </span>
          <span>
            MFI مؤسسي{" "}
            <span dir="ltr">
              {report.institutional_mfi != null || report.mfi != null
                ? `${Math.round(report.institutional_mfi ?? report.mfi ?? 0)}%`
                : ar.missingFromSource}
            </span>
          </span>
          <span>
            MFI أفراد{" "}
            <span dir="ltr">{report.retail_mfi != null ? `${Math.round(report.retail_mfi)}%` : ar.missingFromSource}</span>
          </span>
          <span>
            تضاعف الحجم{" "}
            <span dir="ltr">
              {report.volume_ratio != null ? `${report.volume_ratio.toFixed(2)}×` : ar.missingFromSource}
            </span>
          </span>
          <span>
            صفقات بلوك{" "}
            <span dir="ltr">{blocksMissing ? ar.missingFromSource : report.block_trades}</span>
          </span>
        </p>

        {report.bid_wall || report.ask_wall ? (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-500">
            {report.bid_wall ? (
              <span>
                جدار طلب{" "}
                <span dir="ltr">
                  {formatPrice(report.bid_wall.price)} × {Math.round(report.bid_wall.quantity).toLocaleString("en-US")}
                </span>
              </span>
            ) : null}
            {report.ask_wall ? (
              <span>
                جدار عرض{" "}
                <span dir="ltr">
                  {formatPrice(report.ask_wall.price)} × {Math.round(report.ask_wall.quantity).toLocaleString("en-US")}
                </span>
              </span>
            ) : null}
          </p>
        ) : null}

        {report.reasons.length ? (
          <ul className="space-y-0.5 text-[11px] leading-4 text-zinc-400">
            {report.reasons.slice(0, 2).map((reason) => (
              <li key={reason}>• {reason}</li>
            ))}
          </ul>
        ) : null}

        <p className="text-[10px] text-zinc-600">
          {report.session_label ? `${report.session_label} · ` : ""}
          {source === "cached" ? ar.liveRadarCached : ar.liveRadarSource}
        </p>
      </div>
    </>
  );
}

function shariahLabel(status: ComplianceStatusLabel | null): string {
  if (status === "PURE") return ar.dossierPure;
  if (status === "MIXED") return ar.dossierMixed;
  if (status === "PROHIBITED") return ar.dossierProhibited;
  return ar.dossierUnknown;
}

function shariahTone(status: ComplianceStatusLabel | null): string {
  if (status === "PURE") return "text-emerald-300";
  if (status === "PROHIBITED") return "text-rose-300";
  return "text-amber-200";
}

function DossierStrip({
  dossier,
  price,
  companyName,
}: {
  dossier: StockDossier;
  price: number | null;
  companyName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<ComplianceStatusLabel | null>(null);
  const status = dossier.shariah ?? chosen;
  const shariah = shariahLabel(status);
  const tone = shariahTone(status);
  const choices: ComplianceStatusLabel[] = ["PURE", "MIXED", "PROHIBITED"];
  const addClassification = (next: ComplianceStatusLabel) => {
    if (!saveUserShariah(dossier.symbol, next, companyName)) return;
    setChosen(next);
    setOpen(false);
  };
  const stance = valuationStance(price, dossier.fairValue);
  return (
    <section className="mt-2 rounded-lg border border-zinc-800 bg-zinc-950/40 px-2 py-1.5">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        {status ? (
          <DossierMetric label={ar.dossierShariah} value={shariah} valueClass={tone} />
        ) : (
          <div className="inline-flex max-w-full flex-wrap items-center gap-1 py-0.5">
            <p className="text-[11px] text-zinc-500">{ar.dossierShariah}</p>
            <button
              type="button"
              onClick={() => setOpen((value) => !value)}
              className="rounded-full border border-zinc-700 px-2 py-0.5 text-[11px] text-zinc-200 hover:border-sky-500 hover:text-sky-200"
            >
              {ar.dossierAddShariah}
            </button>
            {open
              ? choices.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    onClick={() => addClassification(choice)}
                    className="rounded-full border border-zinc-700 px-2 py-0.5 text-[11px] text-zinc-100 hover:border-emerald-500"
                  >
                    {shariahLabel(choice)}
                  </button>
                ))
              : null}
          </div>
        )}
        <DossierMetric label={ar.dossierPe} value={fixed(dossier.peRatio, 2)} state={dossier.peState} />
        <DossierMetric
          label={ar.dossierDebt}
          value={dossier.debtToMarket == null ? "" : `${(dossier.debtToMarket * 100).toFixed(1)}%`}
          state={dossier.debtState}
        />
        <DossierMetric
          label={ar.dossierYield}
          value={dossier.dividendYieldPct == null ? "" : `${fixed(dossier.dividendYieldPct, 2)}%`}
          state={dossier.yieldState}
        />
        <DossierMetric label={ar.dossierHealth} value={fixed(dossier.healthScore, 1)} state={dossier.healthState} />
        <DossierMetric label={ar.dossierLiquidity} value={fixed(dossier.liquidityScore, 1)} state={dossier.liquidityState} />
        <DossierMetric label={ar.dossierFair} value={dossier.fairValue == null ? "" : formatPrice(dossier.fairValue)} state={dossier.fairState} />
      </div>
      <ValuationBadge stance={stance} />
    </section>
  );
}

function ValuationBadge({ stance }: { stance: ReturnType<typeof valuationStance> }) {
  if (stance === "pending") {
    return <p className="mt-1 text-[10px] text-zinc-600">{ar.valuationPending}</p>;
  }
  const tone = stance === "over" ? "text-orange-200" : stance === "attractive" ? "text-emerald-200" : "text-zinc-400";
  const label = stance === "over" ? ar.valuationOver : stance === "attractive" ? ar.valuationAttractive : ar.valuationNear;
  return <p className={`mt-1 text-[11px] leading-4 ${tone}`}>{label}</p>;
}

function DossierMetric({
  label,
  value,
  state = "ready",
  valueClass,
}: {
  label: string;
  value: string;
  state?: FieldState;
  valueClass?: string;
}) {
  const missing = state !== "ready" || value === "" || value === "—";
  const shown = missing ? (state === "updating" ? ar.dossierUpdating : ar.dossierMissing) : value;
  return (
    <div className="inline-flex items-baseline gap-1 whitespace-nowrap py-0.5">
      <p className="text-[11px] text-zinc-500">{label}</p>
      <p
        dir={missing ? "rtl" : "ltr"}
        className={
          missing
            ? "text-[10px] font-normal leading-4 text-zinc-600"
            : `font-mono text-xs font-semibold text-zinc-100 ${valueClass ?? ""}`
        }
      >
        {shown}
      </p>
    </div>
  );
}

function useDossierFundamentals(symbol: string): { peRatio: number | null; dividendYieldPct: number | null; settled: boolean } {
  const [state, setState] = useState<{ peRatio: number | null; dividendYieldPct: number | null; settled: boolean }>({
    peRatio: null,
    dividendYieldPct: null,
    settled: false,
  });

  useEffect(() => {
    let alive = true;
    setState({ peRatio: null, dividendYieldPct: null, settled: false });
    companyRankFor(symbol)
      .then((rank) => {
        if (!alive) return;
        setState({
          peRatio: rank?.pe_ratio ?? null,
          dividendYieldPct: rank?.dividend_yield ?? null,
          settled: true,
        });
      })
      .catch(() => {
        if (alive) setState({ peRatio: null, dividendYieldPct: null, settled: true });
      });
    return () => {
      alive = false;
    };
  }, [symbol]);

  return state;
}

function fixed(value: number | null, digits: number): string {
  return value == null ? "—" : value.toFixed(digits);
}

function RegimePill({ regime }: { regime: TapeRegime }) {
  const copy = regimeCopy(regime);
  const tone =
    copy.tone === "up"
      ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
      : copy.tone === "down"
        ? "border-rose-400/40 bg-rose-500/15 text-rose-200"
        : "border-zinc-700 bg-zinc-900 text-zinc-400";
  return (
    <span className={`inline-flex rounded-full border px-3 py-1.5 text-xs font-semibold ${tone}`}>
      {copy.label}
    </span>
  );
}

function SignalPill({ report }: { report: LiveRadarReport }) {
  const kind: LiveRadarSignal = report.entry ? "entry" : report.exit ? "exit" : report.trap ? "trap" : "neutral";
  const label =
    kind === "entry"
      ? ar.entryBadge
      : kind === "exit"
        ? ar.exitBadge
        : kind === "trap"
          ? ar.liveRadarTrap
          : ar.liveRadarNeutral;
  const tone =
    kind === "entry"
      ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
      : kind === "exit"
        ? "border-amber-400/40 bg-amber-500/15 text-amber-200"
        : kind === "trap"
          ? "border-rose-400/40 bg-rose-500/15 text-rose-200"
          : "border-zinc-700 bg-zinc-900 text-zinc-400";
  return (
    <span className={`inline-flex rounded-full border px-3 py-1.5 text-xs font-semibold ${tone}`}>
      {label}
    </span>
  );
}

function Metric({
  label,
  value,
  tone = "flat",
}: {
  label: string;
  value: string;
  tone?: "up" | "down" | "flat";
}) {
  const color = tone === "up" ? "num-up" : tone === "down" ? "num-down" : "num-flat";
  return (
    <div className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-950/60 px-2 py-1.5 text-center">
      <p className="break-words text-[10px] leading-4 text-zinc-500">{label}</p>
      <p dir="ltr" className={`mt-0.5 break-words text-center text-xs leading-4 ${color}`}>
        {value || ar.dossierMissing}
      </p>
    </div>
  );
}

export default LiquidityRadarCard;
