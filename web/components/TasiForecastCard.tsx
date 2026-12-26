"use client";

import { useState } from "react";

import { cautionGauge, FORECAST_INSUFFICIENT, nearCycleReference, type CautionBand, type ForecastCoverage, type ForecastDirection, type ForecastStance, type TasiForecast } from "@/lib/tasiForecast";
import { tasiHistorySourceLabel } from "@/lib/tasiHistory";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useTasiChannel } from "@/hooks/useTasiChannel";
import { useTasiCorrection } from "@/hooks/useTasiCorrection";
import { useTasiForecast } from "@/hooks/useTasiForecast";
import { useTasiIndex } from "@/hooks/useTasiIndex";
import { ar } from "@/lib/ar";
import { formatIndexPoints } from "@/lib/indexStructure";
import type { ShariahFilter } from "@/lib/shariah";
import { channelTooltip, clearChannelOverride, sourceTag, writeChannelOverride, type ChannelReading } from "@/lib/tasiChannel";
import { refreshTickChartLive } from "@/lib/tickchartStatus";
import {
  TASI_QUOTE_LABEL,
  formatTasiQuoteAge,
  formatTasiQuoteStamp,
  tasiQuoteAgeMs,
  tasiQuoteIsLive,
} from "@/lib/tasiQuoteSource";

const HIGH_ALERT = "تخفيف حجم الصفقات، وتجنّب مطاردة الحركة، وانتظار إشارات ارتداد مؤكدة قبل الدخول.";

export function TasiForecastCard({
  shariahFilter = "all",
  enabled = true,
}: {
  shariahFilter?: ShariahFilter;
  enabled?: boolean;
}) {
  const { isConnected } = useConnectionGuard();
  const { forecast, liquidity, error, loading } = useTasiForecast(enabled, shariahFilter);
  const correction = useTasiCorrection(enabled && isConnected);
  const index = useTasiIndex();
  const feed = useLiveFeedQuotes();
  const channel = useTasiChannel(enabled && isConnected, index.quote.value, {
    liquidity,
    advances: feed.tasi?.advances ?? null,
    declines: feed.tasi?.declines ?? null,
  });
  const [retrying, setRetrying] = useState(false);
  const [supportDraft, setSupportDraft] = useState("");
  const [resistanceDraft, setResistanceDraft] = useState("");
  const gauge = cautionGauge({
    extension: forecast?.extension ?? null,
    position: forecast?.position ?? null,
    liquidityRatio: forecast?.liquidityRatio ?? null,
    sessionLiquidity: liquidity,
  });

  return (
    <section
      data-tasi-forecast
      className="min-w-0 max-w-full touch-pan-y overflow-x-hidden rounded-2xl border border-sky-500/20 bg-tape-panel/90 p-4 text-center text-zinc-100 shadow-glow sm:p-6"
    >
      <div className="mb-4 border-b border-zinc-800 pb-4">
        <h2 className="text-xl font-bold text-zinc-50">{ar.forecastTitle}</h2>
        <p className="mx-auto mt-1 max-w-3xl text-xs leading-relaxed text-zinc-400">{ar.forecastHint}</p>
        <QuoteProvenance
          source={index.source}
          feed={index.feed}
          marketTime={index.quote.marketTime}
          retrying={retrying}
          onRetry={async () => {
            setRetrying(true);
            try {
              await refreshTickChartLive();
            } catch {
              /* the next poll still reads the index stamp */
            } finally {
              setRetrying(false);
            }
          }}
        />
      </div>
      <CautionMeter level={gauge.level} band={gauge.band} reasons={gauge.reasons} />
      {channel.reading ? (
        <ChannelPanel
          reading={channel.reading}
          supportDraft={supportDraft}
          resistanceDraft={resistanceDraft}
          onSupportDraft={setSupportDraft}
          onResistanceDraft={setResistanceDraft}
          onApply={() => {
            const support = Number(supportDraft);
            const resistance = Number(resistanceDraft);
            const next = {
              support: Number.isFinite(support) && support > 0 ? support : channel.override.support,
              resistance: Number.isFinite(resistance) && resistance > 0 ? resistance : channel.override.resistance,
            };
            writeChannelOverride(next);
            channel.setOverride(next);
          }}
          onReset={() => {
            clearChannelOverride();
            channel.setOverride({ support: null, resistance: null });
            setSupportDraft("");
            setResistanceDraft("");
          }}
        />
      ) : null}
      {gauge.band === "high" ? (
        <p
          role="status"
          data-caution-alert
          className="mx-auto mt-3 max-w-3xl overflow-hidden break-words rounded-xl border border-rose-400/50 bg-rose-500/15 px-3 py-3 text-sm font-bold leading-relaxed text-rose-100"
        >
          {HIGH_ALERT}
        </p>
      ) : null}
      {error && !forecast ? (
        <p className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</p>
      ) : loading && !forecast ? (
        <p className="mt-4 text-sm text-zinc-500">{ar.forecastLoading}</p>
      ) : forecast ? (
        <ForecastGrid
          forecast={forecast}
          nearUpside={
            nearCycleReference(correction?.strong_resistance, forecast.last, "above") ??
            nearCycleReference(channel.reading?.resistance, forecast.last, "above") ??
            channel.reading?.resistance ??
            null
          }
          nearSupport={
            nearCycleReference(correction?.strong_support, forecast.last, "below") ??
            nearCycleReference(channel.reading?.support, forecast.last, "below") ??
            channel.reading?.support ??
            null
          }
        />
      ) : null}
    </section>
  );
}

