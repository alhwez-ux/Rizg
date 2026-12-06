"use client";

import { useEffect, useState, type ReactNode } from "react";

import { GuidanceBadge } from "@/components/GuidanceBadge";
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
import { classifyRankingRows, type FinancialGrade } from "@/lib/rankingGrade";
import { isTasiLiveSession } from "@/lib/tasiClock";

export interface FollowedCompany {
  symbol: string;
  symbolName: string;
}

const CELL = "whitespace-nowrap px-1.5 py-1.5 align-middle text-[12px]";
const GRID_KEY = "rizg-followed-grid";

function useGridLines(): [boolean, () => void] {
  const [shown, setShown] = useState(true);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(GRID_KEY) === "0") setShown(false);
    } catch {
      /* the choice stays on for this visit */
    }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try {
      window.localStorage.setItem(GRID_KEY, shown ? "1" : "0");
    } catch {
      /* the choice stays for this visit */
    }
  }, [ready, shown]);
  return [shown, () => setShown((value) => !value)];
}

function money(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return formatPrice(value);
}

const heldOpens = new Map<string, number>();
const heldHighs = new Map<string, { value: number; live: boolean }>();
const heldLows = new Map<string, { value: number; live: boolean }>();

function positivePrice(value: number | null | undefined): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function shownOpen(symbol: string, report: LiveRadarReport | null): number | null {
  const live = positivePrice(report?.session_open);
  const book = positivePrice(report?.book_open);
  const next = live ?? book;
  if (next != null) heldOpens.set(symbol, next);
  return next ?? heldOpens.get(symbol) ?? null;
}

function shownLevel(
  symbol: string,
  live: number | null,
  book: number | null,
  held: Map<string, { value: number; live: boolean }>,
): number | null {
  if (live != null) {
    held.set(symbol, { value: live, live: true });
    return live;
  }
  const previous = held.get(symbol);
  if (previous?.live) return previous.value;
  if (book != null) {
    held.set(symbol, { value: book, live: false });
    return book;
  }
  return previous?.value ?? null;
}

function quotedPrice(value: number | null): number | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100) / 100;
}

function openToCurrentPercent(open: number | null, current: number | null): number | null {
  const from = quotedPrice(open);
  const to = quotedPrice(current);
  if (from == null || to == null) return null;
  return ((to - from) / from) * 100;
}

function IchimokuMark({ report }: { report: LiveRadarReport | null }) {
  const trend = report?.ichimoku_trend;
  const mark =
    trend === "up"
      ? { dot: "bg-[#22c55e]", label: "صاعد", tone: "followed-up" }
      : trend === "down"
        ? { dot: "bg-[#ef4444]", label: "هابط", tone: "followed-down" }
        : trend === "range"
          ? { dot: "bg-orange-400", label: "تذبذب", tone: "text-orange-300" }
          : null;
  if (!mark) return <>—</>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`ichimoku-dot inline-block h-3 w-3 shrink-0 rounded-full ${mark.dot}`} />
      <span className={`font-bold ${mark.tone}`}>{mark.label}</span>
    </span>
  );
}

function percentTone(value: number | null | undefined): "up" | "down" | "flat" {
  if (value == null || !Number.isFinite(value) || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

function toneClass(tone: "up" | "down" | "flat" | "mixed" | "none"): string {
  if (tone === "up") return "followed-up";
  if (tone === "down") return "followed-down";
  if (tone === "mixed") return "text-orange-300";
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
  const openPrice = shownOpen(company.symbol, report);
  const currentPrice = positivePrice(report?.last_price);
  const highPrice = shownLevel(company.symbol, positivePrice(report?.session_high), positivePrice(report?.book_high), heldHighs);
  const lowPrice = shownLevel(company.symbol, positivePrice(report?.session_low), positivePrice(report?.book_low), heldLows);
  const changePercent = openToCurrentPercent(openPrice, currentPrice);
  const priceTone = percentTone(changePercent);
  const changeTone = priceTone;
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
      className="cursor-pointer transition hover:bg-sky-500/10 focus-visible:bg-sky-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
    >
      <td className={CELL}>
        <span className="whitespace-nowrap text-[12px] font-bold text-zinc-50">{name}</span>
      </td>
      <Cell>
        <GradeMark grade={grade} />
      </Cell>
      <Cell className="font-mono font-semibold text-zinc-300">
        <span dir="ltr">{company.symbol}</span>
      </Cell>
      <Cell className="font-mono font-semibold tabular-nums text-zinc-100">
        <span dir="ltr">{pending ? dash : money(openPrice)}</span>
      </Cell>
      <Cell className={`font-mono font-semibold tabular-nums ${toneClass(priceTone)}`}>
        <span dir="ltr">{pending ? dash : money(currentPrice)}</span>
      </Cell>
      <Cell className={`font-mono font-semibold tabular-nums ${toneClass(changeTone)}`}>
        <span dir="ltr">{pending ? dash : formatPercent(changePercent, 2)}</span>
      </Cell>
      <Cell className="font-mono font-semibold tabular-nums text-zinc-100">
        <span dir="ltr">{pending ? dash : money(highPrice)}</span>
      </Cell>
      <Cell className="font-mono font-semibold tabular-nums text-zinc-100">
        <span dir="ltr">{pending ? dash : money(lowPrice)}</span>
      </Cell>
      <Cell>{pending ? dash : <IchimokuMark report={report} />}</Cell>
      <Cell>{pending || !report ? dash : <GuidanceBadge report={report} />}</Cell>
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
  const [gridLines, toggleGridLines] = useGridLines();
  const grades = useClassificationGrades();
  useEffect(() => {
    const timer = window.setInterval(() => setSessionLive(isTasiLiveSession()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const closeHeader = sessionLive ? ar.followedLive : ar.followedColClose;

  return (
    <section className="space-y-3 text-start" data-followed-board data-grid={gridLines ? "on" : "off"}>
      <div className="text-center">
        <button
          type="button"
          aria-pressed={gridLines}
          onClick={toggleGridLines}
          className="mt-2 inline-flex items-center rounded-full border border-zinc-600 px-3 py-1 text-[12px] font-bold text-zinc-200 transition hover:border-zinc-400 hover:text-white"
        >
          {gridLines ? ar.followedGridHide : ar.followedGridShow}
        </button>
      </div>
      {companies.length === 0 ? (
        <p className="text-center text-sm text-zinc-500">{emptyLabel}</p>
      ) : (
        <div className="w-full max-w-none overflow-x-hidden">
          <table className="w-full max-w-none table-fixed border-collapse text-start">
            <colgroup>
              <col className="w-[16%]" />
              <col className="w-[8%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[12%]" />
              <col className="w-[11%]" />
            </colgroup>
            <thead>
              <tr className="text-[11px] font-bold text-zinc-300">
                <th className={`${CELL} text-start font-bold`}>{ar.followedColCompany}</th>
                <th className={`${CELL} text-start font-bold`}>{ar.followedColGrade}</th>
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
