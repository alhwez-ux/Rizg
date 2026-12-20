"use client";

import { useEffect, useRef, useState } from "react";

import { wsUrlTape } from "@/lib/api";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import type { ConnectionStatus } from "@/lib/liquidity";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";
import {
  classifyTasiQuoteSource,
  tasiIndexPollMs,
  tasiQuoteAgeMs,
  type TasiQuoteKind,
} from "@/lib/tasiQuoteSource";

export interface TasiIndexQuote {
  value: number | null;
  change: number | null;
  changePercent: number | null;
  marketTime: string | null;
}

export interface TasiIndexState {
  quote: TasiIndexQuote;
  status: ConnectionStatus;
  source: TasiQuoteKind;
  receivedAt: string | null;
  feed: "tickerchart-web" | "yahoo" | null;
  stocksStampIndependent: true;
}

const EMPTY: TasiIndexQuote = { value: null, change: null, changePercent: null, marketTime: null };

export function useTasiIndex(): TasiIndexState {
  const [quote, setQuote] = useState<TasiIndexQuote>(EMPTY);
  const [fromCache, setFromCache] = useState(false);
  const [receivedAt, setReceivedAt] = useState<string | null>(null);
  const [feed, setFeed] = useState<"tickerchart-web" | "yahoo" | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [clock, setClock] = useState(() => Date.now());
  const feedRef = useRef(feed);
  feedRef.current = feed;
  const { isConnected } = useConnectionGuard();

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!isConnected) {
      setStatus("offline");
      return;
    }
    let alive = true;
    let timer = 0;
    let failures = 0;

    const load = async (bust: boolean) => {
      try {
        const bridge = await fetch("/api/live-feed", { cache: "no-store", credentials: "include" });
        const livePayload = bridge.ok ? ((await bridge.json().catch(() => null)) as Record<string, unknown> | null) : null;
        const liveTasi = livePayload?.tasi && typeof livePayload.tasi === "object" ? (livePayload.tasi as Record<string, unknown>) : null;
        if (livePayload?.live === true && liveTasi && finite(liveTasi.price) != null) {
          if (!alive) return;
          failures = 0;
          setFeed("tickerchart-web");
          setFromCache(false);
          setReceivedAt(typeof livePayload.receivedAt === "string" ? livePayload.receivedAt : new Date().toISOString());
          setQuote((current) =>
            mergeQuote(
              current,
              {
                value: liveTasi.price,
                change: liveTasi.change,
                changePercent: liveTasi.changePct,
                marketTime: (typeof livePayload.receivedAt === "string" ? livePayload.receivedAt : null) ?? liveTasi.timestamp,
              },
              true,
            ),
          );
          return;
        }
        const path = bust ? `/api/market/tasi?bust=${Date.now()}` : "/api/market/tasi";
        const response = await fetch(path, { cache: "no-store" });
        const payload = (await response.json()) as Record<string, unknown>;
        if (!alive) return;
        if (!response.ok) {
          failures += 1;
          return;
        }
        failures = 0;
        const nextFeed = payload.feed === "tickerchart-web" ? "tickerchart-web" : "yahoo";
        setFeed(nextFeed);
        setFromCache(payload.cached === true && nextFeed !== "tickerchart-web");
        setReceivedAt(typeof payload.fetchedAt === "string" ? payload.fetchedAt : new Date().toISOString());
        setQuote((current) => mergeQuote(current, payload, nextFeed === "tickerchart-web"));
      } catch {
        failures += 1;
        /* the socket remains the live source */
      }
    };

    const arm = () => {
      timer = window.setTimeout(() => {
        void load(false).finally(() => {
          if (alive) arm();
        });
      }, failures > 0 ? tasiIndexPollMs(new Date(), failures) : Math.min(2_000, tasiIndexPollMs(new Date(), 0)));
    };

    void load(false).finally(() => {
      if (alive) arm();
    });

    const onRefresh = () => {
      void load(true);
    };
    window.addEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.removeEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    };
  }, [isConnected]);

  useEffect(() => {
    if (!isConnected) return;
    let stopped = false;
    let retry = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | null = null;

    const connect = () => {
      if (stopped) return;
      setStatus(retry === 0 ? "connecting" : "reconnecting");
      const ws = new WebSocket(`${wsUrlTape()}?symbols=TASI`);
      socket = ws;
      ws.onopen = () => {
        if (stopped) return;
        retry = 0;
        setStatus("live");
      };
      ws.onmessage = (event) => {
        if (stopped) return;
        try {
          const payload = JSON.parse(event.data) as Record<string, unknown>;
          if (payload.type === "ping") {
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ action: "ping" }));
            return;
          }
          const next = parseIndexMessage(payload);
          if (!next) return;
          if (feedRef.current === "tickerchart-web") return;
          setFromCache(false);
          setFeed("yahoo");
          setReceivedAt(new Date().toISOString());
          setQuote((current) => mergeQuote(current, next, false));
        } catch {
          /* ignore non-json frames */
        }
      };
      ws.onerror = () => {
        ws.close();
      };
      ws.onclose = () => {
        if (stopped) return;
        retry += 1;
        if (retry >= 5) {
          setStatus("offline");
          return;
        }
        setStatus("reconnecting");
        reconnectTimer = setTimeout(connect, Math.min(1000 * 2 ** (retry - 1), 10_000));
      };
    };

    connect();
    return () => {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      socket?.close();
      setStatus("offline");
    };
  }, [isConnected]);

  const now = new Date(clock);
  const source = classifyTasiQuoteSource({
    marketTime: quote.marketTime,
    value: quote.value,
    fromCache,
    feed,
    receivedAt,
    now,
  });

  return { quote, status, source, receivedAt, feed, stocksStampIndependent: true };
}

function parseIndexMessage(payload: Record<string, unknown>): Record<string, unknown> | null {
  const symbol = String(payload.symbol ?? "").trim().toUpperCase();
  if (payload.type !== "index" && symbol !== "TASI") return null;
  if (payload.value == null && payload.change == null && payload.change_percent == null) return null;
  return payload;
}

function mergeQuote(current: TasiIndexQuote, payload: Record<string, unknown>, preferIncoming = false): TasiIndexQuote {
  const marketTime = text(payload.marketTime ?? payload.market_time);
  if (!preferIncoming && marketTime && current.marketTime && marketTime < current.marketTime) return current;
  const value = finite(payload.value);
  const change = finite(payload.change);
  const changePercent = finite(payload.changePercent ?? payload.change_percent);
  const next = {
    value: value ?? current.value,
    change: change ?? current.change,
    changePercent: changePercent ?? current.changePercent,
    marketTime: marketTime ?? current.marketTime,
  };
  if (
    next.value === current.value &&
    next.change === current.change &&
    next.changePercent === current.changePercent &&
    next.marketTime === current.marketTime
  ) {
    return current;
  }
  return next;
}

function text(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return value;
}

function finite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function tasiQuoteAgeFromState(quote: TasiIndexQuote, now: Date = new Date()): number | null {
  return tasiQuoteAgeMs(quote.marketTime, now);
}