function QuoteProvenance({
  source,
  feed,
  marketTime,
  retrying,
  onRetry,
}: {
  source: ReturnType<typeof useTasiIndex>["source"];
  feed: ReturnType<typeof useTasiIndex>["feed"];
  marketTime: string | null;
  retrying: boolean;
  onRetry: () => Promise<void>;
}) {
  const live = tasiQuoteIsLive(source);
  const tone = live ? "text-emerald-300" : "text-amber-200";
  const age = formatTasiQuoteAge(tasiQuoteAgeMs(marketTime));
  const label = live && feed === "tickerchart-web" ? "مباشر · تيكرتشارت ويب" : TASI_QUOTE_LABEL[source];
  return (
    <div
      data-tasi-provenance
      dir="rtl"
      className="mx-auto mt-3 flex w-full min-w-0 max-w-3xl flex-wrap items-center justify-center gap-x-2 gap-y-1 overflow-x-hidden text-[11px] leading-5"
    >
      <span className="font-bold text-zinc-400">{ar.forecastSource}</span>
      <span data-tasi-source={source} className={`font-black ${tone}`}>
        {label}
      </span>
      <span className="font-mono text-zinc-300" dir="ltr">
        {formatTasiQuoteStamp(marketTime)}
      </span>
      <span className="text-zinc-500">
        {ar.forecastSourceAge} {age}
      </span>
      {live ? null : (
        <button
          type="button"
          onClick={() => void onRetry()}
          disabled={retrying}
          className="inline-flex min-h-8 max-w-full items-center justify-center whitespace-normal rounded-lg border border-sky-500/40 bg-sky-500/10 px-2 text-[11px] font-semibold text-sky-200 disabled:opacity-50"
        >
          {retrying ? ar.liveTicksUpdating : ar.forecastSourceRetry}
        </button>
      )}
    </div>
  );
}

