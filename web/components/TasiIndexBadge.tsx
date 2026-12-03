"use client";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useTasiCorrection } from "@/hooks/useTasiCorrection";
import { useTasiIndex } from "@/hooks/useTasiIndex";
import { ar } from "@/lib/ar";
import { formatPercent } from "@/lib/liquidity";
import { toneFromChange } from "@/lib/market-tone";
import { anchorIndexLevel, correctionLamp, type TasiCorrectionState } from "@/lib/tasiCorrection";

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

export function TasiIndexBadge() {
  const { quote } = useTasiIndex();
  const { isConnected } = useConnectionGuard();
  const correction = useTasiCorrection(isConnected);
  const lamp = correctionLamp(correction?.state);
  const tone = toneFromChange(quote.change ?? quote.changePercent);
  const state = correction?.state ?? null;
  const stateLabel = state ? LAMP_LABEL[state] : "";
  const numberTone =
    tone === "up" ? "text-emerald-300" : tone === "down" ? "text-rose-300" : "text-zinc-200";
  const shell =
    lamp === "danger"
      ? "border-rose-500/80 bg-rose-950/70 text-rose-50"
      : lamp === "warn"
        ? "border-amber-500/80 bg-amber-950/60 text-amber-50"
        : "border-zinc-700 bg-zinc-950 text-zinc-100";
  const reasons = correction?.reasons?.filter(Boolean).join(" · ") ?? "";
  const level = anchorIndexLevel(correction?.level, correction?.value, quote.value);
  const levelHigh = anchorIndexLevel(correction?.level_high, correction?.value, quote.value);
  const levelText = formatIndexLevel(level);
  const highText = formatIndexLevel(levelHigh);
  const phrase =
    state === "approach" ? ar.tasiLampApproach : state === "rebound" ? ar.tasiLampReboundAt : stateLabel;
  const reading =
    quote.value == null
      ? "—"
      : quote.value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const regime =
    state === "range" && levelText && highText ? (
      <>
        {phrase} {ar.tasiLampBetween}{" "}
        <span dir="ltr" className="font-mono tabular-nums">
          {levelText}
        </span>{" "}
        {ar.tasiLampAnd}{" "}
        <span dir="ltr" className="font-mono tabular-nums">
          {highText}
        </span>
      </>
    ) : levelText ? (
      <>
        {phrase} {ar.tasiLampAt}{" "}
        <span dir="ltr" className="font-mono tabular-nums">
          {levelText}
        </span>
      </>
    ) : (
      phrase
    );

  const alertLabel = phrase
    ? `${phrase}${
        state === "range" && levelText && highText
          ? ` ${ar.tasiLampBetween} ${levelText} ${ar.tasiLampAnd} ${highText}`
          : levelText
            ? ` ${ar.tasiLampAt} ${levelText}`
            : ""
      }`
    : ar.correctionTitle;

  return (
    <div
      className="mx-auto flex w-fit max-w-full min-w-0 flex-col items-stretch gap-2 md:flex-row md:flex-nowrap md:items-stretch md:justify-center"
      data-tasi-lamp={lamp}
    >
      <div
        data-index-cell
        className="flex w-full min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-2xl border border-zinc-700 bg-zinc-950 px-4 py-2.5 text-zinc-100 md:w-auto"
        title={ar.tasiIndexHint}
        aria-label={`${ar.tasiIndex} ${reading} ${signedPoints(quote.change)} ${formatPercent(quote.changePercent, 2)}`}
      >
        <span className="text-xs font-black tracking-wide">{ar.tasiIndex}</span>
        <span className={`font-mono text-sm font-bold ${numberTone}`} dir="ltr">
          {reading}
        </span>
        <span className={`font-mono text-[11px] ${numberTone}`} dir="ltr">
          {signedPoints(quote.change)}
          <span className="ms-1">{formatPercent(quote.changePercent, 2)}</span>
        </span>
      </div>
      <div
        data-alert-cell
        className={`flex w-full min-w-0 items-center justify-center gap-2 rounded-2xl border px-4 py-2.5 text-center md:w-auto md:max-w-xl ${shell}`}
        title={reasons ? `${ar.correctionTitle} — ${alertLabel}: ${reasons}` : alertLabel}
        aria-label={`${ar.correctionTitle} ${alertLabel}`}
      >
        <CorrectionLed lamp={lamp} />
        <p className="min-w-0 break-words text-sm font-bold leading-relaxed">
          <span className="mb-0.5 block text-[11px] font-black tracking-wide">{ar.correctionTitle}</span>
          {phrase ? regime : "—"}
        </p>
      </div>
    </div>
  );
}

function formatIndexLevel(value: number | null): string {
  if (value == null) return "";
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function CorrectionLed({ lamp }: { lamp: ReturnType<typeof correctionLamp> }) {
  if (lamp === "danger" || lamp === "warn") {
    const color = lamp === "danger" ? "bg-rose-500" : "bg-amber-500";
    const glow =
      lamp === "danger"
        ? "shadow-[0_0_12px_3px_rgba(244,63,94,0.95)]"
        : "shadow-[0_0_12px_3px_rgba(245,158,11,0.95)]";
    return (
      <span className="relative inline-flex h-3.5 w-3.5 shrink-0" aria-hidden="true">
        <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${color}`} />
        <span className={`relative inline-flex h-3.5 w-3.5 animate-pulse rounded-full ${color} ${glow}`} />
      </span>
    );
  }
  if (lamp === "calm") {
    return <span className="inline-flex h-3.5 w-3.5 shrink-0 rounded-full bg-emerald-400" aria-hidden="true" />;
  }
  if (lamp === "soft") {
    return <span className="inline-flex h-3.5 w-3.5 shrink-0 rounded-full bg-rose-400" aria-hidden="true" />;
  }
  if (lamp === "settle") {
    return <span className="inline-flex h-3.5 w-3.5 shrink-0 rounded-full bg-amber-400" aria-hidden="true" />;
  }
  return <span className="inline-flex h-3.5 w-3.5 shrink-0 rounded-full bg-zinc-600" aria-hidden="true" />;
}

function signedPoints(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
