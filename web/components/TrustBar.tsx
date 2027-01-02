"use client";

import { useEffect, useState } from "react";

import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useQuoteSession } from "@/hooks/useQuoteSession";
import { ar } from "@/lib/ar";
import { QUOTE_SOURCE_LABEL, verifiedSessionDate } from "@/lib/quoteSession";
import { formatRelativeAgo } from "@/lib/relativeTime";
import { sessionPollMs } from "@/lib/sessionPoll";
import { approvedSessionDate, tapeLateDiagnostic, tapeLateLabel } from "@/lib/tapeLate";
import { fetchTickChartStatus, SESSION_REFRESHED_EVENT, type TickChartStatus } from "@/lib/tickchartStatus";

export function TrustBar() {
  return (
    <footer className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-800/90 bg-zinc-950/95 px-3 pb-[max(0.35rem,env(safe-area-inset-bottom))] pt-1 backdrop-blur-md">
      <LiveDataStatus />
      <p className="mt-0.5 text-center text-[10px] leading-4 text-zinc-500">{ar.disclaimer}</p>
    </footer>
  );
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
    const onRefresh = () => {
      void load();
    };
    window.addEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.removeEventListener(SESSION_REFRESHED_EVENT, onRefresh);
    };
  }, []);

  const tone = apiUp == null ? "checking" : apiUp ? "up" : "down";
  const dot = tone === "up" ? "var(--rizg-gain)" : tone === "down" ? "var(--rizg-loss)" : "#d4a017";
  const label = tone === "up" ? ar.apiStatusUp : tone === "down" ? ar.apiStatusDown : ar.apiStatusChecking;
  const asOfMs = session.asOf ? Date.parse(session.asOf) : Number.NaN;
  const sessionDate = verifiedSessionDate(session, new Date(now));
  const tape = tapeLateDiagnostic(status, session, sessionDate, new Date(now));
  const sourceLabel = QUOTE_SOURCE_LABEL[session.source];
  const fallback = session.fallbackTag && session.fallbackTag !== sourceLabel ? ` · ${session.fallbackTag}` : "";
  const lateTape = tape.late ? ` · ${ar.tapeLate}` : "";
  const sessionLabel = approvedSessionDate(tape);
  const when =
    !Number.isFinite(asOfMs)
      ? ar.lastUpdateWaiting
      : `${ar.lastUpdate}: ${formatRelativeAgo(now - asOfMs)} · ${sourceLabel}${fallback} · جلسة ${sessionLabel}${lateTape}`;
  const diag = tapeLateLabel(tape);

  return (
    <div
      className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[10px]"
      data-quote-asof={session.asOf ?? ""}
      data-quote-source={session.source}
      data-quote-session={sessionLabel}
      data-tape-late={tape.late ? "1" : "0"}
      data-tape-diag={diag}
    >
      <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-200">
        <span className="h-2.5 w-2.5 rounded-full" style={{ background: dot }} aria-hidden="true" />
        <span className="sr-only">{ar.apiStatusLabel}</span>
        {label}
      </span>
      <span className="text-zinc-400" title={diag || undefined}>
        {when}
      </span>
      <span className="max-w-full truncate text-[9px] text-zinc-500" title={`${ar.tapeLateDiag}: ${diag}`}>
        {diag}
      </span>
    </div>
  );
}
