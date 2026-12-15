"use client";

import { useEffect, useRef, useState } from "react";

import { headerCellClass } from "@/components/HeaderCell";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useTasiCorrection } from "@/hooks/useTasiCorrection";
import { useTasiIndex } from "@/hooks/useTasiIndex";
import { ar } from "@/lib/ar";
import { formatPercent } from "@/lib/liquidity";
import { signedClass } from "@/lib/market-tone";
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
import { anchorIndexLevel, correctionLamp, indexAlertState, type TasiCorrectionState } from "@/lib/tasiCorrection";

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
  const path = indexPathLevels({
    live: quote.value,
    change: quote.change ?? quote.changePercent,
    support: correction?.strong_support,
    resistance: correction?.strong_resistance,
  });
  const pathToken = `${path.rebound ?? ""}:${path.continuation ?? ""}`;
  const pathRef = useRef(path);
  pathRef.current = path;
  const [heldPath, setHeldPath] = useState<IndexPathLevels>(path);
  useEffect(() => {
    if (stale) return;
    setHeldPath(pathRef.current);
  }, [stale, pathToken]);
  const shownPath = stale ? heldPath : path;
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
      <div
        data-index-cell
        data-header-frame="index"
        className={headerCellClass()}
        title={quote.marketTime ? `${ar.tasiIndexHint} · ${ar.quoteAsOf} ${formatQuoteTime(quote.marketTime)}` : ar.tasiIndexHint}
        aria-label={`${ar.tasiIndex} ${reading} ${signedPoints(quote.change)} ${formatPercent(quote.changePercent, 2)}`}
      >
        <div className="flex flex-nowrap items-center justify-center gap-2 whitespace-nowrap">
          <span className="text-xs font-black tracking-wide">{ar.tasiIndex}</span>
          <span className={`font-mono text-sm font-bold ${numberTone}`} dir="ltr">
            {reading}
          </span>
          <span className={`font-mono text-[11px] ${numberTone}`} dir="ltr">
            {signedPoints(quote.change)}
            <span className="ms-1">{formatPercent(quote.changePercent, 2)}</span>
          </span>
        </div>
      </div>
      <div
        data-alert-cell
        data-header-frame="alert"
        data-tasi-lamp={lamp}
        data-early={shownEarly?.kind ?? ""}
        className={headerCellClass({ className: "min-w-0 overflow-hidden px-2" })}
        title={[ar.indexAlertTitle, alertLabel, pathLabel(shownPath), reasons].filter(Boolean).join(" — ")}
        aria-label={[ar.indexAlertTitle, alertLabel, pathLabel(shownPath)].filter(Boolean).join(" ")}
      >
        <CorrectionLed lamp={lamp} />
        <div className="flex min-w-0 flex-col items-center justify-center gap-0.5">
          <span className="max-w-full text-[10px] font-black leading-none tracking-wide">{ar.indexAlertTitle}</span>
          <p className={`max-w-full text-balance text-[11px] font-bold leading-tight ${phraseTone}`}>{phrase ? regime : "—"}</p>
          {shownStructure ? <StructureLine row={shownStructure} /> : null}
          <PathLine path={shownPath} />
        </div>
      </div>
    </>
  );
}

function pathLabel(path: IndexPathLevels): string {
  const parts = [
    path.rebound != null ? `الارتداد المتوقع عند ${formatIndexPoints(path.rebound)}` : "",
    path.continuation != null ? `الاستمرار إلى ${formatIndexPoints(path.continuation)}` : "",
  ].filter(Boolean);
  return parts.join(" · ");
}

function PathLine({ path }: { path: IndexPathLevels }) {
  if (path.rebound == null && path.continuation == null) return null;
  return (
    <p data-index-path className="max-w-full text-balance break-words text-[10px] font-bold leading-tight text-zinc-200">
      {path.rebound != null ? (
        <span data-index-rebound>
          الارتداد المتوقع عند{" "}
          <span dir="ltr" className="whitespace-nowrap font-mono tabular-nums">
            {formatIndexPoints(path.rebound)}
          </span>
        </span>
      ) : null}
      {path.rebound != null && path.continuation != null ? <span className="text-zinc-500">{" · "}</span> : null}
      {path.continuation != null ? (
        <span data-index-continuation>
          الاستمرار إلى{" "}
          <span dir="ltr" className="whitespace-nowrap font-mono tabular-nums">
            {formatIndexPoints(path.continuation)}
          </span>
        </span>
      ) : null}
    </p>
  );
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
