"use client";

import { useEffect, useMemo, useState } from "react";

import { useQuoteSession } from "@/hooks/useQuoteSession";
import {
  INVESTMENT_OVERRIDES_EVENT,
  readInvestmentOverrides,
  type InvestmentOverride,
} from "@/lib/investmentOverrides";
import { buildInvestmentRadarRows, investmentRadarCandidates, type InvestmentRadarRow } from "@/lib/investmentRadar";
import { watchQuoteSymbols } from "@/lib/quoteSession";
import type { ShariahFilter } from "@/lib/shariah";

/** Investment table from listed universe + quoteMap close. Runs only while the tab is open. */
export function useInvestmentRadar(enabled: boolean, shariahFilter: ShariahFilter) {
  const session = useQuoteSession();
  const [overrides, setOverrides] = useState<Map<string, InvestmentOverride>>(new Map());

  const candidates = useMemo(
    () => (enabled ? investmentRadarCandidates(shariahFilter, session) : []),
    [enabled, session, shariahFilter],
  );
  const symbolsKey = candidates.map((item) => item.symbol).join(",");

  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setOverrides(readInvestmentOverrides());
    refresh();
    window.addEventListener(INVESTMENT_OVERRIDES_EVENT, refresh);
    return () => window.removeEventListener(INVESTMENT_OVERRIDES_EVENT, refresh);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !symbolsKey) return;
    watchQuoteSymbols(symbolsKey.split(","));
  }, [enabled, symbolsKey]);

  const rows = useMemo<InvestmentRadarRow[]>(() => {
    if (!enabled) return [];
    return buildInvestmentRadarRows(session, shariahFilter, overrides);
  }, [enabled, overrides, session, shariahFilter]);

  return { rows, session };
}
