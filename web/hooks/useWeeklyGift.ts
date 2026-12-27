"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { fetchDailySeries } from "@/lib/dailySeries";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";
import { fetchWeeklyGift, type WeeklyGiftPick, type WeeklyGiftResponse } from "@/lib/weeklyGift";
import { giftHasServerConsensus, scoreGiftFromSeries } from "@/lib/weeklyGiftConsensus";

const REFRESH_MS = 5 * 60_000;

export function useWeeklyGift(pureOnly: boolean, enabled: boolean) {
  const [payload, setPayload] = useState<WeeklyGiftResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  const loaded = useRef(false);
  const { isConnected } = useConnectionGuard();

  const refresh = useCallback(async () => {
    try {
      const next = await fetchWeeklyGift(pureOnly);
      if (!alive.current || !next) return;
      setPayload(await withClientConsensus(next));
      setError(null);
      loaded.current = true;
    } catch (err) {
      if (!alive.current) return;
      setError(err instanceof Error ? err.message : "تعذر جلب هدية منصة رزق");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [pureOnly]);

  useEffect(() => {
    alive.current = true;
    if (!enabled || !isConnected) {
      setLoading(false);
      return () => {
        alive.current = false;
      };
    }
    if (!loaded.current) setLoading(true);
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, REFRESH_MS);
    const onRefresh = () => {
      void refresh();
    };
    window.addEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
      window.removeEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    };
  }, [enabled, isConnected, refresh]);

  return { payload, loading, error, refresh };
}

async function withClientConsensus(payload: WeeklyGiftResponse): Promise<WeeklyGiftResponse> {
  const names = [...payload.picks, payload.watch].filter((pick): pick is WeeklyGiftPick => pick != null);
  if (!names.length || names.every(giftHasServerConsensus)) return payload;
  const scored = await Promise.all(
    names.map(async (pick) => scoreGiftFromSeries(pick, await fetchDailySeries(pick.symbol))),
  );
  const bySymbol = new Map(scored.map((pick) => [pick.symbol, pick]));
  const picks = payload.picks
    .map((pick) => bySymbol.get(pick.symbol) ?? pick)
    .filter((pick) => pick.qualified);
  const leftover = scored
    .filter((pick) => !pick.qualified)
    .sort((left, right) => right.consensusMet - left.consensusMet || left.symbol.localeCompare(right.symbol));
  const watch = picks.length ? null : leftover[0] ?? payload.watch;
  return {
    ...payload,
    picks,
    pick: picks[0] ?? null,
    watch,
    message: picks.length ? "" : watch ? "لا يوجد إجماع اليوم" : payload.message,
  };
}
