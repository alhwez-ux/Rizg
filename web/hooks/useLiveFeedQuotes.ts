"use client";

import { useEffect, useState } from "react";

import { feedSourceState, liveFeedClientFresh, liveFeedClientHold, mergeLiveStocks, normalizeLiveStocks, type LiveFeedClientSnapshot } from "@/lib/liveFeedQuote";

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

export async function refreshLiveFeedClient(force = false): Promise<LiveFeedClientSnapshot> {
  if (inflight) {
    await inflight;
    if (!force) return current;
  }
  inflight = (async () => {
    try {
      const path = force ? `/api/live-feed?force=1&_=${Date.now()}` : "/api/live-feed";
      const response = await fetch(path, { cache: "no-store", credentials: "include" });
      const payload = response.ok ? ((await response.json().catch(() => null)) as Record<string, unknown> | null) : null;
      if (!payload) {
        /** A failed or slow poll keeps the last live print while it is still inside the UI window. */
        const live = liveFeedClientHold(current);
        publish({ ...current, live, sourceState: feedSourceState(live, current) });
        return;
      }
      const incoming = normalizeLiveStocks(payload.stocks);
      const stocks = incoming.length ? mergeLiveStocks(current.stocks, incoming) : current.stocks;
      const receivedAt = typeof payload.receivedAt === "string" ? payload.receivedAt : current.receivedAt;
      const live = liveFeedClientFresh({ live: payload.live === true, receivedAt });
      const tasi = payload.tasi && typeof payload.tasi === "object" ? (payload.tasi as LiveFeedClientSnapshot["tasi"]) : current.tasi;
      publish({ live, receivedAt, tasi, stocks, sourceState: feedSourceState(live, { tasi, stocks }) });
    } catch {
      const live = liveFeedClientHold(current);
      publish({ ...current, live, sourceState: feedSourceState(live, current) });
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

export function subscribeLiveFeedClient(listener: () => void): () => void {
  listeners.add(listener);
  ensureLiveFeedPoll();
  return () => {
    listeners.delete(listener);
  };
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
