"use client";

import { useEffect, useMemo } from "react";

import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { buildQuoteSession, watchQuoteSymbols, type CanonicalQuote, type QuoteSessionStore } from "@/lib/quoteSession";

export function useQuoteSession(): QuoteSessionStore {
  const feed = useLiveFeedQuotes();
  return useMemo(() => buildQuoteSession(feed), [feed]);
}

export function useCanonicalQuote(symbol: string): CanonicalQuote | null {
  const session = useQuoteSession();
  const ticker = symbol.trim().toUpperCase();
  useEffect(() => {
    if (ticker) watchQuoteSymbols([ticker]);
  }, [ticker]);
  return session.quoteMap.get(ticker) ?? null;
}
