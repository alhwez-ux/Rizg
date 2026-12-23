"use client";

import { useEffect, useState } from "react";

import { apiFetch } from "@/lib/api";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";

const POLL_MS = 60_000;

/** Symbol → read date for quotes older than the last completed TASI session (`قراءة محفوظة`). */
let stale = new Map<string, string>();
const listeners = new Set<() => void>();
let timer = 0;
let inflight: Promise<void> | null = null;

export function staleSnapshotsFromTape(rows: unknown): Map<string, string> {
  const next = new Map<string, string>();
  if (!Array.isArray(rows)) return next;
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const row = item as { symbol?: unknown; is_stale_snapshot?: unknown; read_date?: unknown };
    if (row.is_stale_snapshot !== true) continue;
    const symbol = String(row.symbol || "").trim().toUpperCase();
    if (symbol) next.set(symbol, String(row.read_date || "").slice(0, 10));
  }
  return next;
}

function load(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const response = await apiFetch("/api/v1/tickchart/tape", { timeoutMs: 20_000 });
      const payload = (await response.json().catch(() => null)) as { data?: unknown } | null;
      if (!response.ok || !payload) return;
      stale = staleSnapshotsFromTape(payload.data);
      listeners.forEach((listener) => listener());
    } catch {
      // Keep the previous map; the next poll retries.
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

function onRefresh() {
  void load();
}

function start() {
  void load();
  timer = window.setInterval(() => void load(), POLL_MS);
  window.addEventListener(SESSION_REFRESHED_EVENT, onRefresh);
}

function stop() {
  window.clearInterval(timer);
  timer = 0;
  window.removeEventListener(SESSION_REFRESHED_EVENT, onRefresh);
}

export function useStaleSnapshots(): Map<string, string> {
  const [snapshot, setSnapshot] = useState(stale);
  const { isConnected } = useConnectionGuard();

  useEffect(() => {
    if (!isConnected) return;
    const listener = () => setSnapshot(stale);
    listeners.add(listener);
    if (listeners.size === 1) start();
    else setSnapshot(stale);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) stop();
    };
  }, [isConnected]);

  return snapshot;
}
