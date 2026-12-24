import type { LiveFeedClientSnapshot } from "@/lib/liveFeedQuote";
import type { TickChartStatus } from "@/lib/tickchartStatus";

export type LastUpdateSource = "bridge" | "TickChart" | "Yahoo";

export interface LastUpdate {
  at: number;
  source: LastUpdateSource;
  sessionDay: string | null;
}

export const LAST_UPDATE_SOURCE_LABEL: Record<LastUpdateSource, string> = {
  bridge: "تكرتشارت مباشر",
  TickChart: "تكرتشارت",
  Yahoo: "Yahoo (احتياطي)",
};

function stampMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Newest successful read across the live bridge, the backend sync, and the Yahoo history fallback. */
export function freshestUpdate(
  status: TickChartStatus | null | undefined,
  feed: Pick<LiveFeedClientSnapshot, "receivedAt"> | null | undefined,
): LastUpdate | null {
  const sessionDay = status?.history_day ?? null;
  const candidates: Array<{ at: number; source: LastUpdateSource }> = [];
  const bridge = stampMs(feed?.receivedAt);
  if (bridge != null) candidates.push({ at: bridge, source: "bridge" });
  const sync = stampMs(status?.last_sync_at);
  if (sync != null) candidates.push({ at: sync, source: status?.last_sync_source === "Yahoo" ? "Yahoo" : "TickChart" });
  const fallback = stampMs(status?.history_fallback_at);
  if (fallback != null) candidates.push({ at: fallback, source: "Yahoo" });
  if (!candidates.length) return null;
  const best = candidates.reduce((a, b) => (b.at > a.at ? b : a));
  return { ...best, sessionDay };
}

export function formatSessionDay(day: string | null | undefined): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("ar-SA", {
    timeZone: "Asia/Riyadh",
    day: "numeric",
    month: "short",
    numberingSystem: "latn",
  });
}
