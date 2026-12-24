"use client";

import { useEffect, useRef, useState } from "react";

import { headerCellClass } from "@/components/HeaderCell";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useTasiCorrection } from "@/hooks/useTasiCorrection";
import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useTasiIndex } from "@/hooks/useTasiIndex";
import { apiFetch } from "@/lib/api";
import { ar } from "@/lib/ar";
import { formatPercent } from "@/lib/liquidity";
import { formatLiquidityAmount, loadDisplayedLiquidity, marketLiquidityLabel } from "@/lib/marketLiquidity";
import { signedClass } from "@/lib/market-tone";
import type { ShariahFilter } from "@/lib/shariah";
import {
  earlyIndexWarning,
  formatIndexPoints,
  holdEarlyWarning,
  holdIndexStructure,
  indexPathLevels,
  indexQuoteStale,
  indexStructureReading,
  type EarlyIndexWarning,
  type IndexPathLevels,
  type IndexStructure,
} from "@/lib/indexStructure";
import { isTasiTradingHours, tasiQuoteIsLive } from "@/lib/tasiQuoteSource";
import { anchorIndexLevel, correctionLamp, indexAlertState, type TasiCorrectionState } from "@/lib/tasiCorrection";
import { indexSwingScenario, rsiNote } from "@/lib/wadaaniStructure";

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

