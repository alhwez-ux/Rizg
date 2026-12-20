"use client";

import { useState } from "react";

import { ar } from "@/lib/ar";
import { applyOsaimiReference, osaimiLastUpdated } from "@/lib/osaimiShariah";
import type { ShariahFilter } from "@/lib/shariah";

export function ShariahFilterBar({
  value,
  onChange,
}: {
  value: ShariahFilter;
  onChange: (next: ShariahFilter) => void;
}) {
  const pure = value === "pure";
  const [updated, setUpdated] = useState(osaimiLastUpdated);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const response = await fetch("/api/shariah-reference", {
        method: "POST",
        cache: "no-store",
        credentials: "include",
      });
      const body = (await response.json()) as { dataset?: unknown };
      if (applyOsaimiReference(body.dataset)) setUpdated(osaimiLastUpdated());
    } catch {
      /* the bundled list stays in place */
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-1">
      <button
        type="button"
        role="switch"
        aria-checked={pure}
        aria-label={ar.shariahToggle}
        title={pure ? ar.shariahFilterPureHint : ar.shariahFilterAllHint}
        onClick={() => onChange(pure ? "all" : "pure")}
        className={`flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-full border px-2 py-1.5 text-sm font-bold transition sm:gap-3 sm:px-3 ${
          pure
            ? "border-emerald-400/50 bg-emerald-500/20 text-emerald-50 shadow-[0_0_18px_rgba(16,185,129,0.18)]"
            : "border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-emerald-500/30 hover:text-zinc-100"
        }`}
      >
        <span
          aria-hidden="true"
          dir="ltr"
          className={`relative h-6 w-11 shrink-0 rounded-full transition ${pure ? "bg-emerald-500" : "bg-zinc-700"}`}
        >
          <span
            className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${pure ? "left-5" : "left-0.5"}`}
          />
        </span>
        <span className="whitespace-nowrap text-start leading-tight">
          {pure ? ar.cataloguePure : ar.catalogueAll}
          <span className="mt-0.5 block whitespace-nowrap text-[10px] font-medium text-zinc-400">
            {pure ? ar.shariahFilterPureHint : ar.shariahFilterAllHint}
          </span>
        </span>
      </button>
      <div
        data-compliance-badge
        title={ar.shariahReferenceDisclaimer}
        className="flex w-full min-w-0 flex-wrap items-center justify-center gap-x-2 gap-y-1 px-1 text-center text-[10px] leading-4 text-zinc-400"
      >
        <span className="min-w-0">
          {ar.shariahReferenceScholar} · {ar.shariahReferenceUpdated}{" "}
          <span dir="ltr">{updated}</span>
        </span>
        <span className="min-w-0">{ar.shariahReferenceDisclaimer}</span>
        <button
          type="button"
          onClick={() => void refresh()}
          className="rounded-full border border-zinc-700 px-2 py-0.5 font-bold text-zinc-300 hover:bg-zinc-800"
        >
          {refreshing ? ar.shariahReferenceRefreshing : ar.shariahReferenceRefresh}
        </button>
      </div>
    </div>
  );
}
