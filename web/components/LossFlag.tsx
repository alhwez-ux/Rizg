"use client";

import { useEffect, useState } from "react";

import { liveFeedClientSnapshot, subscribeLiveFeedClient } from "@/hooks/useLiveFeedQuotes";
import { liveStockQuote } from "@/lib/liveFeedQuote";
import { isLosing } from "@/lib/lossTone";

function liveChange(symbol: string): number | null {
  const value = liveStockQuote(liveFeedClientSnapshot().stocks, symbol)?.changePct;
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 100) / 100 : null;
}

function useLiveChangePct(symbol: string, enabled: boolean): number | null {
  const [value, setValue] = useState<number | null>(() => (enabled ? liveChange(symbol) : null));
  useEffect(() => {
    if (!enabled) {
      setValue(null);
      return;
    }
    const sync = () => setValue(liveChange(symbol));
    sync();
    return subscribeLiveFeedClient(sync);
  }, [symbol, enabled]);
  return value;
}

/**
 * Market rows flag on change_pct < 0 (live feed first, then the row's own change).
 * Portfolio rows pass `pnl` and flag on pnl_amount < 0 only.
 */
export function LossFlag({
  symbol,
  changePct,
  pnl,
}: {
  symbol: string;
  changePct?: number | null;
  pnl?: number | null;
}) {
  const position = pnl !== undefined;
  const live = useLiveChangePct(symbol, !position);
  const change = live ?? changePct ?? null;
  const losing = position ? isLosing(pnl) : isLosing(change);
  if (!losing) return null;
  const tip = position ? `صفقة خاسرة: ${(pnl as number).toFixed(2)} ر.س` : `هابط اليوم: ${(change as number).toFixed(2)}%`;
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
