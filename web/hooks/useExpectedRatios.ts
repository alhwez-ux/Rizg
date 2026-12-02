"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { fetchExpectedRatios, type ExpectedRatiosResponse } from "@/lib/expectedRatios";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";

const REFRESH_MS = 5 * 60_000;
const FIRST_HOUR_MS = 60_000;

export function useExpectedRatios(pureOnly: boolean, enabled: boolean) {
  const [payload, setPayload] = useState<ExpectedRatiosResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  const loaded = useRef(false);
  const { isConnected } = useConnectionGuard();
  const firstHour = payload?.firstHour === true;

  const refresh = useCallback(async () => {
    try {
      const next = await fetchExpectedRatios(pureOnly);
      if (!alive.current || !next) return;
      setPayload(next);
      setError(null);
      loaded.current = true;
    } catch (err) {
      if (!alive.current) return;
      setError(err instanceof Error ? err.message : "تعذر جلب النسب المتوقعة");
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
    }, firstHour ? FIRST_HOUR_MS : REFRESH_MS);
    const onRefresh = () => {
      void refresh();
    };
    window.addEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    return () => {
      alive.current = false;
      window.clearInterval(timer);
      window.removeEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    };
  }, [enabled, firstHour, isConnected, refresh]);

  return { payload, loading, error, refresh };
}
