"use client";

import { useEffect, useState } from "react";

import { liveFeedClientSnapshot, subscribeLiveFeedClient } from "@/hooks/useLiveFeedQuotes";
import { liveStockQuote } from "@/lib/liveFeedQuote";
import { isLosing } from "@/lib/lossTone";

function liveLosing(symbol: string): boolean {
  return isLosing(liveStockQuote(liveFeedClientSnapshot().stocks, symbol)?.changePct);
}

/** Re-renders only when the live sign flips, not on every 2s poll. */
export function useLosingName(symbol: string, known: (number | null | undefined)[] = [], live = true): boolean {
  const [liveDown, setLiveDown] = useState(() => (live ? liveLosing(symbol) : false));
  useEffect(() => {
    if (!live) {
      setLiveDown(false);
      return;
    }
    const sync = () => setLiveDown(liveLosing(symbol));
    sync();
    return subscribeLiveFeedClient(sync);
  }, [symbol, live]);
  return isLosing(...known) || liveDown;
}
