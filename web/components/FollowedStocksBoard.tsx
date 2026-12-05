"use client";

import { useEffect, useState } from "react";

import { useHeldReport } from "@/hooks/useHeldReport";
import { useLiveRadar } from "@/hooks/useLiveRadar";
import { clearRadarShownPrice, publishRadarShownPrice } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import { formatPrice } from "@/lib/liquidity";
import type { LiveRadarReport } from "@/lib/liveRadar";
import { PATH_DOWN_LABEL, PATH_UP_LABEL, sessionPath } from "@/lib/sessionPath";
import { isTasiLiveSession } from "@/lib/tasiClock";

export interface FollowedCompany {
  symbol: string;
  symbolName: string;
}

function money(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return formatPrice(value);
}

function ichimokuReading(report: LiveRadarReport | null): string {
  if (!report) return "—";
  const trend =
    report.ichimoku_trend === "up"
      ? ar.ichimokuUp
      : report.ichimoku_trend === "range"
        ? ar.ichimokuRange
        : report.ichimoku_trend === "down"
          ? ar.ichimokuDown
          : "";
  const signal =
    report.ichimoku_signal === "entry"
      ? ar.ichimokuEntry
      : report.ichimoku_signal === "exit"
        ? ar.ichimokuExit
        : report.ichimoku_signal === "watch"
          ? ar.ichimokuWatch
          : "";
  const text = [trend, signal].filter(Boolean).join(" · ");
  return text || "—";
}

function pathReading(report: LiveRadarReport | null): string {
  if (!report) return "—";
  const path = sessionPath({
    price: report.last_price,
    vwap: report.session_vwap ?? report.vwap,
    change: report.change_percent,
  });
  if (path === "up") return PATH_UP_LABEL.replace("نوع المسار: ", "");
  if (path === "down") return PATH_DOWN_LABEL.replace("نوع المسار: ", "");
  return "—";
}

function closeCaption(report: LiveRadarReport | null, sessionLive: boolean): string {
  const trading = sessionLive || report?.quote_mode === "live" || report?.session_phase === "open";
  return trading ? ar.followedLive : ar.followedClose;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <span className="text-[11px] font-medium text-zinc-500">{label}</span>
      <span dir="ltr" className="font-mono text-[13px] font-semibold tabular-nums text-zinc-100">
        {value}
      </span>
    </span>
  );
}

function FollowedStockRow({
  company,
  sessionLive,
  onOpen,
}: {
  company: FollowedCompany;
  sessionLive: boolean;
  onOpen: (company: { symbol: string; name: string }) => void;
}) {
  const { data, loading } = useLiveRadar(company.symbol);
  const report = useHeldReport(company.symbol, data?.analysis ?? null);
  useEffect(() => {
    publishRadarShownPrice(company.symbol, report?.last_price);
  }, [company.symbol, report?.last_price]);
  useEffect(() => () => clearRadarShownPrice(company.symbol), [company.symbol]);

  const name = displayCompanyTitle(company.symbol, company.symbolName) || company.symbolName || company.symbol;
  const caption = closeCaption(report, sessionLive);

  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen({ symbol: company.symbol, name })}
        className="flex w-full flex-col items-stretch gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-start transition hover:border-sky-400/60 hover:bg-sky-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
      >
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="whitespace-nowrap text-sm font-bold text-zinc-50">{name}</span>
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="text-[11px] font-medium text-zinc-500">{ar.followedSymbol}</span>
            <span dir="ltr" className="font-mono text-[13px] font-semibold text-zinc-300">
              {company.symbol}
            </span>
          </span>
        </span>
        <span className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <Field label={ar.followedOpen} value={loading && !report ? "…" : money(report?.session_open)} />
          <Field label={caption} value={loading && !report ? "…" : money(report?.last_price)} />
          <Field label={ar.followedTo} value={loading && !report ? "…" : money(report?.target_price)} />
          <Field label={ar.followedLow} value={loading && !report ? "…" : money(report?.session_low)} />
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="text-[11px] font-medium text-zinc-500">{ar.followedIchimoku}</span>
            <span className="text-[13px] font-semibold text-zinc-100">{loading && !report ? "…" : ichimokuReading(report)}</span>
          </span>
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="text-[11px] font-medium text-zinc-500">{ar.followedPath}</span>
            <span className="text-[13px] font-semibold text-zinc-100">{loading && !report ? "…" : pathReading(report)}</span>
          </span>
        </span>
      </button>
    </li>
  );
}

export function FollowedStocksBoard({
  companies,
  emptyLabel,
  onOpen,
}: {
  companies: FollowedCompany[];
  emptyLabel: string;
  onOpen: (company: { symbol: string; name: string }) => void;
}) {
  const [sessionLive, setSessionLive] = useState(() => isTasiLiveSession());
  useEffect(() => {
    const timer = window.setInterval(() => setSessionLive(isTasiLiveSession()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <section className="space-y-3 text-start">
      <div className="text-center">
        <h3 className="whitespace-nowrap text-lg font-bold text-zinc-100">{ar.railFollowed}</h3>
        <p className="mt-1 text-xs text-zinc-400">{ar.followedHint}</p>
      </div>
      {companies.length === 0 ? (
        <p className="text-center text-sm text-zinc-500">{emptyLabel}</p>
      ) : (
        <ul className="grid items-stretch gap-2">
          {companies.map((company) => (
            <FollowedStockRow key={company.symbol} company={company} sessionLive={sessionLive} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </section>
  );
}
