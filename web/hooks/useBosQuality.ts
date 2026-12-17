"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { stabilizeClosedPayload } from "@/lib/closedListPin";
import { fetchBosQuality, type BosQualityResponse } from "@/lib/bosQuality";
import { sessionPollMs } from "@/lib/sessionPoll";

const POLL_MS = 60_000;

export function useBosQuality(enabled: boolean) {
  const { isConnected } = useConnectionGuard();
  const [payload, setPayload] = useState<BosQualityResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled || !isConnected) {
      setLoading(false);
      return;
    }
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const next = await fetchBosQuality();
        if (!alive) return;
        setPayload(stabilizeClosedPayload("bos-quality", next));
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "تعذر جلب تأكيد BOS");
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
  }, [enabled, isConnected]);

  return { payload, rows: payload?.data ?? [], loading, error };
}
