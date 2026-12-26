"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { apiFetch } from "@/lib/api";
import { loadDisplayedLiquidity, readLiquiditySnapshot } from "@/lib/marketLiquidity";
import { fetchTasiForecast, readForecastSnapshot, type TasiForecast } from "@/lib/tasiForecast";
import type { ShariahFilter } from "@/lib/shariah";

const FORECAST_MS = 5 * 60_000;
const LIQUIDITY_MS = 20_000;

export function useTasiForecast(enabled: boolean, _filter: ShariahFilter) {
  const { isConnected } = useConnectionGuard();
  const [forecast, setForecast] = useState<TasiForecast | null>(null);
  const [liquidity, setLiquidity] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const live = enabled && isConnected;

  useEffect(() => {
    const snapshot = readForecastSnapshot();
    if (snapshot) setForecast(snapshot.forecast);
    const total = readLiquiditySnapshot();
    if (total != null) setLiquidity(total);
  }, []);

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
        const snapshot = readForecastSnapshot();
        if (snapshot) {
          setForecast(snapshot.forecast);
          setError(null);
        } else {
          setError(err instanceof Error ? err.message : "تعذر جلب تنبؤات المؤشر");
        }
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
    if (!live) return;
    let alive = true;
    let timer = 0;
    const pull = async () => {
      try {
        const response = await apiFetch("/api/v1/tickchart/market", { timeoutMs: 20_000 });
        const payload = response.ok ? await response.json().catch(() => null) : null;
        const total = await loadDisplayedLiquidity(payload);
        if (alive && total > 0) setLiquidity(total);
      } catch {
        const snapshot = readLiquiditySnapshot();
        if (alive && snapshot != null) setLiquidity(snapshot);
      } finally {
        if (alive) timer = window.setTimeout(pull, LIQUIDITY_MS);
      }
    };
    void pull();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [live]);

  return { forecast, liquidity, error, loading };
}
