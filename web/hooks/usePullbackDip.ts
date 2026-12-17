"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { stabilizeClosedPayload } from "@/lib/closedListPin";
import { fetchPullbackDip, type PullbackDipResponse } from "@/lib/pullbackDip";
import { sessionPollMs } from "@/lib/sessionPoll";

const POLL_MS = 60_000;

export function usePullbackDip(enabled: boolean) {
  const { isConnected } = useConnectionGuard();
  const [payload, setPayload] = useState<PullbackDipResponse | null>(null);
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
        const next = await fetchPullbackDip();
        if (!alive) return;
        setPayload(stabilizeClosedPayload("pullback-dip", next));
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "تعذر جلب اقتناص الهبوط");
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
