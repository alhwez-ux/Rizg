"use client";

import { useEffect, useMemo, useState } from "react";

import { useQuoteSession } from "@/hooks/useQuoteSession";
import { evaluateIctTiming, type IctCandle, type IctTimingResult } from "@/lib/ictTiming";
import { fetchIntradayBars } from "@/lib/leaderPreset";
import { canonicalCloseFields, quoteDisplayReady, watchQuoteSymbols } from "@/lib/quoteSession";

const MAX_SYMBOLS = 36;
const CONCURRENCY = 4;

export interface IctTimingQuoteHint {
  unsynced?: boolean;
  vwap?: number | null;
}

/** Lazy 15m ICT timing for the symbols already on the active card. Does not write quoteMap. */
export function useIctTiming(
  symbols: readonly string[],
  enabled: boolean,
  hints?: ReadonlyMap<string, IctTimingQuoteHint>,
): Map<string, IctTimingResult> {
  const session = useQuoteSession();
  const symbolsKey = enabled ? symbols.slice(0, MAX_SYMBOLS).join(",") : "";
  const [candles, setCandles] = useState<Map<string, IctCandle[]>>(new Map());

  useEffect(() => {
    const wanted = symbolsKey ? symbolsKey.split(",") : [];
    if (!enabled || wanted.length === 0) return;
    watchQuoteSymbols(wanted);
    let alive = true;
    const queue = [...wanted];
    const worker = async () => {
      while (alive && queue.length > 0) {
        const symbol = queue.shift();
        if (!symbol) continue;
        const bars = await fetchIntradayBars(symbol, "15m");
        if (!alive) return;
        setCandles((current) => {
          const next = new Map(current);
          next.set(symbol, bars);
          return next;
        });
      }
    };
    void Promise.all(Array.from({ length: Math.min(CONCURRENCY, wanted.length) }, worker));
    return () => {
      alive = false;
    };
  }, [enabled, symbolsKey]);

  return useMemo(() => {
    const out = new Map<string, IctTimingResult>();
    if (!enabled) return out;
    for (const symbol of symbolsKey ? symbolsKey.split(",") : []) {
      const quote = session.quoteMap.get(symbol);
      const fields = canonicalCloseFields(quote);
      const hint = hints?.get(symbol);
      const ready = quoteDisplayReady(quote);
      out.set(
        symbol,
        evaluateIctTiming(
          {
            price: ready ? fields.price : null,
            open: ready ? fields.open : null,
            high: ready ? quote?.high ?? null : null,
            low: ready ? quote?.low ?? null : null,
            sessionDate: quote?.sessionDate ?? session.sessionDate ?? null,
            lag: !ready || quote?.lag === true,
            unsynced: hint?.unsynced === true || fields.unsynced,
            vwap: hint?.vwap ?? null,
          },
          candles.get(symbol) ?? [],
        ),
      );
    }
    return out;
  }, [candles, enabled, hints, session, symbolsKey]);
}
