"use client";

import { useEffect, useState } from "react";

import { financialLossStatus } from "@/lib/lossTone";
import { companyRankFor } from "@/lib/rankingMatrix";

/** Flags a company whose reported financials show a loss. Independent of A–E grades, Shariah labels, and price moves. */
export function LossFlag({ symbol }: { symbol: string }) {
  const [tip, setTip] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    companyRankFor(symbol)
      .then((row) => {
        if (alive) setTip(financialLossStatus(row));
      })
      .catch(() => {
        if (alive) setTip(null);
      });
    return () => {
      alive = false;
    };
  }, [symbol]);

  if (!tip) return null;
  return (
    <span
      data-loss-flag
      role="img"
      aria-label={tip}
      title={tip}
      className="ms-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm bg-rose-500/20 align-middle text-rose-400"
    >
      <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" fill="currentColor" aria-hidden="true">
        <path d="M2.5 1h1v10h-1z" />
        <path d="M3.5 1.5h6l-1.6 2.25L9.5 6h-6z" />
      </svg>
    </span>
  );
}
