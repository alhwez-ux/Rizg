"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { stabilizeClosedPayload } from "@/lib/closedListPin";
import { fetchFastRebound, type FastReboundResponse } from "@/lib/fastRebound";
import { sessionPollMs } from "@/lib/sessionPoll";

const POLL_MS = 60_000;

export function useFastRebound(enabled: boolean) {
  const { isConnected } = useConnectionGuard();
  const [payload, setPayload] = useState<FastReboundResponse | null>(null);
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
        const next = await fetchFastRebound();
        if (!alive) return;
        setPayload(stabilizeClosedPayload("fast-rebound", next));
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "تعذر جلب الارتداد السريع بعد التصحيح");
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
