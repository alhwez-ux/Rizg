"use client";

import { useCallback, useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { stabilizeClosedPayload } from "@/lib/closedListPin";
import { fetchPreSpikeRadar, type PreSpikeRadarResponse } from "@/lib/preSpikeRadar";
import { sessionPollMs } from "@/lib/sessionPoll";

const POLL_MS = 60_000;

export function usePreSpikeRadar(enabled: boolean) {
  const { isConnected } = useConnectionGuard();
  const [data, setData] = useState<PreSpikeRadarResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const refresh = useCallback(() => {
    setRefreshTick((tick) => tick + 1);
  }, []);

  useEffect(() => {
    if (!enabled || !isConnected) {
      setLoading(false);
      return;
    }
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const next = await fetchPreSpikeRadar();
        if (!alive) return;
        setData(stabilizeClosedPayload("pre-spike-radar", next));
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "تعذر جلب رادار التجميع الاستباقي");
      } finally {
        if (!alive) return;
        setLoading(false);
        timer = window.setTimeout(pull, sessionPollMs(POLL_MS));
      }
    };
    setLoading(true);
    void pull();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled, isConnected, refreshTick]);

  return { data, loading, error, refresh };
}
