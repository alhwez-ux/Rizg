"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { stabilizeClosedPayload } from "@/lib/closedListPin";
import { fetchFvgRadar, type FvgRadarResponse } from "@/lib/fvgRadar";
import { sessionPollMs } from "@/lib/sessionPoll";

const POLL_MS = 60_000;
/** Survives card remounts so a tab switch shows the last scan instead of rescanning. */
let cached: { payload: FvgRadarResponse; at: number } | null = null;

export function useFvgRadar(enabled: boolean) {
  const { isConnected } = useConnectionGuard();
  const [payload, setPayload] = useState<FvgRadarResponse | null>(() => cached?.payload ?? null);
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
        const next = await fetchFvgRadar();
        if (!alive) return;
        const stable = stabilizeClosedPayload("fvg-radar", next);
        cached = { payload: stable, at: Date.now() };
        setPayload(stable);
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "تعذر جلب رادار FVG والسيولة");
      } finally {
        if (!alive) return;
        setLoading(false);
        timer = window.setTimeout(pull, sessionPollMs(POLL_MS));
      }
    };
    const age = cached ? Date.now() - cached.at : Infinity;
    if (age < POLL_MS) {
      timer = window.setTimeout(pull, POLL_MS - age);
    } else {
      setLoading(true);
      void pull();
    }
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [enabled, isConnected]);

  return { payload, rows: payload?.data ?? [], loading, error };
}