function ChannelPanel({
  reading,
  supportDraft,
  resistanceDraft,
  onSupportDraft,
  onResistanceDraft,
  onApply,
  onReset,
}: {
  reading: ChannelReading;
  supportDraft: string;
  resistanceDraft: string;
  onSupportDraft: (value: string) => void;
  onResistanceDraft: (value: string) => void;
  onApply: () => void;
  onReset: () => void;
}) {
  const tone =
    reading.regime === "support_break" ? "text-rose-200" : reading.regime === "breakout" ? "text-emerald-300" : "text-amber-100";
  return (
    <div
      data-tasi-channel
      title={channelTooltip(reading)}
      className="mx-auto mt-4 w-full min-w-0 max-w-3xl rounded-xl border border-zinc-800 px-3 py-3 text-right"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-black text-zinc-100">{ar.forecastChannelRegime}</span>
        <span className={`text-sm font-black ${tone}`}>{reading.label}</span>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
        <p>
          {ar.forecastChannelSupport}{" "}
          <span className="font-mono tabular-nums" dir="ltr">
            {formatIndexPoints(reading.support)}
          </span>{" "}
          <span className="text-zinc-500">({sourceTag(reading.supportSource)})</span>
        </p>
        <p>
          {ar.forecastChannelResistance}{" "}
          <span className="font-mono tabular-nums" dir="ltr">
            {formatIndexPoints(reading.resistance)}
          </span>{" "}
          <span className="text-zinc-500">({sourceTag(reading.resistanceSource)})</span>
        </p>
      </div>
      {reading.note ? <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">{reading.note}</p> : null}
      <p className="mt-2 text-[11px] text-zinc-500">{ar.forecastChannelHint}</p>
      <div className="mt-2 flex flex-wrap items-end justify-center gap-2">
        <label className="text-[11px] text-zinc-400">
          {ar.forecastChannelSupport}
          <input
            dir="ltr"
            inputMode="decimal"
            value={supportDraft}
            placeholder={String(reading.autoSupport)}
            onChange={(event) => onSupportDraft(event.target.value)}
            className="mt-1 block w-28 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-xs text-zinc-100"
          />
        </label>
        <label className="text-[11px] text-zinc-400">
          {ar.forecastChannelResistance}
          <input
            dir="ltr"
            inputMode="decimal"
            value={resistanceDraft}
            placeholder={String(reading.autoResistance)}
            onChange={(event) => onResistanceDraft(event.target.value)}
            className="mt-1 block w-28 rounded-lg border border-zinc-700 bg-zinc-900 px-2 py-1 font-mono text-xs text-zinc-100"
          />
        </label>
        <button
          type="button"
          onClick={onApply}
          className="rounded-lg border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-200"
        >
          {ar.forecastChannelApply}
        </button>
        <button
          type="button"
          onClick={onReset}
          className="rounded-lg border border-zinc-700 px-2 py-1 text-[11px] font-semibold text-zinc-300"
        >
          {ar.forecastChannelReset}
        </button>
      </div>
    </div>
  );
}

function CautionMeter({ level, band, reasons }: { level: number; band: CautionBand; reasons: string[] }) {
  const label = band === "high" ? ar.forecastCautionHigh : band === "mid" ? ar.forecastCautionMid : ar.forecastCautionLow;
  const tone = band === "high" ? "bg-rose-500" : band === "mid" ? "bg-amber-400" : "bg-emerald-500";
  const text = band === "high" ? "text-rose-200" : band === "mid" ? "text-amber-200" : "text-emerald-300";
  return (
    <div data-caution-gauge data-caution-band={band} className="mx-auto w-full min-w-0 max-w-xl overflow-hidden">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-black text-zinc-100">{ar.forecastCaution}</span>
        <span className={`text-sm font-black ${text}`}>{label}</span>
      </div>
      <div
        className="h-3 w-full overflow-hidden rounded-full bg-zinc-800"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={level}
        aria-label={`${ar.forecastCaution} ${label}`}
      >
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${level}%` }} />
      </div>
      <p className="mt-2 break-words text-xs leading-relaxed text-zinc-400">
        {reasons.length ? reasons.join(" · ") : ar.forecastCautionCalm}
      </p>
    </div>
  );
}

function ForecastGrid({
  forecast,
  nearUpside,
  nearSupport,
}: {
  forecast: TasiForecast;
  nearUpside: number | null;
  nearSupport: number | null;
}) {
  return (
    <div className="mt-4 grid w-full min-w-0 grid-cols-2 gap-2 sm:grid-cols-3">
      <Cell label={ar.forecastDirection} value={directionLabel(forecast.direction)} tone={directionTone(forecast.direction)} />
      <Cell label={ar.forecastStance} value={stanceLabel(forecast.stance)} tone={stanceTone(forecast.stance)} />
      <Cell label={ar.forecastCycle} value={forecast.position == null ? "—" : `${Math.round(forecast.position * 100)}%`} />
      <Cell label={ar.forecastMomentum} value={signedPercent(forecast.momentum)} tone={signedTone(forecast.momentum)} />
      <Cell mark="near-upside" label={ar.forecastUpsideNear} value={points(nearUpside)} tone="text-emerald-300" />
      <Cell
        mark="cycle-upside"
        label={ar.forecastUpside}
        value={forecast.coverage === "decade" ? points(forecast.upside) : FORECAST_INSUFFICIENT}
        tone="text-emerald-300"
      />
      <Cell label={ar.forecastCautionLevel} value={points(forecast.cautionLevel)} tone="text-rose-200" />
      <Cell mark="near-support" label={ar.forecastSupportNear} value={points(nearSupport)} />
      <Cell
        mark="cycle-support"
        label={ar.forecastSupport}
        value={forecast.coverage === "decade" ? points(forecast.support) : FORECAST_INSUFFICIENT}
      />
      <Cell label={ar.forecastCoverage} value={coverageLabel(forecast.coverage)} />
      <Cell label={ar.forecastLast} value={points(forecast.last)} />
      <p className="col-span-2 mt-1 text-[11px] text-zinc-500 sm:col-span-3">
        {forecast.cached ? `${ar.forecastSnapshot} · ` : ""}
        {forecast.sessionDate ? `جلسة ${forecast.sessionDate}` : ""}
        {forecast.sessionDate && forecast.source ? " · " : ""}
        {forecast.source ? tasiHistorySourceLabel(forecast.source) : ""}
      </p>
    </div>
  );
}

function Cell({ label, value, tone = "text-zinc-100", mark }: { label: string; value: string; tone?: string; mark?: string }) {
  return (
    <div data-forecast-level={mark} className="min-w-0 overflow-hidden rounded-xl border border-zinc-800 px-2 py-2">
      <p className="break-words text-[10px] font-bold text-zinc-500">{label}</p>
      <p dir="ltr" className={`mt-1 break-words font-mono text-sm font-black tabular-nums ${tone}`}>
        {value}
      </p>
    </div>
  );
}

function directionLabel(direction: ForecastDirection): string {
  if (direction === "up") return ar.forecastUp;
  if (direction === "down") return ar.forecastDown;
  return ar.forecastFlat;
}

function stanceLabel(stance: ForecastStance): string {
  if (stance === "opportunity") return ar.forecastOpportunity;
  if (stance === "caution") return ar.forecastCautionStance;
  return ar.forecastBalance;
}

function coverageLabel(coverage: ForecastCoverage): string {
  if (coverage === "decade") return ar.forecastDecade;
  if (coverage === "partial") return ar.forecastPartial;
  return ar.forecastNone;
}

function directionTone(direction: ForecastDirection): string {
  if (direction === "up") return "text-emerald-300";
  if (direction === "down") return "text-rose-300";
  return "text-zinc-200";
}

function stanceTone(stance: ForecastStance): string {
  if (stance === "opportunity") return "text-emerald-300";
  if (stance === "caution") return "text-rose-300";
  return "text-zinc-200";
}

function signedTone(value: number | null): string {
  if (value == null || value === 0) return "text-zinc-200";
  return value > 0 ? "text-emerald-300" : "text-rose-300";
}

function signedPercent(value: number | null): string {
  if (value == null) return "—";
  const percent = value * 100;
  const text = `${Math.abs(percent).toFixed(1)}%`;
  return percent > 0 ? `+${text}` : percent < 0 ? `-${text}` : text;
}

function points(value: number | null): string {
  return value == null ? "—" : formatIndexPoints(value);
}
