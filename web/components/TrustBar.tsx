"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { ar } from "@/lib/ar";
import { formatSessionDay } from "@/lib/lastUpdate";
import { activeSessionDate, riyadhDateOf } from "@/lib/liquidityGuard";
import { QUOTE_SOURCE_LABEL, verifiedSessionDate } from "@/lib/quoteSession";
import { formatRelativeAgo } from "@/lib/relativeTime";
import { sessionPollMs } from "@/lib/sessionPoll";
import { fetchTickChartStatus, type TickChartStatus } from "@/lib/tickchartStatus";

export function TrustBar() {
  return (
    <footer className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-800/90 bg-zinc-950/95 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur-md">
      <LiveDataStatus />
      <p className="mt-1 text-center text-[11px] leading-5 text-zinc-400">{ar.disclaimer}</p>
    </footer>
  );
}

function tapeBehind(status: TickChartStatus | null, sessionDate: string): boolean {
  if (!status) return false;
  const historyDay = status.history_day && /^\d{4}-\d{2}-\d{2}$/.test(status.history_day) ? status.history_day : null;
  const syncDay = riyadhDateOf(status.last_sync_at);
  if (status.quote_mode === "last_close" && sessionDate >= activeSessionDate()) return true;
  if (historyDay && historyDay < sessionDate) return true;
  if (syncDay && syncDay < sessionDate) return true;
  return false;
}

function LiveDataStatus() {
  const { apiUp } = useConnectionGuard();
  const session = useQuoteSession();
  const [status, setStatus] = useState<TickChartStatus | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const next = await fetchTickChartStatus();
      if (!alive || !next) return;
      setStatus(next);
    };
    void load();
    let timer = 0;
    const arm = () => {
      timer = window.setTimeout(() => {
        void load();
        arm();
      }, sessionPollMs(15_000));
    };
    arm();
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, []);

  const tone = apiUp == null ? "checking" : apiUp ? "up" : "down";
  const dot = tone === "up" ? "var(--rizg-gain)" : tone === "down" ? "var(--rizg-loss)" : "#d4a017";
  const label = tone === "up" ? ar.apiStatusUp : tone === "down" ? ar.apiStatusDown : ar.apiStatusChecking;
  const asOfMs = session.asOf ? Date.parse(session.asOf) : Number.NaN;
  const sessionDate = verifiedSessionDate(session, new Date(now));
  const sessionDay = formatSessionDay(sessionDate);
  const sourceLabel = QUOTE_SOURCE_LABEL[session.source];
  const fallback = session.fallbackTag ? ` · ${session.fallbackTag}` : "";
  const lateTape = tapeBehind(status, sessionDate) ? ` · ${ar.tapeLate}` : "";
  const when =
    !Number.isFinite(asOfMs)
      ? ar.lastUpdateWaiting
      : `${ar.lastUpdate}: ${formatRelativeAgo(now - asOfMs)} · ${sourceLabel}${sessionDay ? ` · جلسة ${sessionDay}` : ""}${fallback}${lateTape}`;

  return (
    <div
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px]"
      data-quote-asof={session.asOf ?? ""}
      data-quote-source={session.source}
      data-quote-session={sessionDate}
    >
      <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-200">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: dot }} aria-hidden="true" />
        <span className="sr-only">{ar.apiStatusLabel}</span>
        {label}
      </span>
      <span className="text-zinc-400">{when}</span>
    </div>
  );
}
