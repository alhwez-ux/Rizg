"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { fetchOpeningBreakout, type OpeningBreakoutResponse } from "@/lib/openingBreakout";
import { sessionPollMs } from "@/lib/sessionPoll";
import { nowRiyadh, tasiSessionPhase } from "@/lib/tasiClock";

const IDLE_MS = 12_000;

export function useOpeningBreakout(pureOnly: boolean, enabled: boolean) {
  const [payload, setPayload] = useState<OpeningBreakoutResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  const { isConnected } = useConnectionGuard();

  const refresh = useCallback(async () => {
    if (tasiSessionPhase() !== "preopen") return;
    try {
      const next = await fetchOpeningBreakout(pureOnly);
      if (!alive.current || !next) return;
      setPayload(next);
      setError(null);
    } catch (err) {
      if (!alive.current) return;
      setError(err instanceof Error ? err.message : "تعذر قراءة تنبيه الافتتاح");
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

    let timer = 0;
    const arm = () => {
      const phase = tasiSessionPhase();
      if (phase !== "preopen") {
        const wait = msUntilPreopen();
        if (wait == null) return;
        timer = window.setTimeout(arm, wait);
        return;
      }
      void refresh();
      timer = window.setTimeout(arm, sessionPollMs(IDLE_MS));
    };
    arm();
    return () => {
      alive.current = false;
      window.clearTimeout(timer);
    };
  }, [enabled, isConnected, refresh]);

  return { payload, loading, error };
}

function msUntilPreopen(now = new Date()): number | null {
  if (tasiSessionPhase(now) === "weekend") return null;
  const riyadh = nowRiyadh(now);
  const minutes = riyadh.getUTCHours() * 60 + riyadh.getUTCMinutes();
  if (minutes >= 10 * 60) return null;
  const target = 9 * 60 + 30;
  if (minutes >= target) return null;
  return Math.max(1_000, (target - minutes) * 60_000 - riyadh.getUTCSeconds() * 1_000);
}
