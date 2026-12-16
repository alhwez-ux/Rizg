"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { apiFetch } from "@/lib/api";
import { parseMarketLiquidity, sumMarketLiquidity } from "@/lib/marketLiquidity";
import { fetchTasiForecast, type TasiForecast } from "@/lib/tasiForecast";
import type { ShariahFilter } from "@/lib/shariah";

const FORECAST_MS = 5 * 60_000;
const LIQUIDITY_MS = 20_000;

export function useTasiForecast(enabled: boolean, filter: ShariahFilter) {
  const { isConnected } = useConnectionGuard();
  const [forecast, setForecast] = useState<TasiForecast | null>(null);
  const [liquidity, setLiquidity] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const live = enabled && isConnected;

  useEffect(() => {
    if (!live) {
      setLoading(false);
      return;
    }
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const next = await fetchTasiForecast();
        if (!alive) return;
        setForecast(next);
        setError(null);
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : "تعذر جلب تنبؤات المؤشر");
      } finally {
        if (!alive) return;
        setLoading(false);
        timer = window.setTimeout(pull, FORECAST_MS);
      }
    };
    setLoading(true);
    void pull();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [live]);

  useEffect(() => {
    if (!live) {
      setLiquidity(null);
      return;
    }
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const response = await apiFetch("/api/v1/tickchart/market", { timeoutMs: 20_000 });
        if (response.ok) {
          const payload = await response.json().catch(() => null);
          if (alive && payload) setLiquidity(sumMarketLiquidity(parseMarketLiquidity(payload), filter));
        }
      } catch {
        /* keep the last total until the next print */
      } finally {
        if (alive) timer = window.setTimeout(pull, LIQUIDITY_MS);
      }
    };
    void pull();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [filter, live]);

  return { forecast, liquidity, error, loading };
}
