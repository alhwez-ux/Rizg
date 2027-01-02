import { activeSessionDate, riyadhDateOf } from "@/lib/liquidityGuard";
import { sessionDisplayMeta, type QuoteSessionStore } from "@/lib/quoteSession";
import { isSurgeSession, latestCompletedSession } from "@/lib/tasiClock";
import type { TickChartStatus } from "@/lib/tickchartStatus";

export interface TapeLateDiagnostic {
  late: boolean;
  tickAgeSec: number | null;
  backendSessionDate: string | null;
  clientSessionDate: string;
  sourceState: string;
  quoteMode: string | null;
  historyDay: string | null;
}

function dayOf(value: string | null | undefined): string | null {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

export function tapeLateDiagnostic(
  status: TickChartStatus | null,
  session: QuoteSessionStore,
  clientSessionDate: string,
  now: Date = new Date(),
): TapeLateDiagnostic {
  const meta = sessionDisplayMeta(session, now);
  const backendSessionDate = dayOf(status?.session_date) ?? dayOf(status?.history_day);
  const clientDay = dayOf(clientSessionDate) ?? activeSessionDate(now);
  const tickAgeSec =
    status?.tick_age_sec != null && Number.isFinite(status.tick_age_sec)
      ? Math.max(0, Math.round(status.tick_age_sec))
      : session.asOf
        ? Math.max(0, Math.round((now.getTime() - Date.parse(session.asOf)) / 1000))
        : null;
  const sourceState = status?.source_state || session.sourceState || session.source;
  const quoteMode = status?.quote_mode ?? null;
  const historyDay = dayOf(status?.history_day);
  const trading = isSurgeSession(now);
  let late = false;
  if (meta.liveTicks || session.live) {
    late = false;
  } else if (status?.quote_mode === "live" || status?.quotes_fresh === true || status?.source_state === "live") {
    late = false;
  } else if (trading) {
    late = true;
  } else if (historyDay && historyDay < latestCompletedSession(now)) {
    late = true;
  } else {
    const syncDay = riyadhDateOf(status?.last_sync_at);
    late = Boolean(syncDay && syncDay < latestCompletedSession(now) && !meta.sessionTicks);
  }
  return {
    late,
    tickAgeSec: Number.isFinite(tickAgeSec as number) ? tickAgeSec : null,
    backendSessionDate,
    clientSessionDate: clientDay,
    sourceState,
    quoteMode,
    historyDay,
  };
}

export function approvedSessionDate(diag: TapeLateDiagnostic): string {
  return diag.backendSessionDate || diag.historyDay || diag.clientSessionDate;
}

function sourceLabel(sourceState: string): string {
  if (sourceState === "live") return "مباشر";
  if (sourceState === "awaiting_first_ingest") return "بانتظار أول قراءة";
  return "آخر قراءة محفوظة";
}

export function tapeLateLabel(diag: TapeLateDiagnostic): string {
  const session = approvedSessionDate(diag);
  const source = sourceLabel(diag.sourceState || "cached_closed");
  if (diag.historyDay && diag.historyDay < session) {
    return `جلسة معتمدة ${session} · الشموع حتى ${diag.historyDay} · ${source}`;
  }
  return `جلسة معتمدة ${session} · ${source}`;
}
