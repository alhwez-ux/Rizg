"use client";

import { ar } from "@/lib/ar";
import { useQuoteFreshness } from "@/hooks/useQuoteFreshness";

export function FeedFidelityNote() {
  const freshness = useQuoteFreshness();
  const live = freshness.feed === "tickerchart-web" && freshness.alertsAllowed;
  const depth = live && (freshness.fidelity === "trades" || freshness.fidelity === "depth");
  const label = depth ? ar.feedFidelityDepth : ar.feedFidelityWatch;
  return (
    <div
      data-feed-fidelity
      dir="rtl"
      className="mx-auto mt-2 flex w-full min-w-0 max-w-3xl flex-wrap items-center justify-center gap-x-2 gap-y-1 overflow-x-hidden text-[11px] leading-5 text-zinc-400"
    >
      <span className="font-bold text-zinc-500">مصدر القراءة</span>
      <span className="font-semibold text-zinc-200">{label}</span>
      {live && freshness.coverageIncomplete ? (
        <span data-feed-coverage className="max-w-full break-words font-semibold text-amber-200">
          {ar.feedCoverageIncomplete}
          {freshness.coverageCount != null ? ` · ${freshness.coverageCount}` : ""}
          {freshness.expectedCount != null ? ` من ${freshness.expectedCount}` : ""} صف
        </span>
      ) : null}
    </div>
  );
}
