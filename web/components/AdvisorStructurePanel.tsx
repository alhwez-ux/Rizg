"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { useLiveRadar } from "@/hooks/useLiveRadar";
import { useQuoteFreshness } from "@/hooks/useQuoteFreshness";
import { useTasiIndex } from "@/hooks/useTasiIndex";
import { ar } from "@/lib/ar";
import { isAudioUnlocked, playSoftCue, unlockAudio } from "@/lib/audio";
import { listedNameFor } from "@/lib/listedCompanies";
import { confirmSignal, type ConfirmHold } from "@/lib/alertGate";
import { advisorEligible } from "@/lib/smartAdvisor";
import type { ShariahFilter } from "@/lib/shariah";
import {
  INDEX_EXTENSION,
  INDEX_RESISTANCE,
  INDEX_SUPPORT,
  chartSwing,
  fetchDailyCloses,
  fibonacciLevels,
  firstTargetAbove,
  indexChartSwing,
  indexSwingScenario,
  nearInvalidation,
  rsi,
  rsiNote,
  type ChartFrame,
  type FibLevel,
} from "@/lib/wadaaniStructure";

const SEEN_KEY = "rizg-structure-alert:";

function money(value: number): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function claim(key: string): boolean {
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
    return true;
  } catch {
    return true;
  }
}

