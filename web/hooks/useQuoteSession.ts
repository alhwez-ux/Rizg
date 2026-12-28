"use client";

import { useEffect, useMemo, useState } from "react";

import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useYahooQuoteSync } from "@/hooks/useYahooQuoteSync";
import { buildQuoteSession, subscribeYahooQuotes, type CanonicalQuote, type QuoteSessionStore } from "@/lib/quoteSession";

export function useQuoteSession(): QuoteSessionStore {
  const feed = useLiveFeedQuotes();
  const [yahooTick, setYahooTick] = useState(0);
  useYahooQuoteSync();
  useEffect(() => subscribeYahooQuotes(() => setYahooTick((value) => value + 1)), []);
  return useMemo(() => buildQuoteSession(feed), [feed, yahooTick]);
}

export function useCanonicalQuote(symbol: string): CanonicalQuote | null {
  const session = useQuoteSession();
  const ticker = symbol.trim().toUpperCase();
  return session.quoteMap.get(ticker) ?? null;
}
