"use client";

import { useEffect, useState, type ReactNode } from "react";

import { gradeBadgeClass } from "@/components/GradeBadge";
import { useConnectionGuard } from "@/hooks/useConnectionGuard";
import { useHeldReport } from "@/hooks/useHeldReport";
import { useLiveRadar } from "@/hooks/useLiveRadar";
import { clearRadarShownPrice, publishRadarShownPrice } from "@/hooks/useTapeLastPrices";
import { ar } from "@/lib/ar";
import { displayCompanyTitle } from "@/lib/listedCompanies";
import { formatPercent, formatPrice } from "@/lib/liquidity";
import type { LiveRadarReport } from "@/lib/liveRadar";
import { fetchRankingMatrix } from "@/lib/rankingMatrix";
import { followedGuidance, guidanceTone, ichimokuTone } from "@/lib/followedGuidance";
import { classifyRankingRows, type FinancialGrade } from "@/lib/rankingGrade";
import { isTasiLiveSession } from "@/lib/tasiClock";

export interface FollowedCompany {
  symbol: string;
  symbolName: string;
}

const CELL = "whitespace-nowrap px-3 py-2 align-middle";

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

function percentTone(value: number | null | undefined): "up" | "down" | "flat" {
  if (value == null || !Number.isFinite(value) || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

function toneClass(tone: "up" | "down" | "flat" | "mixed" | "none" | "safe" | "cautious-entry" | "watch" | "cautious-exit" | "exit"): string {
  if (tone === "up" || tone === "safe") return "text-emerald-300";
  if (tone === "down" || tone === "exit") return "text-rose-300";
  if (tone === "cautious-entry") return "text-lime-200";
  if (tone === "cautious-exit") return "text-orange-300";
  if (tone === "watch") return "text-sky-200";
  if (tone === "mixed") return "text-amber-200";
  return "text-zinc-100";
}

function useClassificationGrades(): Map<string, FinancialGrade> {
  const { isConnected } = useConnectionGuard();
  const [grades, setGrades] = useState<Map<string, FinancialGrade>>(() => new Map());

  useEffect(() => {
    if (!isConnected) return;
    let alive = true;
    fetchRankingMatrix()
      .then((payload) => {
        if (!alive) return;
        const graded = classifyRankingRows(payload.data ?? []);
        setGrades(new Map(graded.map((row) => [row.symbol.trim().toUpperCase(), row.financial_grade])));
      })
      .catch(() => {
        if (alive) setGrades(new Map());
      });
    return () => {
      alive = false;
    };
  }, [isConnected]);

  return grades;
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
  return <td className={`${CELL} ${className}`}>{children}</td>;
}

function FollowedStockRow({
  company,
  grade,
  onOpen,
}: {
  company: FollowedCompany;
  grade: FinancialGrade | null;
  onOpen: (company: { symbol: string; name: string }) => void;
}) {
  const { data, loading } = useLiveRadar(company.symbol);
  const report = useHeldReport(company.symbol, data?.analysis ?? null);
  useEffect(() => {
    publishRadarShownPrice(company.symbol, report?.last_price);
  }, [company.symbol, report?.last_price]);
  useEffect(() => () => clearRadarShownPrice(company.symbol), [company.symbol]);

  const name = displayCompanyTitle(company.symbol, company.symbolName) || company.symbolName || company.symbol;
  const pending = loading && !report;
  const dash = pending ? "…" : "—";
  const priceTone = closeVersusOpen(report);
  const changeTone = percentTone(report?.change_percent);
  const cloudTone = ichimokuTone(report);
  const guidance = followedGuidance(report);
  const openRow = () => onOpen({ symbol: company.symbol, name });

  return (
    <tr
      data-followed-row={company.symbol}
      tabIndex={0}
      onClick={openRow}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openRow();
        }
      }}
      className="cursor-pointer border-b border-zinc-800/80 transition hover:bg-sky-500/10 focus-visible:bg-sky-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
    >
      <td className={CELL}>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-[13px] font-bold text-zinc-50">{name}</span>
          <GradeMark grade={grade} />
        </span>
      </td>
      <Cell className="font-mono text-[13px] font-semibold text-zinc-300">
        <span dir="ltr">{company.symbol}</span>
      </Cell>
      <Cell className="font-mono text-[13px] font-semibold tabular-nums text-zinc-100">
        <span dir="ltr">{pending ? dash : money(report?.session_open)}</span>
      </Cell>
      <Cell className={`font-mono text-[13px] font-semibold tabular-nums ${toneClass(priceTone)}`}>
        <span dir="ltr">{pending ? dash : money(report?.last_price)}</span>
      </Cell>
      <Cell className={`font-mono text-[13px] font-semibold tabular-nums ${toneClass(changeTone)}`}>
        <span dir="ltr">{pending ? dash : formatPercent(report?.change_percent ?? null, 2)}</span>
      </Cell>
      <Cell className="font-mono text-[13px] font-semibold tabular-nums text-zinc-100">
        <span dir="ltr">{pending ? dash : money(report?.session_high)}</span>
      </Cell>
      <Cell className="font-mono text-[13px] font-semibold tabular-nums text-zinc-100">
        <span dir="ltr">{pending ? dash : money(report?.session_low)}</span>
      </Cell>
      <Cell className={`text-[12px] font-bold ${toneClass(cloudTone)}`}>{pending ? dash : ichimokuReading(report)}</Cell>
      <Cell className={`text-[12px] font-bold ${toneClass(pending ? "none" : guidanceTone(guidance))}`}>
        {pending ? dash : guidance}
      </Cell>
    </tr>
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
  const grades = useClassificationGrades();
  useEffect(() => {
    const timer = window.setInterval(() => setSessionLive(isTasiLiveSession()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const closeHeader = sessionLive ? ar.followedLive : ar.followedColClose;

  return (
    <section className="space-y-3 text-start" data-followed-board>
      <div className="text-center">
        <h3 className="whitespace-nowrap text-lg font-bold text-zinc-100">{ar.railFollowed}</h3>
        <p className="mt-1 text-xs text-zinc-400">{ar.followedHint}</p>
      </div>
      {companies.length === 0 ? (
        <p className="text-center text-sm text-zinc-500">{emptyLabel}</p>
      ) : (
        <div className="w-full overflow-x-auto">
          <table className="w-max table-auto border-collapse text-start">
            <thead>
              <tr className="border-b border-zinc-700 text-[12px] font-bold text-zinc-400">
                <th className={`${CELL} text-start font-bold`}>{ar.followedColCompany}</th>
                <th className={`${CELL} text-start font-bold`}>{ar.followedColSymbol}</th>
                <th className={`${CELL} text-start font-bold`}>{ar.followedColOpen}</th>
                <th className={`${CELL} text-start font-bold`}>{closeHeader}</th>
                <th className={`${CELL} text-start font-bold`}>{ar.followedColChange}</th>
                <th className={`${CELL} text-start font-bold`}>{ar.followedColHigh}</th>
                <th className={`${CELL} text-start font-bold`}>{ar.followedColLow}</th>
                <th className={`${CELL} text-start font-bold`}>{ar.followedColIchimoku}</th>
                <th className={`${CELL} text-start font-bold`}>{ar.followedColDirection}</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((company) => (
                <FollowedStockRow
                  key={company.symbol}
                  company={company}
                  grade={grades.get(company.symbol.trim().toUpperCase()) ?? null}
                  onOpen={onOpen}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
