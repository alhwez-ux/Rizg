"use client";

import { useState } from "react";

import { ictCueLabel, ICT_TIMING_CHASE, ICT_TIMING_OK, ICT_TIMING_SYNC, ICT_TIMING_WAIT, type IctTimingResult } from "@/lib/ictTiming";

const TONE: Record<IctTimingResult["status"], string> = {
  [ICT_TIMING_OK]: "border-emerald-400/50 bg-emerald-500/15 text-emerald-100",
  [ICT_TIMING_WAIT]: "border-amber-400/50 bg-amber-500/15 text-amber-100",
  [ICT_TIMING_CHASE]: "border-rose-400/50 bg-rose-500/15 text-rose-100",
  [ICT_TIMING_SYNC]: "border-zinc-600 bg-zinc-900/80 text-zinc-300",
};

/** Compact optional ICT timing pill. Display-only; hard blockers stay on the parent row. */
export function IctTimingPill({
  result,
  blocker,
}: {
  result: IctTimingResult | undefined;
  blocker?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const status = result?.status ?? ICT_TIMING_SYNC;
  return (
    <div data-ict-timing={status} className="mt-0.5 flex w-full min-w-0 flex-col items-center gap-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          setOpen((current) => !current);
        }}
        className={`inline-block max-w-full whitespace-normal break-words rounded-full border px-1.5 py-0.5 text-[8px] font-bold leading-tight sm:text-[9px] ${TONE[status]}`}
      >
        {status}
      </button>
      {open ? (
        <div
          data-ict-drawer
          className="w-full min-w-0 rounded-md border border-zinc-700 bg-zinc-950/80 px-1 py-1 text-[8px] leading-tight text-zinc-300 sm:text-[9px]"
        >
          <p>{ictCueLabel(result?.cue ?? null)}</p>
          <p className="mt-0.5 text-zinc-400">{result?.detail ?? "بانتظار مزامنة الفريم"}</p>
          {blocker ? <p className="mt-0.5 font-bold text-rose-200">{blocker}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
