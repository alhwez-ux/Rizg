"use client";

import { useEffect, useState } from "react";

import { ar } from "@/lib/ar";
import { CATALOGUE_ADDITIONS_EVENT } from "@/lib/catalogueAdditions";
import { OSAIMI_SHARIAH_EVENT } from "@/lib/osaimiShariah";
import { isPureStock } from "@/lib/shariah";
import { SHARIAH_ASSIGNMENTS_EVENT } from "@/lib/shariahAssignments";

/** Crescent mark for a company classified نقية. Mixed, prohibited, and unlisted names stay unmarked. */
export function PureCrescent({ symbol }: { symbol: string }) {
  const [pure, setPure] = useState(() => isPureStock(symbol));

  useEffect(() => {
    const refresh = () => setPure(isPureStock(symbol));
    refresh();
    window.addEventListener(SHARIAH_ASSIGNMENTS_EVENT, refresh);
    window.addEventListener(OSAIMI_SHARIAH_EVENT, refresh);
    window.addEventListener(CATALOGUE_ADDITIONS_EVENT, refresh);
    return () => {
      window.removeEventListener(SHARIAH_ASSIGNMENTS_EVENT, refresh);
      window.removeEventListener(OSAIMI_SHARIAH_EVENT, refresh);
      window.removeEventListener(CATALOGUE_ADDITIONS_EVENT, refresh);
    };
  }, [symbol]);

  if (!pure) return null;
  return (
    <span
      data-pure-crescent
      role="img"
      aria-label={ar.pureCrescent}
      title={ar.pureCrescent}
      className="ms-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center align-middle"
    >
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="currentColor" aria-hidden="true">
        <path d="M9.35 1.55a6.45 6.45 0 1 0 5.2 10.2A5.15 5.15 0 1 1 9.35 1.55Z" />
      </svg>
    </span>
  );
}
