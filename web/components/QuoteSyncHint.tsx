"use client";

import { refreshLiveFeedClient } from "@/hooks/useLiveFeedQuotes";
import { ar } from "@/lib/ar";
import { SESSION_REFRESHED_EVENT } from "@/lib/tickchartStatus";

export function QuoteSyncHint({ pending }: { pending: boolean }) {
  if (!pending) return null;
  return (
    <p data-quote-sync-hint className="mb-2 flex flex-wrap items-center justify-center gap-2 text-center text-[11px] font-semibold text-amber-100">
      <span>{ar.quoteSyncRetry}</span>
      <button
        type="button"
        data-quote-sync-retry
        onClick={() => {
          void refreshLiveFeedClient();
          window.dispatchEvent(new Event(SESSION_REFRESHED_EVENT));
        }}
        className="rounded-full border border-amber-300/70 px-2 py-0.5 text-[10px] font-bold text-amber-50"
      >
        {ar.panelRetry}
      </button>
    </p>
  );
}

export function UnsyncedPriceMark({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <span data-quote-unsynced className="ms-1 inline-block align-middle text-[9px] font-bold leading-none text-amber-200">
      {ar.quoteUnsyncedDash}
    </span>
  );
}
