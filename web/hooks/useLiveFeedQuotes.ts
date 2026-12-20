"use client";

import { useEffect, useState } from "react";

import { liveFeedClientFresh, type LiveFeedClientSnapshot } from "@/lib/liveFeedQuote";
import type { LiveStockQuote } from "@/lib/liveFeed";

const EMPTY: LiveFeedClientSnapshot = { live: false, receivedAt: null, tasi: null, stocks: [] };

let current: LiveFeedClientSnapshot = EMPTY;
let inflight: Promise<void> | null = null;
let started = false;
const listeners = new Set<() => void>();

function publish(next: LiveFeedClientSnapshot) {
  current = next;
  listeners.forEach((listener) => listener());
}

export function liveFeedClientSnapshot(): LiveFeedClientSnapshot {
  return current;
}

export async function refreshLiveFeedClient(): Promise<LiveFeedClientSnapshot> {
  if (inflight) {
    await inflight;
    return current;
  }
  inflight = (async () => {
    try {
      const response = await fetch("/api/live-feed", { cache: "no-store", credentials: "include" });
      const payload = response.ok ? ((await response.json().catch(() => null)) as Record<string, unknown> | null) : null;
      const stocks = Array.isArray(payload?.stocks) ? (payload.stocks as LiveStockQuote[]) : [];
      const receivedAt = typeof payload?.receivedAt === "string" ? payload.receivedAt : null;
      const live = liveFeedClientFresh({ live: payload?.live === true, receivedAt });
      publish({
        live,
        receivedAt,
        tasi: payload?.tasi && typeof payload.tasi === "object" ? (payload.tasi as LiveFeedClientSnapshot["tasi"]) : null,
        stocks,
      });
    } catch {
      publish({ ...current, live: liveFeedClientFresh(current) });
    } finally {
      inflight = null;
    }
  })();
  await inflight;
  return current;
}

function ensureLiveFeedPoll() {
  if (started || typeof window === "undefined") return;
  started = true;
  void refreshLiveFeedClient();
  window.setInterval(() => {
    void refreshLiveFeedClient();
  }, 2_000);
}

export function useLiveFeedQuotes(): LiveFeedClientSnapshot {
  const [snapshot, setSnapshot] = useState(current);

  useEffect(() => {
    const sync = () => setSnapshot(liveFeedClientSnapshot());
    listeners.add(sync);
    ensureLiveFeedPoll();
    sync();
    return () => {
      listeners.delete(sync);
    };
  }, []);

  return snapshot;
}