export function TasiIndexBadge({ shariahFilter = "all" }: { shariahFilter?: ShariahFilter }) {
  const { quote, source } = useTasiIndex();
  const bridge = useLiveFeedQuotes();
  const quoteDelayed = isTasiTradingHours() && !tasiQuoteIsLive(source) && !bridge.live;
  const { isConnected } = useConnectionGuard();
  const liquidity = useMarketLiquidity(shariahFilter, isConnected);
  const correction = useTasiCorrection(isConnected);
  const rawState = correction?.state ?? null;
  const state = indexAlertState(rawState, correction?.level, quote.value, quote.changePercent ?? quote.change);
  const stateLabel = state ? LAMP_LABEL[state] : "";
  const numberTone = signedClass(quote.change ?? quote.changePercent);
  const reasons = correction?.reasons?.filter(Boolean).join(" · ") ?? "";
  const level = anchorIndexLevel(correction?.level, quote.value, quote.value);
  const levelHigh = anchorIndexLevel(correction?.level_high, quote.value, quote.value);
  const levelText = formatIndexLevel(level);
  const highText = formatIndexLevel(levelHigh);
  const passedLevel =
    state === "continue_down" && level != null && quote.value != null && level > quote.value * (1 + 0.0015);
  const reading =
    quote.value == null
      ? "—"
      : quote.value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const structure = indexStructureReading({
    live: quote.value,
    change: quote.change ?? quote.changePercent,
    support: correction?.strong_support,
    resistance: correction?.strong_resistance,
    state,
  });
  const early = earlyIndexWarning({
    live: quote.value,
    change: quote.change ?? quote.changePercent,
    support: correction?.strong_support,
    resistance: correction?.strong_resistance,
    state,
    citedLevel: level,
  });
  const stale = indexQuoteStale(quote.marketTime);
  const [heldStructure, setHeldStructure] = useState<{
    published: IndexStructure | null;
    pendingKey: string | null;
    votes: number;
  }>({ published: null, pendingKey: null, votes: 0 });
  const structureToken = structure ? `${structure.side}:${structure.note}:${structure.level}:${structure.points}` : "";
  const structureRef = useRef(structure);
  structureRef.current = structure;
  useEffect(() => {
    if (stale) return;
    setHeldStructure((current) => holdIndexStructure(current.published, current.pendingKey, current.votes, structureRef.current));
  }, [stale, structureToken]);
  const shownStructure = stale ? heldStructure.published : holdIndexStructure(heldStructure.published, heldStructure.pendingKey, heldStructure.votes, structure).published;
  const [heldEarly, setHeldEarly] = useState<{
    published: EarlyIndexWarning | null;
    pendingKey: string | null;
    votes: number;
  }>({ published: null, pendingKey: null, votes: 0 });
  const earlyToken = early ? `${early.kind}:${early.level}:${early.points}` : "";
  const earlyRef = useRef(early);
  earlyRef.current = early;
  useEffect(() => {
    if (stale) return;
    setHeldEarly((current) => holdEarlyWarning(current.published, current.pendingKey, current.votes, earlyRef.current));
  }, [stale, earlyToken]);
  const shownEarly = stale ? heldEarly.published : holdEarlyWarning(heldEarly.published, heldEarly.pendingKey, heldEarly.votes, early).published;
  const shownPath = indexPathLevels({
    live: quote.value,
    change: quote.change ?? quote.changePercent,
    support: correction?.strong_support,
    resistance: correction?.strong_resistance,
  });
  const reboundAlert = state === "rebound" || state === "continue_up" || shownEarly?.kind === "pre_rebound";
  const resistanceLevel = shownStructure?.side === "up" ? shownStructure.level : finiteLevel(correction?.strong_resistance);
  const showResistance = reboundAlert && resistanceLevel != null;
  const lamp = shownEarly ? "warn" : correctionLamp(state);
  const phraseTone = lamp === "danger" ? "text-rose-200" : lamp === "warn" ? "text-amber-100" : "text-zinc-100";
  const earlyPhrase = shownEarly?.kind === "pre_rebound" ? "ارتداد مبكر" : "هبوط مبكر";
  const phrase = shownEarly
    ? earlyPhrase
    : state === "approach"
      ? ar.tasiLampApproach
      : state === "rebound"
        ? ar.tasiLampReboundAt
        : stateLabel;
  const citeLevel = Boolean(levelText) && !shownEarly && !passedLevel;
  const regime =
    shownEarly ? (
      <>
        {earlyPhrase} {"متبقٍ"}{" "}
        <span dir="ltr" className="font-mono tabular-nums">
          {formatIndexPoints(shownEarly.points)}
        </span>{" "}
        {"نقطة"}
      </>
    ) : state === "range" && levelText && highText ? (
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
    ) : citeLevel ? (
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
    ? shownEarly
      ? `${phrase} متبقٍ ${formatIndexPoints(shownEarly.points)} نقطة`
      : `${phrase}${
          state === "range" && levelText && highText
            ? ` ${ar.tasiLampBetween} ${levelText} ${ar.tasiLampAnd} ${highText}`
            : citeLevel
              ? ` ${ar.tasiLampAt} ${levelText}`
              : ""
        }`
    : ar.indexAlertTitle;

  return (
    <>
      <div className="flex min-w-0 flex-col gap-1">
        <div
          data-index-cell
          data-header-frame="index"
          className={headerCellClass({ className: "min-w-0 overflow-x-hidden" })}
          title={quote.marketTime ? `${ar.tasiIndexHint} · ${ar.quoteAsOf} ${formatQuoteTime(quote.marketTime)}` : ar.tasiIndexHint}
          aria-label={`${ar.tasiIndex} ${reading} ${signedPoints(quote.change)} ${formatPercent(quote.changePercent, 2)}`}
        >
          <div className="flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
            <span className="text-xs font-black tracking-wide">{ar.tasiIndex}</span>
            <span className={`font-mono text-sm font-bold ${numberTone}`} dir="ltr">
              {reading}
            </span>
            <span className={`font-mono text-[11px] ${numberTone}`} dir="ltr">
              {signedPoints(quote.change)}
              <span className="ms-1">{formatPercent(quote.changePercent, 2)}</span>
            </span>
          </div>
          {quoteDelayed ? (
            <p data-tasi-stale className="max-w-full break-words text-[10px] font-bold leading-tight text-amber-200">
              {ar.quoteStale}
            </p>
          ) : null}
        </div>
        <LiquidityTotal total={liquidity} />
      </div>
      <div
        data-alert-cell
        data-header-frame="alert"
        data-tasi-lamp={lamp}
        data-early={shownEarly?.kind ?? ""}
        className={headerCellClass({ className: "min-w-0 overflow-hidden px-2" })}
        title={[ar.indexAlertTitle, alertLabel, showResistance && resistanceLevel != null ? `نقطة المقاومة القوية ${formatIndexPoints(resistanceLevel)}` : "", pathLabel(shownPath), reasons].filter(Boolean).join(" — ")}
        aria-label={[ar.indexAlertTitle, alertLabel, showResistance && resistanceLevel != null ? `نقطة المقاومة القوية ${formatIndexPoints(resistanceLevel)}` : "", pathLabel(shownPath)].filter(Boolean).join(" ")}
      >
        <CorrectionLed lamp={lamp} />
        <div className="flex min-w-0 flex-col items-center justify-center gap-0.5">
          <span className="max-w-full text-[10px] font-black leading-none tracking-wide">{ar.indexAlertTitle}</span>
          <p className={`max-w-full text-balance text-[11px] font-bold leading-tight ${phraseTone}`}>{phrase ? regime : "—"}</p>
          {shownStructure && !(showResistance && shownStructure.side === "up") ? <StructureLine row={shownStructure} /> : null}
          {showResistance && resistanceLevel != null ? <ResistanceLine level={resistanceLevel} /> : null}
          <PathLine path={shownPath} />
          <ScenarioLine live={quote.value} />
        </div>
      </div>
    </>
  );
}

function ScenarioLine({ live }: { live: number | null }) {
  const scenario = indexSwingScenario(live);
  if (!scenario) return null;
  return (
    <p data-index-scenario className="max-w-full text-balance break-words text-[10px] font-bold leading-tight text-amber-100">
      {scenario.label}
      <span className="mt-0.5 block font-semibold text-zinc-300">{rsiNote(null)}</span>
    </p>
  );
}

function pathLabel(path: IndexPathLevels): string {
  return path.rebound != null ? `الارتداد المتوقع عند ${formatIndexPoints(path.rebound)}` : "";
}

function PathLine({ path }: { path: IndexPathLevels }) {
  if (path.rebound == null) return null;
  return (
    <p data-index-path className="max-w-full text-balance break-words text-[10px] font-bold leading-tight text-zinc-200">
      <span data-index-rebound>
        الارتداد المتوقع عند{" "}
        <span dir="ltr" className="whitespace-nowrap font-mono tabular-nums">
          {formatIndexPoints(path.rebound)}
        </span>
      </span>
    </p>
  );
}

function ResistanceLine({ level }: { level: number }) {
  return (
    <p data-index-resistance className="max-w-full overflow-hidden text-balance break-words text-[10px] font-bold leading-tight text-zinc-100">
      نقطة المقاومة القوية{" "}
      <span dir="ltr" className="whitespace-nowrap font-mono tabular-nums">
        {formatIndexPoints(level)}
      </span>
    </p>
  );
}

function LiquidityTotal({ total }: { total: number | null }) {
  const parts = total == null ? null : formatLiquidityAmount(total);
  const label = total == null ? "" : marketLiquidityLabel(total, new Date());
  const tone = label === "إيجابي" ? "num-up" : label === "سلبي" ? "num-down" : "text-zinc-200";
  return (
    <div
      data-market-liquidity
      dir="rtl"
      className="flex w-full min-w-0 max-w-full flex-wrap items-center justify-center gap-x-1 overflow-x-hidden rounded-xl border border-zinc-800/80 bg-tape-panel/90 px-2 py-1 text-center"
    >
      <span className="text-[10px] font-black text-zinc-300">إجمالي السيولة</span>
      {parts ? (
        <>
          <span dir="ltr" className={`font-mono text-[12px] font-bold tabular-nums ${tone}`}>
            {parts.amount}
          </span>
          <span className={`text-[10px] font-bold ${tone}`}>{parts.unit}</span>
        </>
      ) : (
        <span className="font-mono text-[12px] font-bold text-zinc-200">—</span>
      )}
      {label ? <span className={`text-[10px] font-bold ${tone}`}>{label}</span> : null}
    </div>
  );
}

function useMarketLiquidity(_filter: ShariahFilter, enabled: boolean): number | null {
  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) {
      setTotal(null);
      return;
    }
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const response = await apiFetch("/api/v1/tickchart/market", { timeoutMs: 20_000 });
        const payload = response.ok ? await response.json().catch(() => null) : null;
        const total = await loadDisplayedLiquidity(payload);
        if (alive && total > 0) setTotal(total);
      } catch {
        /* the last total stays until the next print */
      } finally {
        if (alive) timer = window.setTimeout(pull, 20_000);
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

function finiteLevel(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || !(value > 0)) return null;
  return value;
}

function StructureLine({ row }: { row: IndexStructure }) {
  const title = row.side === "down" ? "نقطة الدعم القوية" : "نقطة المقاومة القوية";
  const note = row.note === "profit" ? "جني أرباح" : row.note === "correction" ? "تصحيح" : row.note === "breakout" ? "اختراق" : "";
  const noteTone = row.note === "correction" ? "text-rose-300" : row.note === "room" ? "text-sky-200" : "text-emerald-300";
  return (
    <p data-index-structure className="max-w-full text-balance text-[10px] font-bold leading-tight text-zinc-200">
      {title}{" "}
      <span dir="ltr" className="font-mono tabular-nums">
        {formatIndexPoints(row.level)}
      </span>
      {" · "}
      <span dir="ltr" className="font-mono tabular-nums">
        {formatIndexPoints(row.points)}
      </span>
      {" نقطة"}
      {note ? (
        <>
          {" · "}
          <span className={noteTone}>{note}</span>
        </>
      ) : null}
    </p>
  );
}

function formatQuoteTime(value: string): string {
  const moment = new Date(value);
  if (Number.isNaN(moment.getTime())) return "";
  return moment.toLocaleString("en-GB", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    day: "2-digit",
    month: "2-digit",
  });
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
