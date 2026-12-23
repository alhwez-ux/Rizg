"use client";

import { useLiveFeedQuotes } from "@/hooks/useLiveFeedQuotes";
import { useStaleSnapshots } from "@/hooks/useStaleSnapshots";
import { liveStockQuote } from "@/lib/liveFeedQuote";

export const STALE_SNAPSHOT_LABEL = "قراءة محفوظة";

/** `قراءة محفوظة · <date>` for a quote older than the last completed session. Never shown for a symbol TickerChart is printing. */
export function StaleSnapshotBadge({ symbol }: { symbol: string }) {
  const stale = useStaleSnapshots();
  const feed = useLiveFeedQuotes();
  const ticker = symbol.trim().toUpperCase();
  const readDate = stale.get(ticker);
  if (readDate === undefined || liveStockQuote(feed.stocks, ticker)) return null;
  const title = `آخر ${STALE_SNAPSHOT_LABEL}${readDate ? ` · ${readDate}` : ""} — ليس سعراً لحظياً`;
  return (
    <span
      data-stale-snapshot={ticker}
      data-read-date={readDate}
      title={title}
      aria-label={title}
      className="box-border inline-flex min-w-0 max-w-full items-center overflow-hidden text-ellipsis whitespace-nowrap rounded-full border border-amber-400/50 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold leading-none text-amber-300"
    >
      {STALE_SNAPSHOT_LABEL}
      {readDate ? ` · ${readDate}` : ""}
    </span>
  );
}
