"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";

import { DataCompletenessBadge } from "@/components/DataCompletenessBadge";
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
const heldHighs = new Map<string, number>();
const heldLows = new Map<string, number>();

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

const RANGE_BAND = 0.1;

function inSessionBand(value: number | null, price: number | null): number | null {
  if (value == null) return null;
  if (price == null) return value;
  if (value > price * (1 + RANGE_BAND) || value < price * (1 - RANGE_BAND)) return null;
  return value;
}

function shownExtreme(
  symbol: string,
  candidates: Array<number | null>,
  price: number | null,
  held: Map<string, number>,
  pick: "high" | "low",
): number | null {
  const accepted = candidates
    .map((value) => inSessionBand(value, price))
    .filter((value): value is number => value != null);
  const next = accepted.length ? (pick === "high" ? Math.max(...accepted) : Math.min(...accepted)) : null;
  const previous = inSessionBand(held.get(symbol) ?? null, price);
  const value =
    next == null ? previous : previous == null ? next : pick === "high" ? Math.max(next, previous) : Math.min(next, previous);
  if (value == null) {
    held.delete(symbol);
    return null;
  }
  held.set(symbol, value);
  return value;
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

function clickedGridLine(target: EventTarget | null, clientX: number, clientY: number): boolean {
  if (!(target instanceof Element)) return false;
  const cell = target.closest("th, td");
  if (!cell) return false;
  const rect = cell.getBoundingClientRect();
  const x = clientX - rect.left;
  const y = clientY - rect.top;
  const edge = 7;
  return x <= edge || y <= edge || rect.width - x <= edge || rect.height - y <= edge;
}

function FollowedStockRow({
  company,
  grade,
  onOpen,
  onRemove,
}: {
  company: FollowedCompany;
  grade: FinancialGrade | null;
  onOpen: (company: { symbol: string; name: string }) => void;
  onRemove: (symbol: string) => void;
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
  const highPrice = shownExtreme(
    company.symbol,
    [positivePrice(report?.session_high), positivePrice(report?.book_high), currentPrice],
    currentPrice,
    heldHighs,
    "high",
  );
  const lowPrice = shownExtreme(
    company.symbol,
    [positivePrice(report?.session_low), positivePrice(report?.book_low), currentPrice],
    currentPrice,
    heldLows,
    "low",
  );
  const quotedChange = report?.change_percent ?? report?.book_change ?? null;
  const changePercent = quotedChange != null && Number.isFinite(quotedChange) ? quotedChange : null;
  const priceTone = percentTone(openToCurrentPercent(openPrice, currentPrice));
  const changeTone = percentTone(changePercent);
  const openRow = () => onOpen({ symbol: company.symbol, name });
  const onRowClick = (event: MouseEvent<HTMLTableRowElement>) => {
    if (clickedGridLine(event.target, event.clientX, event.clientY)) return;
    openRow();
  };

  return (
    <tr
      data-followed-row={company.symbol}
      tabIndex={0}
      onClick={onRowClick}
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
      <td data-guidance-cell className={`${CELL} min-w-0 max-w-full`}>
        {pending || !report ? (
          dash
        ) : (
          <span className="flex min-w-0 max-w-full flex-col items-start gap-0.5">
            <GuidanceBadge report={report} />
            <DataCompletenessBadge symbol={company.symbol} report={report} />
          </span>
        )}
      </td>
      <Cell>
        <button
          type="button"
          aria-label={`${ar.followedRemove} ${name}`}
          onClick={(event) => {
            event.stopPropagation();
            onRemove(company.symbol);
          }}
          onKeyDown={(event) => event.stopPropagation()}
          className="inline-flex items-center rounded-full border border-rose-400/70 px-2 py-0.5 text-[11px] font-bold text-rose-100 transition hover:border-rose-200 hover:bg-rose-500/20 hover:text-white"
        >
          {ar.followedRemove}
        </button>
      </Cell>
    </tr>
  );
}

export function FollowedStocksBoard({
  companies,
  emptyLabel,
  onOpen,
  onRemove,
}: {
  companies: FollowedCompany[];
  emptyLabel: string;
  onOpen: (company: { symbol: string; name: string }) => void;
  onRemove: (symbol: string) => void;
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
      {companies.length === 0 ? (
        <p className="text-center text-sm text-zinc-500">{emptyLabel}</p>
      ) : (
        <div className="w-full max-w-none overflow-x-hidden">
          <table
            className="w-full max-w-none table-fixed border-collapse text-start"
            onClick={(event) => {
              if (!clickedGridLine(event.target, event.clientX, event.clientY)) return;
              event.preventDefault();
              event.stopPropagation();
              toggleGridLines();
            }}
          >
            <colgroup>
              <col className="w-[14%]" />
              <col className="w-[8%]" />
              <col className="w-[8%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[9%]" />
              <col className="w-[10%]" />
              <col className="w-[9%]" />
              <col className="w-[6%]" />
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
                <th className={`${CELL} text-start font-bold`}>{ar.followedRemove}</th>
              </tr>
            </thead>
            <tbody>
              {companies.map((company) => (
                <FollowedStockRow
                  key={company.symbol}
                  company={company}
                  grade={grades.get(company.symbol.trim().toUpperCase()) ?? null}
                  onOpen={onOpen}
                  onRemove={onRemove}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
