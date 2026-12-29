"use client";

import { ar } from "@/lib/ar";

/** Compact RTL control that returns any sub-view to خلاصة الجلسة. */
export function HomeBackButton({ onHome }: { onHome: () => void }) {
  return (
    <div data-home-back className="flex w-full min-w-0 items-center justify-start">
      <button
        type="button"
        onClick={onHome}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1 text-xs font-bold text-zinc-100 hover:border-sky-400 hover:text-sky-100"
      >
        <span aria-hidden="true">→</span>
        <span>{ar.homeBack}</span>
      </button>
    </div>
  );
}
