"use client";

import { useMemo } from "react";

import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { buildQuoteSession, type CanonicalQuote, type QuoteSessionStore } from "@/lib/quoteSession";

export function useQuoteSession(): QuoteSessionStore {
  const feed = useLiveFeedQuotes();
  return useMemo(() => buildQuoteSession(feed), [feed]);
}

export function useCanonicalQuote(symbol: string): CanonicalQuote | null {
  const session = useQuoteSession();
  const ticker = symbol.trim().toUpperCase();
  return session.quoteMap.get(ticker) ?? null;
}