export function AdvisorStructurePanel({ shariahFilter, muted }: { shariahFilter: ShariahFilter; muted: boolean }) {
  const [mode, setMode] = useState<"index" | "stock">("index");
  const [frame, setFrame] = useState<ChartFrame>("daily");
  const [symbolText, setSymbolText] = useState("");
  const [symbol, setSymbol] = useState("");
  const index = useTasiIndex();
  const freshness = useQuoteFreshness();
  const invalidationConfirm = useRef(new Map<string, ConfirmHold>());
  const radar = useLiveRadar(mode === "stock" ? symbol : "");
  const [closes, setCloses] = useState<number[]>([]);

  const listed = listedNameFor(symbol);
  const allowed = symbol
    ? advisorEligible({ symbol, name: listed || symbol, sector: "", status: null }, shariahFilter)
    : false;

  useEffect(() => {
    if (mode !== "stock" || !allowed) {
      setCloses([]);
      return;
    }
    let alive = true;
    void fetchDailyCloses(symbol)
      .then((bars) => {
        if (alive) setCloses(bars);
      })
      .catch(() => {
        if (alive) setCloses([]);
      });
    return () => {
      alive = false;
    };
  }, [allowed, mode, symbol]);

  const report = radar.data?.analysis;
  const live = mode === "index" ? index.quote.value : allowed ? report?.last_price ?? null : null;
  const swing = useMemo(() => {
    if (mode === "index") return frame === "daily" ? indexChartSwing() : chartSwing("session", [], { high: null, low: null }) ?? indexChartSwing();
    if (!allowed) return null;
    return chartSwing(frame, closes, { high: report?.session_high ?? report?.book_high, low: report?.session_low ?? report?.book_low });
  }, [allowed, closes, frame, mode, report?.book_high, report?.book_low, report?.session_high, report?.session_low]);
  const levels = swing ? fibonacciLevels(swing) : [];
  const momentum = rsi(closes);
  const scenario = mode === "index" ? indexSwingScenario(live) : null;
  const invalidation = swing?.low ?? (mode === "index" ? INDEX_SUPPORT : null);
  const warning = nearInvalidation(live, invalidation) || (mode === "index" && scenario?.kind === "retest");
  const target = live != null ? firstTargetAbove(live, levels) : null;

  useEffect(() => {
    const key = `${SEEN_KEY}${mode}:${symbol || "TASI"}:${invalidation ?? scenario?.kind}`;
    if (!warning || muted || !isAudioUnlocked() || document.visibilityState !== "visible") {
      confirmSignal(invalidationConfirm.current, key, false);
      return;
    }
    if (!freshness.alertsAllowed) return;
    if (!confirmSignal(invalidationConfirm.current, key, true, 2, `${freshness.receivedAt ?? ""}:${live ?? ""}`)) return;
    if (!claim(key)) return;
    playSoftCue();
  }, [freshness.alertsAllowed, freshness.receivedAt, invalidation, live, mode, muted, scenario?.kind, symbol, warning]);

  return (
    <section className="mx-auto mt-6 w-full min-w-0 max-w-3xl overflow-x-hidden rounded-2xl border border-white/10 bg-black/20 p-3 text-center sm:p-4">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <ModeButton selected={mode === "index"} label={ar.advisorModeIndex} onClick={() => setMode("index")} />
        <ModeButton selected={mode === "stock"} label={ar.advisorModeStock} onClick={() => setMode("stock")} />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        <ModeButton selected={frame === "daily"} label={ar.advisorFrameDaily} onClick={() => setFrame("daily")} />
        <ModeButton selected={frame === "session"} label={ar.advisorFrameSession} onClick={() => setFrame("session")} />
      </div>
      {mode === "stock" ? (
        <form
          className="mx-auto mt-3 flex w-full min-w-0 max-w-xs flex-col items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSymbol(symbolText.trim().toUpperCase());
          }}
        >
          <input
            inputMode="numeric"
            aria-label={ar.advisorSymbol}
            value={symbolText}
            placeholder="1120"
            onChange={(event) => setSymbolText(event.target.value)}
            className="box-border w-full max-w-full rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-center font-mono text-base text-zinc-50 outline-none focus:border-sky-400"
          />
          <button type="submit" className="max-w-full rounded-full border border-sky-300/40 bg-sky-500/15 px-4 py-1.5 text-sm font-bold text-sky-50">
            {ar.advisorModeStock}
          </button>
        </form>
      ) : null}
      {mode === "stock" && symbol && !allowed ? <p className="mt-3 text-sm text-amber-100">{ar.advisorBlocked}</p> : null}
      {warning ? (
        <p className="mx-auto mt-3 w-fit max-w-full rounded-full border border-rose-300/50 bg-rose-500/15 px-3 py-1 text-xs font-bold text-rose-50">
          {ar.advisorNearStop}
        </p>
      ) : null}
      <div className="mt-3 space-y-2 text-sm leading-6 text-zinc-200">
        {scenario ? (
          <p className="break-words text-balance">
            <span className="font-bold text-amber-100">{scenario.label}</span>
            <span className="mt-1 block text-xs text-zinc-400">{scenario.note}</span>
          </p>
        ) : null}
        <p className="break-words text-xs text-zinc-400">{rsiNote(momentum)}</p>
        {swing ? (
          <div className="grid grid-cols-2 gap-2">
            <Stat label={ar.advisorSwingHigh} value={money(swing.high)} />
            <Stat label={ar.advisorSwingLow} value={money(swing.low)} />
          </div>
        ) : null}
        {levels.length ? (
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {levels.map((level) => (
              <FibChip key={`${level.role}-${level.ratio}`} level={level} />
            ))}
          </div>
        ) : null}
        {mode === "index" ? (
          <p className="break-words text-xs text-zinc-400">
            10342.06 مقاومة · 9367.91 دعم ارتداد · 9090 امتداد بعد الكسر
          </p>
        ) : null}
        {live != null && swing ? (
          <div className="space-y-1 text-xs text-zinc-300">
            <p className="break-words">
              {ar.advisorBuyTrigger}: ثبات فوق {money(swing.low)} مع {rsiNote(momentum)}
            </p>
            <p className="break-words">{ar.advisorTrail}: اترك الربح ما دام السعر فوق {money(swing.low)}</p>
            <p className="break-words">
              {ar.advisorEarlyStop}: {money(invalidation ?? swing.low)}
              {target != null ? ` · ${ar.advisorNearTarget} ${money(target)}` : ""}
            </p>
          </div>
        ) : null}
        {mode === "index" && live != null && live < INDEX_SUPPORT ? (
          <p className="text-xs text-rose-100">
            الامتداد المنشور {money(INDEX_EXTENSION)} تحت {money(INDEX_SUPPORT)} بعد كسر المقاومة {money(INDEX_RESISTANCE)}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function ModeButton({ selected, label, onClick }: { selected: boolean; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`max-w-full rounded-full border px-3 py-1.5 text-xs font-bold ${
        selected ? "border-sky-300/50 bg-sky-500/20 text-sky-50" : "border-zinc-700 bg-zinc-950 text-zinc-300"
      }`}
    >
      {label}
    </button>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-zinc-800 bg-zinc-950/70 px-2 py-2">
      <p className="text-[11px] text-zinc-500">{label}</p>
      <p dir="ltr" className="mt-1 break-all font-mono text-sm font-bold text-zinc-50">
        {value}
      </p>
    </div>
  );
}

function FibChip({ level }: { level: FibLevel }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-zinc-100">
      <span>{level.role === "extension" ? "امتداد" : "تصحيح"}</span>
      <span dir="ltr" className="font-mono">
        {level.ratio}
      </span>
      <span dir="ltr" className="font-mono">
        {money(level.price)}
      </span>
    </span>
  );
}

export function armAdvisorSound(): Promise<boolean> {
  return unlockAudio();
}
