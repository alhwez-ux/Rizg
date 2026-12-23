"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { rememberClientLock } from "@/lib/entryLock";
import { fetchAnalystConsensus, type AnalystConsensusResponse, type AnalystPickRow } from "@/lib/analystConsensus";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";

const POLL_MS = 60_000;

export function useAnalystConsensus(pureOnly: boolean, windowDays = 0, enabled = true) {
  const [payload, setPayload] = useState<AnalystConsensusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const { isConnected } = useConnectionGuard();

  const refresh = useCallback(async () => {
    try {
      const next = await fetchAnalystConsensus(pureOnly, windowDays);
      if (!alive.current) return;
      const data = windowDays > 0 ? next.data : next.data.map((row) => holdEntry("analyst", row));
      setPayload({ ...next, data });
      setError(null);
    } catch (err) {
      if (!alive.current) return;
      setError(err instanceof Error ? err.message : "تعذر جلب عيون بيوت الخبرة");
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [pureOnly, windowDays]);

  useEffect(() => {
    if (!enabled || !isConnected) {
      setLoading(false);
      return;
    }
    alive.current = true;
    setLoading(true);
    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, POLL_MS);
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

  return { payload, rows: payload?.data ?? [], loading, error, refresh };
}

function holdEntry(scope: string, row: AnalystPickRow): AnalystPickRow {
  const locked = rememberClientLock(scope, row.symbol, {
    entry_price: row.entry_price,
    target_price: row.target_price,
    stop_loss: row.stop_loss,
    reward_ratio: row.reward_ratio,
  });
  return { ...row, ...locked };
}
