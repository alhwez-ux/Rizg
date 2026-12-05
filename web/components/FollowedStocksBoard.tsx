"use client";

import { useEffect, useState, type ReactNode } from "react";

import { gradeBadgeClass } from "@/components/GradeBadge";
import { useHeldReport } from "@/hooks/useHeldReport";
import { useLiveRadar } from "@/hooks/useLiveRadar";
import { clearRadarShownPrice, publishRadarShownPrice } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import { formatPercent, formatPrice } from "@/lib/liquidity";
import type { LiveRadarReport } from "@/lib/liveRadar";
import { companyRankFor } from "@/lib/rankingMatrix";
import { financialGrade, type FinancialGrade } from "@/lib/rankingGrade";
import { PATH_DOWN_LABEL, PATH_UP_LABEL, sessionPath } from "@/lib/sessionPath";
import { isTasiLiveSession } from "@/lib/tasiClock";

export interface FollowedCompany {
  symbol: string;
  symbolName: string;
}

const TABLE_COLS =
  "lg:grid-cols-[minmax(8.5rem,1.45fr)_3.4rem_4.4rem_4.6rem_4rem_4.6rem_4.6rem_minmax(8.75rem,1.25fr)_minmax(4.75rem,0.85fr)]";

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

function ichimokuTone(report: LiveRadarReport | null): "up" | "down" | "mixed" | "none" {
  if (!report?.ichimoku_trend && !report?.ichimoku_signal) return "none";
  const trend = report.ichimoku_trend;
  const signal = report.ichimoku_signal;
  if (trend === "range" || signal === "watch" || (trend === "up" && signal === "exit") || (trend === "down" && signal === "entry")) {
    return "mixed";
  }
  if (trend === "up" || signal === "entry") return "up";
  if (trend === "down" || signal === "exit") return "down";
  return "mixed";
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

function closeVersusOpen(report: LiveRadarReport | null): "up" | "down" | "flat" {
  const open = report?.session_open;
  const close = report?.last_price;
  if (open == null || close == null || !Number.isFinite(open) || !Number.isFinite(close) || open <= 0 || close <= 0) {
    return "flat";
  }
  if (close > open) return "up";
  if (close < open) return "down";
  return "flat";
}

function toneClass(tone: "up" | "down" | "flat" | "mixed" | "none"): string {
  if (tone === "up") return "text-emerald-300";
  if (tone === "down") return "text-rose-300";
  if (tone === "mixed") return "text-amber-200";
  return "text-zinc-100";
}

function useGradeLetter(symbol: string): FinancialGrade | null {
  const [grade, setGrade] = useState<FinancialGrade | null>(null);

  useEffect(() => {
    let alive = true;
    companyRankFor(symbol)
      .then((row) => {
        if (alive) setGrade(row ? financialGrade(row) : null);
      })
      .catch(() => {
        if (alive) setGrade(null);
      });
    return () => {
      alive = false;
    };
  }, [symbol]);

  return grade;
}

function GradeMark({ grade }: { grade: FinancialGrade | null }) {
  if (!grade) return null;
  return (
    <span
      className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-md border px-1 font-mono text-[11px] font-black leading-none ${gradeBadgeClass(grade)}`}
    >
      {grade}
    </span>
  );
}

function Cell({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <span className={`min-w-0 whitespace-nowrap ${className}`}>{children}</span>;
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
  const grade = useGradeLetter(company.symbol);
  const pending = loading && !report;
  const dash = pending ? "…" : "—";
  const priceTone = closeVersusOpen(report);
  const cloudTone = ichimokuTone(report);
  const path = pathReading(report);
  const pathTone = path.startsWith("صاعد") ? "up" : path.startsWith("هابط") ? "down" : "flat";
  const openText = pending ? dash : money(report?.session_open);
  const closeText = pending ? dash : money(report?.last_price);
  const changeText = pending ? dash : formatPercent(report?.change_percent ?? null, 2);
  const highText = pending ? dash : money(report?.session_high);
  const lowText = pending ? dash : money(report?.session_low);
  const cloudText = pending ? dash : ichimokuReading(report);
  const openCompany = () => onOpen({ symbol: company.symbol, name });

  return (
    <>
      <button
        type="button"
        onClick={openCompany}
        className={`hidden w-full items-center gap-x-2 border-b border-zinc-800/80 px-2 py-2 text-start transition hover:bg-sky-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 lg:grid ${TABLE_COLS}`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[13px] font-bold text-zinc-50">{name}</span>
          <GradeMark grade={grade} />
        </span>
        <Cell className="font-mono text-[13px] font-semibold text-zinc-300" >
          <span dir="ltr">{company.symbol}</span>
        </Cell>
        <Cell className="font-mono text-[13px] font-semibold tabular-nums text-zinc-100">
          <span dir="ltr">{openText}</span>
        </Cell>
        <Cell className={`font-mono text-[13px] font-semibold tabular-nums ${toneClass(priceTone)}`}>
          <span dir="ltr">{closeText}</span>
        </Cell>
        <Cell className={`font-mono text-[13px] font-semibold tabular-nums ${toneClass(priceTone)}`}>
          <span dir="ltr">{changeText}</span>
        </Cell>
        <Cell className="font-mono text-[13px] font-semibold tabular-nums text-zinc-100">
          <span dir="ltr">{highText}</span>
        </Cell>
        <Cell className="font-mono text-[13px] font-semibold tabular-nums text-zinc-100">
          <span dir="ltr">{lowText}</span>
        </Cell>
        <Cell className={`text-[12px] font-bold ${toneClass(cloudTone)}`}>{cloudText}</Cell>
        <Cell className={`text-[12px] font-bold ${toneClass(pathTone)}`}>{pending ? dash : path}</Cell>
      </button>
      <button
        type="button"
        onClick={openCompany}
        className="flex w-full flex-col gap-1 rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-start lg:hidden"
      >
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-bold text-zinc-50">{name}</span>
          <GradeMark grade={grade} />
          <span dir="ltr" className="font-mono text-xs text-zinc-400">
            {company.symbol}
          </span>
        </span>
        <span className="flex flex-wrap gap-x-3 text-xs">
          <span className={toneClass(priceTone)}>{sessionLive ? ar.followedLive : ar.followedColClose} {closeText}</span>
          <span className={toneClass(priceTone)}>{changeText}</span>
        </span>
      </button>
    </>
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
  const closeHeader = sessionLive ? ar.followedLive : ar.followedColClose;

  return (
    <section className="space-y-3 text-start">
      <div className="text-center">
        <h3 className="whitespace-nowrap text-lg font-bold text-zinc-100">{ar.railFollowed}</h3>
        <p className="mt-1 text-xs text-zinc-400">{ar.followedHint}</p>
      </div>
      {companies.length === 0 ? (
        <p className="text-center text-sm text-zinc-500">{emptyLabel}</p>
      ) : (
        <div className="overflow-x-auto lg:overflow-visible">
          <div role="table" className="min-w-[52rem] lg:min-w-0">
            <div
              role="row"
              className={`hidden items-center gap-x-2 border-b border-zinc-700 px-2 py-2 text-[11px] font-bold text-zinc-400 lg:grid ${TABLE_COLS}`}
            >
              <span>{ar.followedColCompany}</span>
              <span>{ar.followedColSymbol}</span>
              <span>{ar.followedColOpen}</span>
              <span className="whitespace-nowrap">{closeHeader}</span>
              <span>{ar.followedColChange}</span>
              <span>{ar.followedColHigh}</span>
              <span>{ar.followedColLow}</span>
              <span className="whitespace-nowrap">{ar.followedColIchimoku}</span>
              <span>{ar.followedColDirection}</span>
            </div>
            <div role="rowgroup">
              {companies.map((company) => (
                <FollowedStockRow key={company.symbol} company={company} sessionLive={sessionLive} onOpen={onOpen} />
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
