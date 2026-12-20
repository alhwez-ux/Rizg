"use client";

import { useEffect, useState } from "react";

import { CompanyName } from "@/components/CompanyName";
import { SurgeAlertFacts } from "@/components/SurgeAlertFacts";
import { ar } from "@/lib/ar";
import { readAlertLog, readTodayAlerts, rememberTodayAlerts, TODAY_ALERTS_EVENT } from "@/lib/alertLog";
import { sessionAlertTitle } from "@/lib/closeAlertGate";
import { alertCompanyTarget, type MarketAlert } from "@/lib/notifications";
import { passesShariahFilter, type ShariahFilter } from "@/lib/shariah";

export function TodayAlertsCard({
  shariahFilter,
  onOpenSymbol,
}: {
  shariahFilter: ShariahFilter;
  onOpenSymbol?: (company: { symbol: string; name: string }) => void;
}) {
  const [alerts, setAlerts] = useState<MarketAlert[]>([]);

  useEffect(() => {
    const refresh = () => {
      rememberTodayAlerts(readAlertLog());
      setAlerts(readTodayAlerts().filter((item) => passesShariahFilter(item.symbol, shariahFilter)));
    };
    refresh();
    window.addEventListener(TODAY_ALERTS_EVENT, refresh);
    const timer = window.setInterval(refresh, 30_000);
    return () => {
      window.removeEventListener(TODAY_ALERTS_EVENT, refresh);
      window.clearInterval(timer);
    };
  }, [shariahFilter]);

  return (
    <section className="w-full min-w-0 overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950/70 p-4 text-right shadow-xl sm:p-6">
      <h2 className="text-xl font-bold text-zinc-50">{ar.railTodayAlerts}</h2>
      <p className="mt-1 text-sm text-zinc-400">{ar.todayAlertsHint}</p>
      {alerts.length === 0 ? (
        <p className="py-10 text-center text-sm text-zinc-500">{ar.todayAlertsEmpty}</p>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {alerts.map((item) => {
            const target = alertCompanyTarget(item);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={!target || !onOpenSymbol}
                  onClick={() => target && onOpenSymbol?.(target)}
                  className="w-full rounded-2xl border border-zinc-800 bg-zinc-950/60 p-3 text-right transition enabled:hover:border-sky-500/40 enabled:hover:bg-zinc-900/80 disabled:cursor-default"
                >
                  <div className="flex items-start justify-between gap-2">
                    <CompanyName symbol={item.symbol} name={item.name} align="start" />
                    <span dir="ltr" className="shrink-0 font-mono text-[11px] text-zinc-400">
                      {item.time}
                    </span>
                  </div>
                  <p className="mt-1 max-w-full break-words text-xs font-bold text-sky-200">{sessionAlertTitle(item.title)}</p>
                  {item.reason ? (
                    <p className="mt-1 max-w-full break-words text-[11px] leading-5 text-zinc-400">{item.reason}</p>
                  ) : null}
                  <SurgeAlertFacts alert={item} />
                  <p className="mt-1 text-xs leading-relaxed text-zinc-300">{item.message}</p>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
