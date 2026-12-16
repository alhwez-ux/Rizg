"use client";

import { useEffect } from "react";

import { connectionClientId, releaseConnection } from "@/lib/connectionGuard";
import { armStreams, haltAllStreams, installStreamGuard, prepareStreams } from "@/lib/streamGuard";

installStreamGuard();

export function StreamBootstrap({ enabled }: { enabled: boolean }) {
  prepareStreams(enabled);
  useEffect(() => {
    if (enabled) armStreams();
    else haltAllStreams();
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const check = async () => {
      try {
        const response = await fetch("/api/auth/status", { cache: "no-store", credentials: "include" });
        if (!alive || !response.ok) return;
        const payload = (await response.json()) as { authenticated?: boolean };
        if (payload.authenticated !== false || window.location.pathname === "/login") return;
        releaseConnection(connectionClientId());
        haltAllStreams();
        window.location.replace("/login");
      } catch {
        /* A failed check keeps the open session. The next poll tries again. */
      }
    };
    void check();
    const id = window.setInterval(check, 6_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);

  return null;
}
